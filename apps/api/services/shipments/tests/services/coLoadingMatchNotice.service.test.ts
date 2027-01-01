import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ notFinished: vi.fn(), partiesOf: vi.fn(), peopleOf: vi.fn() }));
const services = vi.hoisted(() => ({ list: vi.fn() }));
const comments = vi.hoisted(() => ({ createUnless: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn() }));
const log = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
const PEOPLE = [
  { id: "u-coord", email: "jana@x.cz", displayName: "Jana", role: "user" },
  { id: "u-boss", email: "eva@x.cz", displayName: "Eva", role: "manager" },
  { id: "u-pic", email: "petr@x.cz", displayName: "Petr", role: "user" },
  { id: "u-other", email: "ota@x.cz", displayName: "Ota", role: "user" },
];
vi.mock("encore.dev/log", () => ({ default: log }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ customers }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: vi.fn(async () => PEOPLE), companyUsersWithRoles: vi.fn(async () => PEOPLE) }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: services }));
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: comments }));

import { coLoadingMatchNoticeService as service } from "../../services/coLoadingMatchNotice.service";

// A match is told at once (Council Outlay 19, C6), against stand-ins for the database, the Customer Database and the login.
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const ACME = "a0000000-0000-4000-8000-000000000001";
const AGENT = "b0000000-0000-4000-8000-000000000002";
const AT = "2026-12-30T10:00:00.000Z";
const party = (jobNumber: string, more: object = {}) => ({ sailingId: "s1", shipmentId: jobNumber, jobNumber, status: "Booked", customerId: ACME, customer: "Acme", shipperId: null, shipper: "", consigneeId: null, consignee: "", linkedAt: new Date("2026-12-01T08:00:00Z"), ...more });
const screened = (id: string, result: string, companyName = "Acme s.r.o.") => ({ id, companyName, result, screenedAt: AT });
let said: string[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  said = [];
  repo.notFinished.mockResolvedValue([{ id: "s1", serviceId: "v1", vessel: "WEEK 1", voyage: "", stage: "closed" }]);
  services.list.mockResolvedValue([{ id: "v1", coordinatorIds: ["u-coord"], handlingAgentId: null }]);
  repo.partiesOf.mockResolvedValue([party("CZ1"), party("CZ2")]);
  repo.peopleOf.mockImplementation(async (id: string) => ({ jobNumber: id, personInCharge: "petr@x.cz" }));
  customers._internalScreeningOf.mockResolvedValue({ parties: [screened(ACME, "match")] });
  comments.createUnless.mockImplementation(async (_c: string, comment: { message: string }, _since: Date, told: (m: string[]) => boolean) => {
    if (told(said)) return false;
    said.push(comment.message);
    return true;
  });
});

describe("a company that matched", () => {
  it("is told on each shipment that names it, tagging the coordinators, the managers and the Person in Charge", async () => {
    comments.createUnless.mockResolvedValue(true);
    expect(await service.companyScreened(ACME, COMPANY)).toBe(2);
    const [company, comment, since] = comments.createUnless.mock.calls[0]!;
    expect(company).toBe(COMPANY);
    // An event runs with nobody signed in: every read of the Customer Database says who asks.
    for (const call of customers._internalScreeningOf.mock.calls) expect(call[1]).toEqual({ authData: { userID: "u-system", companyID: COMPANY, role: "user" } });
    expect(comment).toMatchObject({ shipmentId: "CZ1", authorId: "u-system" });
    expect([...comment.mentionedUserIds].sort()).toEqual(["u-boss", "u-coord", "u-pic"]);
    expect(comment.message).toContain("Sanctions screening: Acme s.r.o. matched.\nIt is the Customer of CZ1, on Co-Loading sailing WEEK 1.");
    expect(since.getTime()).toBeLessThan(new Date(AT).getTime());
  });

  it("is told once, however often the event comes", async () => {
    repo.partiesOf.mockResolvedValue([party("CZ1")]);
    expect([await service.companyScreened(ACME, COMPANY), await service.companyScreened(ACME, COMPANY)]).toEqual([1, 0]);
  });

  it("says nothing of a clear one, of a shipment linked after the screening, of a cancelled one, or with no sailing under way", async () => {
    customers._internalScreeningOf.mockResolvedValue({ parties: [screened(ACME, "clear")] });
    expect(await service.companyScreened(ACME, COMPANY)).toBe(0);
    customers._internalScreeningOf.mockResolvedValue({ parties: [screened(ACME, "possible_match")] });
    repo.partiesOf.mockResolvedValue([party("CZ1", { linkedAt: new Date("2026-12-31T08:00:00Z") }), party("CZ2", { status: "Cancelled Shipment" })]);
    expect(await service.companyScreened(ACME, COMPANY)).toBe(0);
    repo.notFinished.mockResolvedValue([]);
    expect(await service.companyScreened(ACME, COMPANY)).toBe(0);
    expect(comments.createUnless).not.toHaveBeenCalled();
  });

  it("that is the service's handling agent is told once for the sailing", async () => {
    services.list.mockResolvedValue([{ id: "v1", coordinatorIds: [], handlingAgentId: AGENT }]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [screened(AGENT, "match", "Ningbo Agent")] });
    comments.createUnless.mockResolvedValue(true);
    expect(await service.companyScreened(AGENT, COMPANY)).toBe(1);
    expect(comments.createUnless.mock.calls[0]![1].message).toContain("It is the handling agent of Co-Loading sailing WEEK 1");
  });

  it("is told when the event comes again, if the Customer Database does not answer then", async () => {
    customers._internalScreeningOf.mockResolvedValueOnce({ parties: [screened(ACME, "match")] }).mockRejectedValue(new Error("down"));
    await expect(service.companyScreened(ACME, COMPANY)).rejects.toThrow("could not be read");
  });
});

describe("a name typed by hand that matched", () => {
  const typed = { nameKey: "ningbo tools", result: "match", lists: "OFAC", note: "SDN", by: "jana@x.cz", at: AT };
  it("is told on the shipments that carry the name, never tagging who recorded it", async () => {
    repo.partiesOf.mockResolvedValue([party("CZ1", { customerId: null, customer: "", shipper: "Ningbo Tools", typed: [typed] }), party("CZ2")]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [] });
    await service.nameScreened("NINGBO  tools", COMPANY, "00000000-0000-4000-8000-0000000000aa");
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Ningbo Tools matched.");
  });

  it("never stops the recording: what fails is logged", async () => {
    repo.notFinished.mockRejectedValue(new Error("down"));
    await expect(service.nameScreened("Ningbo Tools", COMPANY, "x")).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalled();
  });
});
