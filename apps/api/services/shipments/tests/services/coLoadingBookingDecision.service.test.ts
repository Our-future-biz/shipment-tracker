import { beforeEach, describe, expect, it, vi } from "vitest";

const customers = vi.hoisted(() => ({ _internalCustomerRefs: vi.fn() }));
const repo = vi.hoisted(() => ({ get: vi.fn(), shipmentsToLink: vi.fn(), sailingsOf: vi.fn(), cargoOfShipments: vi.fn(async () => new Map()), leftBehindAmong: vi.fn() }));
const roll = vi.hoisted(() => ({ backInBox: vi.fn() }));
const bookings = vi.hoisted(() => ({ waitingOf: vi.fn(), getOfCompany: vi.fn(), hold: vi.fn(), accept: vi.fn(), acceptInBox: vi.fn(), refuse: vi.fn(), waitingSailings: vi.fn() }));
const lanes = vi.hoisted(() => ({ requireOpen: vi.fn() }));
const shipments = vi.hoisted(() => ({ create: vi.fn(), getById: vi.fn(), update: vi.fn() }));
const push = vi.hoisted(() => ({ deliverShipmentPushes: vi.fn(), oweAgentCharges: vi.fn() }));
const box = vi.hoisted(() => ({ boxTouched: vi.fn() }));
const record = vi.hoisted(() => ({ answered: vi.fn(), hearer: vi.fn(async (a: { userID: string; role?: string }) => ({ userId: a.userID, manager: a.role === "manager", unheard: [] })) }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: record }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const said = vi.hoisted(() => ({ inChargeOf: vi.fn(), screeningOfRequest: vi.fn(), requireScreened: vi.fn(async () => "") }));
vi.mock("../../services/coLoadingRequestAccept", () => said);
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
const user = { userID: "u1", companyID: COMPANY, role: "manager" };
const staff = { ...user, role: "user" };
const booking = (more = {}) => ({ id: ID, companyId: COMPANY, sailingId: SAILING, agentCustomerId: AGENT, kind: "routed", status: "waiting", shipmentId: null, shipper: "Tools", consignee: "Trade", reference: "R1", cargoDescription: "", colli: 4, weightKg: "1200.5", volumeCbm: "5.125", dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [{ type: "revenue", what: "Freight", amount: 100, currency: "EUR" }], createdAt: new Date(SHOWN), updatedAt: new Date(SHOWN), ...more });
const sailing = (stage = "open") => ({ id: SAILING, serviceId: "lane", stage, vessel: "WEEK 2", voyage: "", pol: "A", pod: "B", hub: "C" });

beforeEach(() => {
  vi.clearAllMocks();
  said.inChargeOf.mockResolvedValue("jan@example.com");
  said.requireScreened.mockResolvedValue("");
  repo.get.mockResolvedValue(sailing());
  repo.sailingsOf.mockResolvedValue([]);
  repo.leftBehindAmong.mockResolvedValue([]);
  roll.backInBox.mockResolvedValue(undefined);
  lanes.requireOpen.mockResolvedValue({ serviceName: "CNSHA", mode: "sea_lcl", direction: "import" });
  bookings.getOfCompany.mockResolvedValue(booking());
  bookings.hold.mockImplementation(async () => ({ sailing: sailing(), now: booking() }));
  bookings.accept.mockResolvedValue(true);
  bookings.acceptInBox.mockResolvedValue(true);
  // As the real create: `before`, the shipment stored, `after`.
  shipments.create.mockImplementation(async (_c: string, _d: object, _u: string, { within }: { within: { before(tx: string): Promise<void>; after(tx: string, s: object): Promise<void> } }) => {
    await within.before("tx");
    await within.after("tx", { id: "new", jobNumber: "CZLCL1" });
    return { shipment: { id: "new", jobNumber: "CZLCL1" } };
  });
});

describe("accepting an agent's booking", () => {
  it("makes routed cargo a shipment the agent pays, in the box, and owes Invoicing its money in the same turn", async () => {
    expect(await service.accept(ID, SHOWN, {}, user)).toEqual({ shipmentId: "new", jobNumber: "CZLCL1", notes: [] });
    expect(bookings.getOfCompany).toHaveBeenCalledWith(ID, COMPANY);
    expect(shipments.create).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ customerId: AGENT, agentId: AGENT, personInCharge: "jan@example.com", serviceName: "CNSHA" }), "u1", { within: expect.anything() });
    expect(bookings.accept).toHaveBeenCalledWith("tx", expect.anything(), expect.objectContaining({ id: "new" }), "", { id: "u1", name: "Jan" });
    expect(push.oweAgentCharges).toHaveBeenCalledWith("tx", { companyId: COMPANY, shipmentId: "new", userId: "u1", role: "manager" }, ID);
    expect(push.deliverShipmentPushes).toHaveBeenCalledWith("new");
    expect(box.boxTouched).toHaveBeenCalledWith(SAILING, COMPANY, ["new"]);
  });

  it("is a manager's when routed: nothing is made for anyone else, who may still refuse it", async () => {
    await expect(service.accept(ID, SHOWN, {}, staff)).rejects.toMatchObject({ code: "permission_denied" });
    expect(shipments.create).not.toHaveBeenCalled();
    bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated" }));
    await expect(service.accept(ID, SHOWN, {}, staff)).resolves.toMatchObject({ shipmentId: "new" });
  });

  it("puts the shipment a nominated booking names in the box, making none", async () => {
    bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [] }));
    const named = { id: OURS, jobNumber: "CZ7", serviceName: "CNSHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", status: "" };
    repo.shipmentsToLink.mockResolvedValue([named]);
    expect(await service.accept(ID, SHOWN, {}, user)).toEqual({ shipmentId: OURS, jobNumber: "CZ7", notes: [] });
    expect(shipments.create).not.toHaveBeenCalled();
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
    // On another sailing meanwhile, or deleted: refused.
    repo.sailingsOf.mockResolvedValue([{ shipmentId: OURS, sailingId: "other", vessel: "WEEK 3", voyage: "" }]);
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toThrow(/WEEK 3/);
    repo.shipmentsToLink.mockResolvedValue([]);
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toThrow(/deleted/);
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
    expect(await service.accept(ID, SHOWN, {}, user)).toEqual({ shipmentId: OURS, jobNumber: "CZ7", notes: ["CZ7: not written."] });
    expect(repo.leftBehindAmong).toHaveBeenCalledWith([OURS], COMPANY);
    expect(roll.backInBox).toHaveBeenCalledWith(behind, user, expect.any(Array));
  });

  it("asks the reason once the sailing is closed for cargo, by the stage it has when it is held, and accepts none on one that left", async () => {
    bookings.hold.mockResolvedValue({ sailing: sailing("closed"), now: booking() });
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toThrow(/closed for cargo/);
    expect(await service.accept(ID, SHOWN, { reason: " Agreed " }, user)).toMatchObject({ jobNumber: "CZLCL1" });
    expect(bookings.accept).toHaveBeenLastCalledWith("tx", expect.anything(), expect.anything(), "Agreed", expect.anything());
    bookings.hold.mockResolvedValue({ sailing: sailing("departed"), now: booking() });
    await expect(service.accept(ID, SHOWN, { reason: "Agreed" }, user)).rejects.toThrow(/has left/);
  });

  it("says when it was decided or changed meanwhile, and undoes the shipment when the box did not take it", async () => {
    bookings.hold.mockResolvedValueOnce("decided").mockResolvedValueOnce("changed");
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "aborted" });
    bookings.accept.mockResolvedValue(false);
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "already_exists" });
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
  });

  describe("whose shipment one of our people put in the box by hand", () => {
    const named = { id: OURS, jobNumber: "CZ7", serviceName: "CNSHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", status: "" };
    beforeEach(() => {
      bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [] }));
      repo.shipmentsToLink.mockResolvedValue([named]);
      repo.sailingsOf.mockResolvedValue([{ shipmentId: OURS, sailingId: SAILING, vessel: "WEEK 2", voyage: "" }]);
    });

    it("is only answered, at any stage, without a reason and on a closed service", async () => {
      repo.get.mockResolvedValue(sailing("departed"));
      const held = { sailing: sailing("departed"), now: booking() };
      bookings.hold.mockResolvedValue(held);
      lanes.requireOpen.mockRejectedValue(new Error("closed"));
      expect(await service.accept(ID, SHOWN, {}, user)).toEqual({ shipmentId: OURS, jobNumber: "CZ7", notes: [] });
      expect(bookings.acceptInBox).toHaveBeenCalledExactlyOnceWith("tx", held, { id: OURS, jobNumber: "CZ7" }, { id: "u1", name: "Jan" });
      expect(bookings.accept).not.toHaveBeenCalled();
      expect(box.boxTouched).not.toHaveBeenCalled();
    });

    it("is not answered once it was taken off, decided or changed meanwhile, or deleted", async () => {
      bookings.acceptInBox.mockResolvedValueOnce(false);
      await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("taken off this sailing") });
      bookings.hold.mockResolvedValueOnce("decided");
      await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "failed_precondition" });
      repo.shipmentsToLink.mockResolvedValue([]);
      await expect(service.accept(ID, SHOWN, {}, user)).rejects.toThrow(/deleted/);
    });
  });

  describe("of one of our shipments that the agent declared dangerous", () => {
    const line = { pieces: "2", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "100", volumePerPcM3: "", packageType: "", stackable: "", adrUn: "", adrClass: "" };
    const own = (cargoDimensions: object[]) => ({ id: OURS, jobNumber: "CZ7", dangerous: "", cargoDimensions, containers: [], totalWeightTons: "0.2", totalVolumeCbm: "2", packages: "" });
    beforeEach(() => {
      shipments.update.mockResolvedValue({});
      bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [], dangerous: true, adrUn: "1263", adrClass: "3" }));
      repo.shipmentsToLink.mockResolvedValue([{ id: OURS, jobNumber: "CZ7", serviceName: "CNSHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", status: "" }]);
    });
    const accepted = async (lines: object[]) => {
      shipments.getById.mockResolvedValue(own(lines));
      return (await service.accept(ID, SHOWN, {}, user)).notes;
    };

    it("writes the goods on its one cargo line, or on a new one, by the shipment's own rules once it is accepted", async () => {
      shipments.update.mockImplementation(async () => expect(bookings.accept).toHaveBeenCalled());
      expect(await accepted([line])).toEqual([]);
      expect(shipments.getById).toHaveBeenCalledWith(OURS, COMPANY);
      expect(shipments.update).toHaveBeenLastCalledWith(OURS, COMPANY, { dangerous: "Yes", cargoDimensions: [{ ...line, adrUn: "1263", adrClass: "3" }] }, "u1", "manager", undefined, undefined, { expectedCargoDimensions: [line] });
      expect(await accepted([])).toEqual([]);
      expect(shipments.update.mock.lastCall![2]).toMatchObject({ dangerous: "Yes", cargoDimensions: [{ adrUn: "1263", adrClass: "3" }] });
    });

    it("writes the packing group with them, and asks for the proper shipping name, which has no field of its own", async () => {
      bookings.getOfCompany.mockResolvedValue(booking({ kind: "nominated", shipmentId: OURS, charges: [], dangerous: true, adrUn: "1263", adrClass: "3", adrProperName: "Paint", adrPackingGroup: "II" }));
      expect(await accepted([line])).toEqual([expect.stringMatching(/^CZ7: the proper shipping name the agent declared is Paint\./)]);
      expect(shipments.update.mock.lastCall![2]).toMatchObject({ cargoDimensions: [{ adrUn: "1263", adrPackingGroup: "II" }] });
    });

    it("marks it dangerous and asks for the line when it has several, and changes nothing where it names them or others", async () => {
      expect(await accepted([line, line])).toEqual([expect.stringMatching(/^CZ7 is marked as dangerous goods\. It has several cargo lines: put UN 1263/)]);
      expect(shipments.update).toHaveBeenLastCalledWith(OURS, COMPANY, { dangerous: "Yes" }, "u1", "manager", undefined, undefined, {});
      shipments.update.mockClear();
      expect(await accepted([{ ...line, adrUn: "1263", adrClass: "3" }])).toEqual([]);
      expect(await accepted([{ ...line, adrUn: "1950", adrClass: "2" }])).toEqual([expect.stringMatching(/^CZ7 names .*1950.*, the agent declared .*1263/)]);
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it("keeps the acceptance and names the goods when the shipment refuses them or cannot be read", async () => {
      const { APIError } = await import("encore.dev/api");
      shipments.update.mockRejectedValueOnce(APIError.permissionDenied("Only its Handled By can change it."));
      expect(await accepted([line])).toEqual([expect.stringMatching(/^CZ7: the dangerous goods the agent declared, .*1263.*, were not written to it - Only its Handled By can change it\. Enter them on the shipment\.$/)]);
      shipments.getById.mockRejectedValueOnce(new Error("down"));
      expect((await service.accept(ID, SHOWN, {}, user)).notes).toEqual([expect.stringContaining("it could not be saved")]);
      expect(bookings.accept).toHaveBeenCalledTimes(2);
    });
  });

  it("finds no booking of another company", async () => {
    bookings.getOfCompany.mockResolvedValue(null);
    await expect(service.accept(ID, SHOWN, {}, user)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.refuse(ID, SHOWN, "no", user)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("refusing, the list and the bell", () => {
  it("refuses with a reason only, whatever the service's state", async () => {
    await expect(service.refuse(ID, SHOWN, " ", user)).rejects.toMatchObject({ code: "invalid_argument" });
    bookings.refuse.mockResolvedValueOnce("refused").mockResolvedValueOnce("changed");
    await service.refuse(ID, SHOWN, " Full ", user);
    expect(bookings.refuse).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), SHOWN, "Full", "", { id: "u1", name: "Jan" }, expect.any(Function));
    // Told with it, in the turn that refuses.
    await (bookings.refuse.mock.calls[0]!.at(-1) as (tx: string) => Promise<void>)("tx");
    expect(record.answered).toHaveBeenCalledWith("tx", expect.objectContaining({ agentText: expect.stringContaining("was refused. Full"), atOnce: true }), user, { id: "u1", name: "Jan" });
    expect(lanes.requireOpen).not.toHaveBeenCalled();
    await expect(service.refuse(ID, SHOWN, "Full", user)).rejects.toMatchObject({ code: "aborted" });
  });

  it("lists a booking without its agent's name when that cannot be read", async () => {
    bookings.waitingOf.mockResolvedValue(new Map([[SAILING, [{ ...booking(), jobNumber: "", shipmentGone: false, onSailingId: null }]]]));
    customers._internalCustomerRefs.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ customers: [{ id: AGENT, companyName: "Sino" }], contacts: [] });
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ id: ID, agentName: "", charges: [{ amount: 100 }], updatedAt: SHOWN, notCounted: "", shipment: null }]);
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ agentName: "Sino" }]);
  });

  it("says of a booking of our shipment whether it is in the box already, its own dangerous goods and what accepting does with the declared ones", async () => {
    const line = { pieces: "1", lengthCm: null, widthCm: null, heightCm: null, weightPerPcKg: null, volumePerPcM3: null, stackable: "" };
    const cargo = (adrUn: string, adrClass: string) => new Map([[OURS, { totalWeightTons: "1", totalVolumeCbm: "2", packages: "1", containers: [], cargoDimensions: [{ ...line, adrUn, adrClass }] }]]);
    const b = { ...booking({ kind: "nominated", shipmentId: OURS, dangerous: true, adrUn: "1263", adrClass: "3" }), jobNumber: "CZ7", shipmentGone: false, onSailingId: SAILING };
    bookings.waitingOf.mockResolvedValue(new Map([[SAILING, [b]]]));
    customers._internalCustomerRefs.mockResolvedValue({ customers: [{ id: AGENT, companyName: "Sino" }], contacts: [] });
    repo.cargoOfShipments.mockResolvedValueOnce(cargo("", "") as never);
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ inBox: true, declaredGoods: "write", ownAdr: [] }]);
    bookings.waitingOf.mockResolvedValue(new Map([[SAILING, [{ ...b, onSailingId: null }]]]));
    repo.cargoOfShipments.mockResolvedValueOnce(cargo("1950", "2") as never);
    expect(await service.waiting(SAILING, COMPANY)).toMatchObject([{ inBox: false, declaredGoods: "differs", ownAdr: [expect.stringContaining("1950")] }]);
  });

  it("asks for what this person hears of (coLoadingAgentRecord.service hearer)", async () => {
    bookings.waitingSailings.mockResolvedValue([]);
    await service.waitingFor(staff);
    await service.waitingFor({ ...user, role: "manager" });
    expect(bookings.waitingSailings.mock.calls).toEqual([[COMPANY, { userId: "u1", manager: false, unheard: [] }], [COMPANY, { userId: "u1", manager: true, unheard: [] }]]);
  });
});
