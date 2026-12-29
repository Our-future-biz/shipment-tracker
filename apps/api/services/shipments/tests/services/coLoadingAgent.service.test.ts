import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ _internalAgentCompany: vi.fn() }));
const repo = vi.hoisted(() => ({ get: vi.fn(), comingOfServices: vi.fn(), onTheWaterOfServices: vi.fn(), boxShipments: vi.fn(), boxShipmentsOf: vi.fn(), agentShipmentsOf: vi.fn(), shipmentsToLink: vi.fn(), sailingsOf: vi.fn(async () => []), cargoOfShipments: vi.fn() }));
const bookings = vi.hoisted(() => ({ waitingOf: vi.fn(), answeredOf: vi.fn(), refusedCounts: vi.fn(), get: vi.fn(), shipmentsToBook: vi.fn(), create: vi.fn(), change: vi.fn() }));
const lanes = vi.hoisted(() => ({ list: vi.fn(), planningVolumePct: vi.fn(async () => 85) }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ auth }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: bookings }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Agent Wang" }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/coLoadingSailing.service", () => ({
  toItem: (r: object) => ({ ...r }),
  masterJobArrivalsOf: async () => new Map(),
  fillOf: () => ({ containerType: "40' HC", capacity: null, volume: null, weight: null, fullPct: null, limitedBy: null, totals: { shipments: 0, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 }, missing: { weight: 0, volume: 0 }, notCounted: 0, rows: [] }),
}));

import { coLoadingAgentService as service } from "../../services/coLoadingAgent.service";

// Whose sailings the agent portal answers: an agent's own by its account, never by what the request says.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MINE = "aaaaaaaa-1111-4111-8111-111111111111";
const THEIRS = "bbbbbbbb-2222-4222-8222-222222222222";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const agent = { userID: "ag1", companyID: COMPANY, role: "agent" };
const staff = { userID: "u1", companyID: COMPANY, role: "user" };
const lane = (id: string, handlingAgentId: string | null) => ({ id, name: id, serviceName: "ISHA", direction: "import", mode: "sea_lcl", inlandWeightKg: null, transitDays: null, hubDays: null, handlingAgentId });

beforeEach(() => {
  vi.clearAllMocks();
  auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: MINE });
  lanes.list.mockResolvedValue([lane("mine", MINE), lane("theirs", THEIRS), lane("nobody", null)]);
  for (const read of [repo.comingOfServices, repo.onTheWaterOfServices, repo.agentShipmentsOf, repo.boxShipments]) read.mockResolvedValue([]);
  repo.boxShipmentsOf.mockResolvedValue(new Map());
  bookings.waitingOf.mockResolvedValue(new Map());
  bookings.answeredOf.mockResolvedValue([]);
  bookings.refusedCounts.mockResolvedValue(new Map());
  repo.comingOfServices.mockResolvedValue([{ id: SAILING, serviceId: "mine", vessel: "WEEK 2" }]);
});

