import { beforeEach, describe, expect, it, vi } from "vitest";

const customers = vi.hoisted(() => ({ customerGet: vi.fn() }));
const repo = vi.hoisted(() => ({ get: vi.fn(), shipmentsToLink: vi.fn(), sailingsOf: vi.fn(), cargoOfShipments: vi.fn(async () => new Map()), leftBehindAmong: vi.fn() }));
const roll = vi.hoisted(() => ({ backInBox: vi.fn() }));
const bookings = vi.hoisted(() => ({ waitingOf: vi.fn(), getOfCompany: vi.fn(), hold: vi.fn(), accept: vi.fn(), refuse: vi.fn(), waitingSailings: vi.fn() }));
const lanes = vi.hoisted(() => ({ requireOpen: vi.fn() }));
const shipments = vi.hoisted(() => ({ create: vi.fn() }));
const push = vi.hoisted(() => ({ deliverShipmentPushes: vi.fn(), oweAgentCharges: vi.fn() }));
const box = vi.hoisted(() => ({ boxTouched: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers }));
vi.mock("../../db/db", () => ({ db: { transaction: (work: (tx: string) => unknown) => work("tx") } }));
vi.mock("../../../../lib/companyUsers", () => ({ userEmailOf: async () => "Jan@Example.com" }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jan" }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: bookings }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: box }));
vi.mock("../../services/coLoadingRoll.service", () => roll);
vi.mock("../../services/coLoadingWaiting", () => ({ inBox: (b: { id: string }) => ({ id: b.id }) }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));
vi.mock("../../services/shipmentPush.service", () => push);

import { coLoadingBookingDecisionService as service } from "../../services/coLoadingBookingDecision.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const AGENT = "aaaaaaaa-1111-4111-8111-111111111111";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const ID = "dddddddd-4444-4444-8444-444444444444";
const OURS = "eeeeeeee-5555-4555-8555-555555555555";
const SHOWN = "2026-12-29T10:00:00.000Z";
const user = { userID: "u1", companyID: COMPANY, role: "user" };
const booking = (more = {}) => ({ id: ID, companyId: COMPANY, sailingId: SAILING, agentCustomerId: AGENT, kind: "routed", status: "waiting", shipmentId: null, shipper: "Tools", consignee: "Trade", reference: "R1", cargoDescription: "", colli: 4, weightKg: "1200.5", volumeCbm: "5.125", dangerous: false, adrUn: "", adrClass: "", charges: [{ type: "revenue", what: "Freight", amount: 100, currency: "EUR" }], createdAt: new Date(SHOWN), updatedAt: new Date(SHOWN), ...more });
const sailing = (stage = "open") => ({ id: SAILING, serviceId: "lane", stage, vessel: "WEEK 2", voyage: "", pol: "A", pod: "B", hub: "C" });

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockResolvedValue(sailing());
  repo.sailingsOf.mockResolvedValue([]);
  repo.leftBehindAmong.mockResolvedValue([]);
  lanes.requireOpen.mockResolvedValue({ serviceName: "CNSHA", mode: "sea_lcl", direction: "import" });
  bookings.getOfCompany.mockResolvedValue(booking());
  bookings.hold.mockImplementation(async () => ({ sailing: sailing(), now: booking() }));
  bookings.accept.mockResolvedValue(true);
  // As the real create: `before`, the shipment stored, `after`.
  shipments.create.mockImplementation(async (_c: string, _d: object, _u: string, { within }: { within: { before(tx: string): Promise<void>; after(tx: string, s: object): Promise<void> } }) => {
    await within.before("tx");
    await within.after("tx", { id: "new", jobNumber: "CZLCL1" });
    return { shipment: { id: "new", jobNumber: "CZLCL1" } };
  });
});

