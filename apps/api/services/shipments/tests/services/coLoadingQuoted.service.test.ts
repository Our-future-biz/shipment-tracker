import { beforeEach, describe, expect, it, vi } from "vitest";

// A shipment made from a Sea LCL quote that names its sailing (Council Outlay 19, S6), against stand-ins.
const repo = vi.hoisted(() => ({ get: vi.fn(), boxShipments: vi.fn(), cargoOfShipments: vi.fn() }));
const services = vi.hoisted(() => ({ get: vi.fn(), planningVolumePct: vi.fn() }));
const roll = vi.hoisted(() => ({ link: vi.fn() }));
const queue = vi.hoisted(() => ({ holdBox: vi.fn() }));
const shipments = vi.hoisted(() => ({ setQuotedSailingNote: vi.fn() }));
const comments = vi.hoisted(() => ({ create: vi.fn() }));
const users = vi.hoisted(() => ({ companyUsers: vi.fn(), companyUsersWithRoles: vi.fn() }));
const box = vi.hoisted(() => ({ fillOf: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../../../lib/companyUsers", () => users);
vi.mock("../../lib/coLoadingClock", () => ({ rightNow: () => ({ day: "2027-01-20", time: "10:00" }) }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ coLoadingAgentQueueRepository: queue }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipments }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: comments }));
vi.mock("../../services/coLoadingRoll.service", () => ({ coLoadingRollService: roll }));
vi.mock("../../services/coLoadingSailing.service", () => box);
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../services/coLoadingWaiting", () => ({ waitingInBoxes: vi.fn(async () => new Map()) }));

import { APIError } from "encore.dev/api";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingQuotedService } from "../../services/coLoadingQuoted.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const ME = "99999999-9999-4999-8999-999999999999";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const SAILING = "22222222-2222-4222-8222-222222222222";
const actor = { userID: ME, companyID: COMPANY, role: "user" };
const shipment = { id: "ship-1", jobNumber: "CZ1", status: "" };
const quote = (more: object = {}) => ({ quoteNumber: "Q1", data: { serviceType: "Sea LCL", coLoadingServiceId: SERVICE, coLoadingSailing: { id: SAILING, serviceId: SERVICE, name: "WEEK 5" }, ...more } });
const row = { id: SAILING, serviceId: SERVICE, vessel: "WEEK 5", voyage: "", stage: "open", cutoffDate: "2027-01-28", cutoffTime: "", departureDate: "2027-02-02" };
const put = (q = quote(), s: object = shipment) => coLoadingQuotedService.put(s as never, q, actor);

beforeEach(() => {
  vi.resetAllMocks();
  repo.get.mockResolvedValue(row);
  repo.boxShipments.mockResolvedValue([{ id: "other" }]);
  repo.cargoOfShipments.mockResolvedValue(new Map([["ship-1", { pcs: "1", totalWeightTons: "0.5", totalVolumeCbm: "2" }]]));
  services.get.mockResolvedValue({ id: SERVICE, closedAt: null, coordinatorIds: ["eva"] });
  services.planningVolumePct.mockResolvedValue(85);
  box.fillOf.mockReturnValue({ volume: { free: 10 }, weight: { free: 5000 } });
  queue.holdBox.mockResolvedValue({ inBox: ["other"] });
  roll.link.mockImplementation(async (_id, _ids, _actor, _reason, _state, within) => {
    await within({}, row);
    return { linked: 1, notes: [], filled: 0 };
  });
  users.companyUsers.mockResolvedValue([{ id: "eva", email: "eva@example.test", displayName: "Eva" }]);
  users.companyUsersWithRoles.mockResolvedValue([]);
});

describe("a shipment made from a quote that names its sailing", () => {
  it("is put on it, read and linked within the company", async () => {
    expect(await put()).toEqual({ sailing: "WEEK 5", linked: true, notes: [] });
    expect(repo.get).toHaveBeenCalledWith(SAILING, COMPANY);
    expect(roll.link).toHaveBeenCalledWith(SAILING, ["ship-1"], actor, undefined, undefined, expect.any(Function));
    expect(comments.create).not.toHaveBeenCalled();
    expect(shipments.setQuotedSailingNote).not.toHaveBeenCalled();
  });

  it("does nothing for a quote that names none, or a shipment made cancelled", async () => {
    expect(await put(quote({ coLoadingSailing: undefined }))).toBeNull();
    expect(await put(quote(), { ...shipment, status: CANCELLED_STATUS })).toBeNull();
    expect(repo.get).not.toHaveBeenCalled();
  });

  const waits = async (why: string) => {
    const out = await put();
    expect(out).toMatchObject({ linked: false, told: true });
    expect(out!.note).toContain(why);
    expect(shipments.setQuotedSailingNote).toHaveBeenCalledWith("ship-1", COMPANY, out!.note);
    expect(comments.create).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, shipmentId: "ship-1", authorId: ME, mentionedUserIds: ["eva"] }));
  };

  it("waits with why when the sailing is closed, gone, another service's, or the service is closed", async () => {
    repo.get.mockResolvedValue({ ...row, cutoffDate: "2027-01-19" });
    await waits("its cut-off has passed");
    repo.get.mockResolvedValue(null);
    await waits("the sailing is no longer there");
    repo.get.mockResolvedValue({ ...row, serviceId: "other" });
    await waits("the sailing is no longer there");
    services.get.mockResolvedValue({ id: SERVICE, closedAt: "2027-01-01", coordinatorIds: ["eva"] });
    await waits("the service is closed");
    expect(roll.link).not.toHaveBeenCalled();
  });

  it("waits when it does not fit, or the link is refused", async () => {
    box.fillOf.mockReturnValue({ volume: { free: 1 }, weight: null });
    await waits("it does not fit: 2 cbm for 1 cbm of room");
    expect(roll.link).not.toHaveBeenCalled();
    box.fillOf.mockReturnValue({ volume: { free: 10 }, weight: null });
    roll.link.mockRejectedValue(APIError.failedPrecondition("Not what this box is for."));
    await waits("not put on it: Not what this box is for.");
  });

  it("measures the box again when another shipment went in meanwhile, and gives up after the second time", async () => {
    queue.holdBox.mockResolvedValueOnce({ inBox: ["other", "new"] }).mockResolvedValue({ inBox: ["other"] });
    expect(await put()).toMatchObject({ linked: true });
    expect(box.fillOf).toHaveBeenCalledTimes(2);
    queue.holdBox.mockResolvedValue({ inBox: ["other", "new"] });
    await waits("being filled by others");
  });

  it("does not say that it waits when it is in the box and only something after that failed", async () => {
    roll.link.mockImplementation(async () => {
      repo.boxShipments.mockResolvedValue([{ id: "other" }, { id: "ship-1" }]);
      throw new Error("down");
    });
    expect(await put()).toMatchObject({ linked: true, notes: [expect.stringContaining("check its vessel")] });
    expect(comments.create).not.toHaveBeenCalled();
  });

  it("never throws: the shipment is made whatever fails here", async () => {
    repo.boxShipments.mockRejectedValue(new Error("down"));
    shipments.setQuotedSailingNote.mockRejectedValue(new Error("down"));
    comments.create.mockRejectedValue(new Error("down"));
    expect(await put()).toEqual({ sailing: "WEEK 5", linked: false, note: "Quoted for WEEK 5, not put on it: an unexpected error occurred.", told: false });
  });
});