describe("the agent portal's sailings", () => {
  it("are those of the services that name the agent's own company, whoever the request asks for", async () => {
    const answer = await service.sailings(agent, THEIRS);
    expect(answer).toMatchObject({ services: 1, coming: [{ id: SAILING, serviceLabel: "mine" }] });
    expect(repo.comingOfServices).toHaveBeenCalledWith(["mine"], COMPANY, expect.any(String), true);
    expect(repo.agentShipmentsOf).toHaveBeenCalledWith([SAILING], MINE, COMPANY);
    // A closed service is left out for managers too: the portal is the agent's.
    expect(lanes.list).toHaveBeenCalledWith(COMPANY, "user");
  });

  it("are none, and nothing is read, for an agent no service names", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: "dddddddd-4444-4444-8444-444444444444" });
    expect(await service.sailings(agent)).toEqual({ coming: [], onTheWater: [], services: 0 });
    expect(repo.comingOfServices).not.toHaveBeenCalled();
  });

  it("are refused to an agent's account without a company", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: null });
    await expect(service.sailings(agent, MINE)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("are shown to our own people as the agent they pick, and to nobody as none", async () => {
    await service.sailings(staff, THEIRS.toUpperCase());
    expect(repo.comingOfServices).toHaveBeenCalledWith(["theirs"], COMPANY, expect.any(String), true);
    expect(auth._internalAgentCompany).not.toHaveBeenCalled();
    for (const asked of [undefined, "", "abc"]) await expect(service.sailings(staff, asked)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("one sailing of the agent portal", () => {
  it("is not found on a service that does not name the agent, whoever the request asks for", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "theirs" });
    await expect(service.sailing(SAILING, agent, THEIRS)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    repo.get.mockResolvedValue(null);
    await expect(service.sailing(SAILING, agent)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    await expect(service.sailing("abc", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.boxShipments).not.toHaveBeenCalled();
  });

  it("is answered with its box on a service that does", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", vessel: "WEEK 2" });
    expect(await service.sailing(SAILING, agent)).toMatchObject({ sailing: { id: SAILING }, box: { own: [], others: [], bookings: [] } });
    expect(repo.get).toHaveBeenCalledWith(SAILING, COMPANY);
  });

  it("brings our answers to the agent's own bookings, and counts the refused ones", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", vessel: "WEEK 2" });
    const at = new Date("2026-12-29T10:00:00Z");
    bookings.answeredOf.mockResolvedValue([{ id: "b", kind: "routed", status: "refused", sailingId: SAILING, jobNumber: "", charges: [], decisionReason: "Full", decidedAt: at, updatedAt: at }]);
    expect(await service.sailing(SAILING, agent, THEIRS)).toMatchObject({ sailing: { ownRefused: 1 }, answered: [{ id: "b", status: "refused", reason: "Full" }] });
    expect(bookings.answeredOf).toHaveBeenCalledWith(SAILING, MINE, COMPANY);
    bookings.refusedCounts.mockResolvedValue(new Map([[SAILING, 2]]));
    expect((await service.sailings(agent, THEIRS)).coming[0]).toMatchObject({ ownRefused: 2 });
    expect(bookings.refusedCounts).toHaveBeenCalledWith([SAILING], MINE, COMPANY);
  });
});

describe("the agent's bookings", () => {
  const SHIPMENT = "eeeeeeee-5555-4555-8555-555555555555";
  const input = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 1, weightKg: 100, volumeCbm: 1, dangerous: false, adrUn: "", adrClass: "", charges: [] };
  const named = { id: SHIPMENT, jobNumber: "CZ1", status: "Booked", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", tradeDirection: "Import" };
  const booking = { id: "ffffffff-6666-4666-8666-666666666666", companyId: COMPANY, sailingId: SAILING, kind: "nominated", shipmentId: null };
  beforeEach(() => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", stage: "open" });
    repo.shipmentsToLink.mockResolvedValue([named]);
    bookings.shipmentsToBook.mockResolvedValue([{ id: SHIPMENT, shipper: "Real Shipper", consignee: "Real Consignee", cargoDescription: "" }]);
    bookings.create.mockImplementation(async (_v: unknown, _c: string, _by: unknown, judge: (s: { stage: string }, n: number) => void) => (judge({ stage: "open" }, 0), { id: "new" }));
    bookings.get.mockResolvedValue(booking);
    bookings.change.mockResolvedValue(booking);
  });

  it("are the agent's own act: our people are refused every one of them", async () => {
    for (const call of [() => service.book(SAILING, "nominated", null, input, staff), () => service.changeBooking(booking.id, input, "x", staff), () => service.withdrawBooking(booking.id, "x", staff), () => service.shipmentsToBook(SAILING, staff)])
      await expect(call()).rejects.toMatchObject({ code: "permission_denied" });
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("are kept for the account's company, on a sailing of its service only", async () => {
    await expect(service.book(SAILING, "nominated", null, input, agent)).resolves.toEqual({ id: "new" });
    expect(bookings.create).toHaveBeenCalledWith(expect.objectContaining({ sailingId: SAILING, agentCustomerId: MINE, shipmentId: null }), COMPANY, { id: "ag1", name: "Agent Wang" }, expect.any(Function));
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "theirs", stage: "open" });
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.changeBooking(booking.id, input, "x", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(bookings.change).not.toHaveBeenCalled();
  });

  it("take the parties of the shipment named, and only a shipment offered to the agent", async () => {
    await service.book(SAILING, "nominated", SHIPMENT, input, agent);
    expect(bookings.create.mock.calls[0]![0]).toMatchObject({ shipmentId: SHIPMENT, jobNumber: "CZ1", fields: { shipper: "Real Shipper", consignee: "Real Consignee" } });
    bookings.shipmentsToBook.mockResolvedValue([]);
    await expect(service.book(SAILING, "nominated", SHIPMENT, input, agent)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.book(SAILING, "routed", SHIPMENT, input, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.book(SAILING, "gift", null, input, agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("offer only the shipments the sailing's service takes", async () => {
    repo.cargoOfShipments.mockResolvedValue(new Map([[SHIPMENT, { pcs: "4", totalWeightTons: "1.2", totalVolumeCbm: "5.5", cargoDimensions: [], containers: [], dangerous: "Yes", freightMode: "Sea Freight" }]]));
    expect(await service.shipmentsToBook(SAILING, agent)).toEqual([{ id: SHIPMENT, jobNumber: "CZ1", shipper: "Real Shipper", consignee: "Real Consignee", cargoDescription: "", colli: 4, weightKg: 1200, volumeCbm: 5.5, dangerous: true }]);
    repo.shipmentsToLink.mockResolvedValue([{ ...named, serviceName: "Other lane" }]);
    expect(await service.shipmentsToBook(SAILING, agent)).toEqual([]);
  });

  it("are refused on a sailing closed meanwhile, and past the most that wait", async () => {
    const judged = (stage: string, n: number) => bookings.create.mockImplementationOnce(async (_v: unknown, _c: string, _by: unknown, judge: (s: { stage: string }, n: number) => void) => (judge({ stage }, n), { id: "new" }));
    judged("closed", 0);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/closed for cargo/) });
    judged("open", 100);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("say why a change or a withdrawal was not made", async () => {
    for (const [outcome, code] of [["decided", "failed_precondition"], ["changed", "aborted"], ["gone", "not_found"]] as const) {
      bookings.change.mockResolvedValueOnce(outcome);
      await expect(service.withdrawBooking(booking.id, "x", agent)).rejects.toMatchObject({ code });
    }
  });
});