describe("accepting an agent's booking", () => {
  it("makes routed cargo a shipment the agent pays, in the box, and owes Invoicing its money in the same turn", async () => {
    expect(await service.accept(ID, SHOWN, undefined, user)).toEqual({ shipmentId: "new", jobNumber: "CZLCL1", notes: [] });
    expect(bookings.getOfCompany).toHaveBeenCalledWith(ID, COMPANY);
    expect(shipments.create).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ customerId: AGENT, agentId: AGENT, personInCharge: "jan@example.com", serviceName: "CNSHA" }), "u1", { within: expect.anything() });
    expect(bookings.accept).toHaveBeenCalledWith("tx", expect.anything(), expect.objectContaining({ id: "new" }), "", { id: "u1", name: "Jan" });
    expect(push.oweAgentCharges).toHaveBeenCalledWith("tx", { companyId: COMPANY, shipmentId: "new", userId: "u1", role: "user" }, ID);
    expect(push.deliverShipmentPushes).toHaveBeenCalledWith("new");
    expect(box.boxTouched).toHaveBeenCalledWith(SAILING, COMPANY, ["new"]);
  });

  it("puts the shipment a nominated booking names in the box, making none", async () => {
    bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [] }));
    const named = { id: OURS, jobNumber: "CZ7", serviceName: "CNSHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", status: "" };
    repo.shipmentsToLink.mockResolvedValue([named]);
    expect(await service.accept(ID, SHOWN, undefined, user)).toEqual({ shipmentId: OURS, jobNumber: "CZ7", notes: [] });
    expect(shipments.create).not.toHaveBeenCalled();
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
    // On another sailing meanwhile, or deleted: refused.
    repo.sailingsOf.mockResolvedValue([{ shipmentId: OURS, sailingId: "other", vessel: "WEEK 3", voyage: "" }]);
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toThrow(/WEEK 3/);
    repo.shipmentsToLink.mockResolvedValue([]);
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toThrow(/deleted/);
    expect(bookings.accept).toHaveBeenCalledTimes(1);
  });

  it("gives a shipment left behind of its Master Job that one's vessel and days back once it is in the box, and says what could not be written", async () => {
    bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [] }));
    repo.shipmentsToLink.mockResolvedValue([{ id: OURS, jobNumber: "CZ7", serviceName: "CNSHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", status: "" }]);
    const behind = [{ id: OURS, jobNumber: "CZ7" }];
    // Read before it is accepted: the acceptance ends the mark it is known by.
    repo.leftBehindAmong.mockImplementation(async () => {
      expect(bookings.accept).not.toHaveBeenCalled();
      return behind;
    });
    roll.backInBox.mockImplementation(async (_before: unknown, _actor: unknown, notes: string[]) => {
      expect(bookings.accept).toHaveBeenCalledTimes(1);
      notes.push("CZ7: not written.");
    });
    expect(await service.accept(ID, SHOWN, undefined, user)).toEqual({ shipmentId: OURS, jobNumber: "CZ7", notes: ["CZ7: not written."] });
    expect(repo.leftBehindAmong).toHaveBeenCalledWith([OURS], COMPANY);
    expect(roll.backInBox).toHaveBeenCalledWith(behind, user, expect.any(Array));
  });

  it("asks the reason once the sailing is closed for cargo, by the stage it has when it is held, and accepts none on one that left", async () => {
    bookings.hold.mockResolvedValue({ sailing: sailing("closed"), now: booking() });
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toThrow(/closed for cargo/);
    expect(await service.accept(ID, SHOWN, " Agreed ", user)).toMatchObject({ jobNumber: "CZLCL1" });
    expect(bookings.accept).toHaveBeenLastCalledWith("tx", expect.anything(), expect.anything(), "Agreed", expect.anything());
    bookings.hold.mockResolvedValue({ sailing: sailing("departed"), now: booking() });
    await expect(service.accept(ID, SHOWN, "Agreed", user)).rejects.toThrow(/has left/);
  });

  it("says when it was decided or changed meanwhile, and undoes the shipment when the box did not take it", async () => {
    bookings.hold.mockResolvedValueOnce("decided").mockResolvedValueOnce("changed");
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toMatchObject({ code: "aborted" });
    bookings.accept.mockResolvedValue(false);
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toMatchObject({ code: "already_exists" });
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
  });

  it("finds no booking of another company", async () => {
    bookings.getOfCompany.mockResolvedValue(null);
    await expect(service.accept(ID, SHOWN, undefined, user)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.refuse(ID, SHOWN, "no", user)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("refusing, the list and the bell", () => {
  it("refuses with a reason only, whatever the service's state", async () => {
    await expect(service.refuse(ID, SHOWN, " ", user)).rejects.toMatchObject({ code: "invalid_argument" });
    bookings.refuse.mockResolvedValueOnce("refused").mockResolvedValueOnce("changed");
    await service.refuse(ID, SHOWN, " Full ", user);
    expect(bookings.refuse).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), SHOWN, "Full", "", { id: "u1", name: "Jan" });
    expect(lanes.requireOpen).not.toHaveBeenCalled();
    await expect(service.refuse(ID, SHOWN, "Full", user)).rejects.toMatchObject({ code: "aborted" });
  });

  it("lists a booking without its agent's name when that cannot be read", async () => {
    bookings.waitingOf.mockResolvedValue(new Map([[SAILING, [{ ...booking(), jobNumber: "", shipmentGone: false, onSailingId: null }]]]));
    customers.customerGet.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ customer: { companyName: "Sino" } });
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ id: ID, agentName: "", charges: [{ amount: 100 }], updatedAt: SHOWN, notCounted: "", shipment: null }]);
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ agentName: "Sino" }]);
  });

  it("tells a manager of every sailing, anybody else of what they made", async () => {
    bookings.waitingSailings.mockResolvedValue([]);
    await service.waitingFor(user);
    await service.waitingFor({ ...user, role: "manager" });
    expect(bookings.waitingSailings.mock.calls).toEqual([[COMPANY, "u1"], [COMPANY, null]]);
  });
});
