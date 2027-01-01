import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ _internalAgentCompany: vi.fn(), usersList: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalCustomerRefs: vi.fn() }));
const queue = vi.hoisted(() => ({ shipmentsOf: vi.fn(), standing: vi.fn(), askedOf: vi.fn(), proposalsOf: vi.fn(), toConfirm: vi.fn(), confirm: vi.fn(), takeBack: vi.fn(), ensureConfirmed: vi.fn(), holdConfirmed: vi.fn(), holdBox: vi.fn(), ownInBox: vi.fn(), setReceived: vi.fn(), acceptMeasured: vi.fn(), setHold: vi.fn(), setOurNote: vi.fn(), endHold: vi.fn(), ask: vi.fn(), cargoOf: vi.fn(), change: vi.fn(), holdAsked: vi.fn(), confirmAsked: vi.fn(), refuseAsked: vi.fn(), propose: vi.fn(), proposal: vi.fn(), settleProposal: vi.fn(), addAct: vi.fn(), waitingForUs: vi.fn(), actsFor: vi.fn(), actsSeen: vi.fn() }));
const sailings = vi.hoisted(() => ({ get: vi.fn(), boxShipments: vi.fn(), cargoOfShipments: vi.fn(), shipmentsToLink: vi.fn(), sailingsOf: vi.fn() }));
const lanes = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), requireOpen: vi.fn(), planningVolumePct: vi.fn(async () => 85) }));
const roll = vi.hoisted(() => ({ link: vi.fn(), remove: vi.fn(), move: vi.fn(), mark: vi.fn() }));
const departure = vi.hoisted(() => ({ setStage: vi.fn() }));
const box = vi.hoisted(() => ({ fillOf: vi.fn(), create: vi.fn(), boxTouched: vi.fn() }));
const booked = vi.hoisted(() => ({ waitingInBoxes: vi.fn() }));
const shipments = vi.hoisted(() => ({ create: vi.fn(), requireDetailsEditor: vi.fn() }));
const push = vi.hoisted(() => ({ oweAgentCharges: vi.fn(), deliverShipmentPushes: vi.fn() }));
const records = vi.hoisted(() => ({ add: vi.fn(), ofAgent: vi.fn(), bellFor: vi.fn(), newsOf: vi.fn(), seen: vi.fn(), coordinated: vi.fn() }));
const mail = vi.hoisted(() => ({ emailConfigured: vi.fn() }));
const mails = vi.hoisted(() => ({ standing: vi.fn(), remind: vi.fn(), wanted: vi.fn(), want: vi.fn() }));
const people = vi.hoisted(() => ({ companyUsers: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/coLoadingAgentBox.service", () => ({ coLoadingAgentBoxService: {} }));
vi.mock("../../db/db", () => ({ db: { transaction: (work: (tx: string) => unknown) => work("tx") } }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const said = vi.hoisted(() => ({ inChargeOf: vi.fn(), screeningOfRequest: vi.fn(), requireScreened: vi.fn(async () => "") }));
vi.mock("../../services/coLoadingRequestAccept", () => said);
vi.mock("../../services/coLoadingAgentLimit", () => ({ dayStart: () => new Date(0), requireUnderDaily: vi.fn(), withDailyLimit: (_of: object, _by: object, request: () => Promise<unknown>) => request() }));
vi.mock("~encore/clients", () => ({ auth, customers }));
vi.mock("../../../../lib/companyUsers", () => ({ userEmailOf: async () => " Jana@CTO.cz ", companyUsers: people.companyUsers }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Agent Wang" }));
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ coLoadingAgentQueueRepository: queue, ConfirmedMeanwhile: class extends Error {}, askedByAgent: async () => 0 }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: {} }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../repositories/coLoadingAgentRecord.repository", () => ({ coLoadingAgentRecordRepository: records }));
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: lanes }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: { create: box.create, boxTouched: box.boxTouched }, fillOf: box.fillOf, toItem: (r: object) => r, masterJobArrivalsOf: async () => new Map() }));
vi.mock("../../services/coLoadingRoll.service", () => ({ coLoadingRollService: roll }));
vi.mock("../../services/coLoadingDeparture.service", () => ({ coLoadingDepartureService: departure }));
vi.mock("../../../../lib/email", () => mail);
vi.mock("../../services/coLoadingAgentMail.service", () => ({ coLoadingAgentMailService: mails }));
vi.mock("../../services/coLoadingWaiting", () => booked);
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));
vi.mock("../../services/shipmentPush.service", () => push);

import { APIError } from "encore.dev/api";
import { coLoadingAgentQueueService as service } from "../../services/coLoadingAgentQueue.service";

// Who may do what in the queue of an agent who runs the consolidation, and through which of our own services it goes.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MINE = "aaaaaaaa-1111-4111-8111-111111111111";
const THEIRS = "bbbbbbbb-2222-4222-8222-222222222222";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const OTHER = "cccccccc-3333-4333-8333-444444444444";
const [A, B] = ["eeeeeeee-5555-4555-8555-555555555555", "eeeeeeee-5555-4555-8555-666666666666"];
const LANE = "dddddddd-4444-4444-8444-444444444444";
const EXPORT = "dddddddd-4444-4444-8444-555555555555";
const ASKED = "ffffffff-6666-4666-8666-666666666666";
const agent = { userID: "ag1", companyID: COMPANY, role: "agent" };
const staff = { userID: "u1", companyID: COMPANY, role: "user" };
const boss = { ...staff, role: "manager" };
const lane = (id: string, handlingAgentId: string | null, direction = "import") => ({ id, name: "Shanghai", serviceName: "ISHA", direction, mode: "sea_lcl", origin: "Shanghai", destination: "Praha", inlandWeightKg: null, handlingAgentId, closedAt: null });
const row = (more: object = {}) => ({ id: SAILING, serviceId: LANE, companyId: COMPANY, vessel: "WEEK 2", voyage: "", stage: "open", departureDate: null, masterJobId: null, ...more });
const queued = (id: string, more: object = {}) => ({ id, serviceId: LANE, jobNumber: id === A ? "CZ1" : "CZ2", houseBolNumber: "", shipper: "S", consignee: "C", cargoDescription: "", cancelled: false, receivedOn: null, confirmedAt: new Date(), sailingId: null, vessel: null, voyage: null, stage: null, departureDate: null, loadState: null, measured: null, measuredAt: null, accepted: null, damage: "", shipperId: null, shipperContactId: null, shipperContact: "", pickupAddress: "", pickupPostcode: null, pickupCountry: null, customerReference: "", cargoReadinessDate: null, outOfGauge: "", ...more });
const linkable = (id: string) => ({ id, jobNumber: id === A ? "CZ1" : "CZ2", status: "Booked", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", tradeDirection: "Import", onSailing: null });
const cargo = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 1, weightKg: 100, volumeCbm: 1, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [] };
const proposed = { vessel: "MSC Anna", voyage: "1W", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC" };

/** What the agent's queue holds; asked for a few by id (put, remind), only those of them. */
const listed = (rows: { id: string }[], more = false) => queue.shipmentsOf.mockImplementation(async (_services: string[], _agent: string, _company: string, only?: string[]) => ({ rows: only ? rows.filter((r) => only.includes(r.id)) : rows, more }));

beforeEach(() => {
  vi.resetAllMocks();
  said.inChargeOf.mockResolvedValue("jana@cto.cz");
  said.requireScreened.mockResolvedValue("");
  auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: MINE });
  lanes.list.mockResolvedValue([lane(LANE, MINE), lane(EXPORT, MINE, "export"), lane("theirs", THEIRS)]);
  lanes.planningVolumePct.mockResolvedValue(85);
  for (const read of [lanes.get, lanes.requireOpen]) read.mockResolvedValue(lane(LANE, MINE));
  sailings.get.mockImplementation(async (id: string) => row({ id }));
  sailings.boxShipments.mockResolvedValue([]);
  booked.waitingInBoxes.mockResolvedValue(new Map());
  sailings.cargoOfShipments.mockResolvedValue(new Map());
  sailings.shipmentsToLink.mockImplementation(async (ids: string[]) => ids.map(linkable));
  listed([queued(A), queued(B)]);
  queue.askedOf.mockResolvedValue([]);
  queue.proposalsOf.mockResolvedValue([]);
  queue.ownInBox.mockImplementation(async (_s: string, _a: string, ids: string[]) => ids.map((id) => ({ id, jobNumber: id === A ? "CZ1" : "CZ2", masterJobId: null, loadState: "booked" })));
  for (const said of [queue.setReceived, queue.setHold, queue.setOurNote]) said.mockResolvedValue([{ serviceId: LANE, shipmentId: A, jobNumber: "CZ1", accepted: null }]);
  sailings.sailingsOf.mockResolvedValue([]);
  records.ofAgent.mockResolvedValue([{ id: A, jobNumber: "CZ1" }]);
  records.coordinated.mockResolvedValue([]);
  queue.settleProposal.mockResolvedValue(true);
  box.fillOf.mockReturnValue({ volume: { used: 0, max: 76 }, weight: { used: 0, max: 26_000 }, rows: [] });
  for (const act of [roll.link, roll.remove, roll.move, roll.mark]) act.mockResolvedValue({ notes: [] });
});

/** What the agent does in a box. */
const acts = [() => service.put(SAILING, [A], agent), () => service.takeOut(SAILING, [A], agent), () => service.move(SAILING, [A], OTHER, "Full", agent), () => service.mark(SAILING, [A], "loaded", {}, agent), () => service.close(SAILING, agent)];

describe("whose queue it is", () => {
  it("lists the import services of the agent's own company, whoever the request asks for", async () => {
    const answer = await service.queue(agent, THEIRS);
    expect(answer.services).toEqual([{ id: LANE, name: "Shanghai", origin: "Shanghai", destination: "Praha" }]);
    expect(queue.shipmentsOf).toHaveBeenCalledWith([LANE], MINE, COMPANY);
    expect(answer.shipments.map((s) => s.status)).toEqual(["waiting_box", "waiting_box"]);
  });

  it("is changed by the agent's account only", async () => {
    const all = [() => service.put(SAILING, [A], staff), () => service.takeOut(SAILING, [A], staff), () => service.move(SAILING, [A], OTHER, "Full", staff), () => service.mark(SAILING, [A], "loaded", {}, staff), () => service.close(SAILING, staff), () => service.received([A], null, undefined, staff), () => service.ask(LANE, "nominated", cargo, undefined, staff), () => service.propose(LANE, proposed, "", undefined, staff)];
    for (const call of all) await expect(call()).rejects.toMatchObject({ code: "permission_denied" });
    for (const act of [roll.link, roll.remove, roll.move, roll.mark, departure.setStage, queue.ask, queue.propose, queue.setReceived]) expect(act).not.toHaveBeenCalled();
  });

  it("reaches no box of another agent's service, and none of an export one", async () => {
    sailings.get.mockResolvedValue(row({ serviceId: "theirs" }));
    for (const act of acts) await expect(act()).rejects.toMatchObject({ code: "not_found" });
    sailings.get.mockResolvedValue(row({ serviceId: EXPORT }));
    for (const act of acts) await expect(act()).rejects.toMatchObject({ code: "failed_precondition" });
    for (const id of [EXPORT, "theirs"]) await expect(service.ask(id, "nominated", cargo, undefined, agent)).rejects.toMatchObject({ code: "not_found" });
    for (const act of [roll.link, roll.remove, roll.move, roll.mark, departure.setStage]) expect(act).not.toHaveBeenCalled();
  });
});

describe("the agent's work in a box", () => {
  it("puts its waiting shipments in through our own link, and tells our bell", async () => {
    roll.link.mockResolvedValue({ notes: ["CZ1: check its dates."] });
    await service.put(SAILING, [A.toUpperCase(), A, B], agent);
    expect(roll.link).toHaveBeenCalledWith(SAILING, [A, B], agent, undefined, undefined, expect.any(Function));
    // What could not be done with it is for our people alone.
    expect(records.add).toHaveBeenCalledWith({ companyId: COMPANY, serviceId: LANE, sailingId: SAILING, toSailingId: null, agentCustomerId: MINE, side: "agent", did: "put", dangerous: false, text: "Put in the box: CZ1, CZ2. CZ1: check its dates", agentText: "Put in the box: CZ1, CZ2", shipmentIds: [A, B], mail: "", byId: "ag1", byName: "Agent Wang" });
  });

  it("puts in nothing that is not in its list, is in a box already, or no longer fits the service", async () => {
    listed([queued(A)]);
    await expect(service.put(SAILING, [A, B], agent)).rejects.toMatchObject({ code: "not_found" });
    listed([queued(A, { sailingId: OTHER, stage: "open" })]);
    await expect(service.put(SAILING, [A], agent)).rejects.toMatchObject({ message: "CZ1 is in a box already: use Move." });
    listed([queued(A)]);
    sailings.shipmentsToLink.mockResolvedValue([{ ...linkable(A), serviceName: "OTHER" }]);
    await expect(service.put(SAILING, [A], agent)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(roll.link).not.toHaveBeenCalled();
  });

  it("passes the planned limit and never the container's own, when put in or moved", async () => {
    sailings.cargoOfShipments.mockResolvedValue(new Map([[A, { pcs: null, totalWeightTons: null, totalVolumeCbm: null, freightMode: "Sea Freight", cargoDimensions: [], containers: [], dangerous: "" }]]));
    box.fillOf.mockReturnValue({ volume: { used: 77, max: 76 }, weight: null, rows: [] });
    // It adds nothing known: not held.
    await expect(service.put(SAILING, [A], agent)).resolves.toBeUndefined();
    sailings.cargoOfShipments.mockResolvedValue(new Map([[A, { pcs: "1", totalWeightTons: "0.5", totalVolumeCbm: "2", freightMode: "Sea Freight", cargoDimensions: [], containers: [], dangerous: "" }]]));
    for (const act of [() => service.put(SAILING, [A], agent), () => service.move(SAILING, [A], OTHER, "Full", agent)]) await expect(act()).rejects.toMatchObject({ message: expect.stringContaining("does not fit in the box") });
    expect(roll.move).not.toHaveBeenCalled();
  });

  it("judges the box again as it stands when the shipments go in: closed, taken from the agent, or filled meanwhile", async () => {
    await service.put(SAILING, [A], agent);
    const within = roll.link.mock.calls[0]![5] as (tx: unknown, now: object) => Promise<void>;
    const tx = {};
    const held = (service_: object | undefined, inBox: string[] = [], confirmed = 1) => (queue.holdBox.mockResolvedValue({ service: service_, inBox }), queue.holdConfirmed.mockResolvedValue(confirmed));
    held(lane(LANE, MINE));
    await expect(within(tx, row())).resolves.toBeUndefined();
    await expect(within(tx, row({ stage: "closed" }))).rejects.toMatchObject({ code: "failed_precondition" });
    held(lane(LANE, THEIRS));
    await expect(within(tx, row())).rejects.toMatchObject({ code: "not_found" });
    held({ ...lane(LANE, MINE), closedAt: new Date() });
    await expect(within(tx, row())).rejects.toMatchObject({ code: "not_found" });
    held(lane(LANE, MINE), [B]);
    await expect(within(tx, row())).rejects.toMatchObject({ code: "aborted" });
    held(lane(LANE, MINE), [], 0);
    await expect(within(tx, row())).rejects.toMatchObject({ message: expect.stringContaining("no longer in your list") });
  });

  it("takes out of an open box only, and keeps what our people put in themselves in its list", async () => {
    await service.takeOut(SAILING, [A], agent);
    expect(queue.ensureConfirmed).toHaveBeenCalledWith(LANE, MINE, [A], COMPANY);
    expect(roll.remove).toHaveBeenCalledWith(SAILING, [A], undefined, false, agent);
    sailings.get.mockResolvedValue(row({ stage: "closed" }));
    await expect(service.takeOut(SAILING, [A], agent)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(roll.remove).toHaveBeenCalledTimes(1);
  });

  it("neither takes out nor moves what is on our Master Job of the box", async () => {
    sailings.get.mockImplementation(async (id: string) => row({ id, masterJobId: "mj" }));
    queue.ownInBox.mockResolvedValue([{ id: A, jobNumber: "CZ1", masterJobId: "mj", loadState: "booked" }]);
    for (const act of [() => service.takeOut(SAILING, [A], agent), () => service.move(SAILING, [A], OTHER, "Full", agent)]) await expect(act()).rejects.toMatchObject({ message: expect.stringContaining("Master Job") });
    // Marking it is the agent's: it stays on the Master Job.
    await service.mark(SAILING, [A], "short_shipped", { reason: "no_space" }, agent);
    expect(roll.mark).toHaveBeenCalledWith(SAILING, [A], "short_shipped", false, agent, expect.any(Function), { reason: "no_space" });
  });

  it("moves with a reason to another box of the same service, with none of our facts written", async () => {
    await expect(service.move(SAILING, [A], OTHER, "  ", agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.move(SAILING, [A], SAILING, "Full", agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await service.move(SAILING, [A], OTHER, " Full ", agent);
    expect(roll.move).toHaveBeenCalledWith(SAILING, [A], OTHER, "Full", { copyFacts: false, leaveMasterJob: false }, agent, false, expect.any(Function));
    expect(records.add).toHaveBeenCalledWith(expect.objectContaining({ text: "Moved to WEEK 2: CZ1. Reason: Full", toSailingId: OTHER }));
    // Closed while it was on its way: no longer moved out.
    const within = roll.move.mock.calls[0]![7] as (tx: unknown, now: object, from: object) => Promise<void>;
    queue.holdBox.mockResolvedValue({ service: lane(LANE, MINE), inBox: [] });
    await expect(within({}, row({ id: OTHER }), row())).resolves.toBeUndefined();
    await expect(within({}, row({ id: OTHER }), row({ stage: "closed" }))).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("marks its own shipments until the box leaves, never In hub", async () => {
    await expect(service.mark(SAILING, [A], "in_hub", {}, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    queue.ownInBox.mockResolvedValue([]);
    await expect(service.mark(SAILING, [A], "loaded", {}, agent)).rejects.toMatchObject({ code: "not_found" });
    queue.ownInBox.mockResolvedValue([{ id: A, jobNumber: "CZ1", masterJobId: null, loadState: "booked" }]);
    sailings.get.mockResolvedValue(row({ stage: "departed" }));
    await expect(service.mark(SAILING, [A], "loaded", {}, agent)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(roll.mark).not.toHaveBeenCalled();
  });

  // A Short-shipped one takes no room; any other mark puts it back in the box.
  it("takes a Short-shipped mark back only while the cargo still fits in the real box", async () => {
    const inBox = (id: string, volumeCbm: number, loadState: string, counted = true) => ({ shipmentId: id, volumeCbm, weightKg: 10, loadState, counted });
    queue.ownInBox.mockResolvedValue([{ id: A, jobNumber: "CZ1", masterJobId: null, loadState: "short_shipped" }]);
    box.fillOf.mockReturnValue({ volume: { used: 70, max: 76 }, weight: null, rows: [inBox(A, 10, "short_shipped"), inBox(B, 70, "booked")] });
    for (const state of ["loaded", "booked"]) await expect(service.mark(SAILING, [A], state, {}, agent)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("does not fit in the box: 80 of at most 76 cbm") });
    expect(roll.mark).not.toHaveBeenCalled();
    // Short-shipped once more adds nothing, and neither does a cancelled one.
    await service.mark(SAILING, [A], "short_shipped", { reason: "no_space" }, agent);
    box.fillOf.mockReturnValue({ volume: { used: 70, max: 76 }, weight: null, rows: [inBox(A, 10, "short_shipped", false), inBox(B, 70, "booked")] });
    await service.mark(SAILING, [A], "loaded", {}, agent);
    box.fillOf.mockReturnValue({ volume: { used: 60, max: 76 }, weight: null, rows: [inBox(A, 10, "short_shipped"), inBox(B, 60, "booked")] });
    await service.mark(SAILING, [A], "loaded", {}, agent);
    expect(roll.mark).toHaveBeenCalledTimes(3);
    // Judged again in the transaction that marks it: filled, or gone, meanwhile.
    const within = roll.mark.mock.calls[2]![5] as (tx: unknown, now: object) => Promise<void>;
    queue.holdBox.mockResolvedValue({ service: lane(LANE, MINE), inBox: [B] });
    await expect(within({}, row({ stage: "closed" }))).resolves.toBeUndefined();
    await expect(within({}, row({ stage: "departed" }))).rejects.toMatchObject({ code: "failed_precondition" });
    queue.holdBox.mockResolvedValue({ service: lane(LANE, MINE), inBox: [B, OTHER] });
    await expect(within({}, row())).rejects.toMatchObject({ code: "aborted" });
  });

  it("closes an open box, and is not told of a sanctions match: we are", async () => {
    await service.close(SAILING, agent);
    expect(departure.setStage).toHaveBeenCalledWith(SAILING, "closed", { markLoaded: false }, agent);
    departure.setStage.mockRejectedValue(APIError.permissionDenied("A party on this sailing matched in sanctions screening: only a manager sets it to Closed for cargo, with the reason."));
    const refused = await service.close(SAILING, agent).catch((err: Error) => err);
    expect(refused).toMatchObject({ code: "failed_precondition" });
    expect((refused as Error).message).not.toMatch(/sanction|manager|party/i);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining("a manager has to do it") }));
    sailings.get.mockResolvedValue(row({ stage: "departed" }));
    await expect(service.close(SAILING, agent)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("stands though our bell could not be told", async () => {
    records.add.mockRejectedValue(new Error("down"));
    await expect(service.put(SAILING, [A], agent)).resolves.toBeUndefined();
  });
});

describe("a booking made before the queue", () => {
  it("that names what is put in takes no second room", async () => {
    await service.put(SAILING, [A], agent);
    expect(booked.waitingInBoxes).toHaveBeenCalledWith([expect.objectContaining({ id: SAILING })], COMPANY, [A]);
  });
});

describe("what the agent asks us for", () => {
  it("books cargo once per form, on a service still its own", async () => {
    queue.ask.mockImplementation(async (_v: unknown, _c: string, _b: unknown, judge: (s: object | undefined, n: number) => void) => (judge(lane(LANE, MINE), 0), { id: "new" }));
    expect(await service.ask(LANE, "nominated", cargo, undefined, agent)).toEqual({ id: "new" });
    expect(queue.ask).toHaveBeenCalledWith(expect.objectContaining({ serviceId: LANE, agentCustomerId: MINE, kind: "nominated" }), COMPANY, { id: "ag1", name: "Agent Wang" }, expect.any(Function), expect.any(Date));
    const judge = queue.ask.mock.calls[0]![3] as (s: object | undefined, n: number) => void;
    expect(() => judge(lane(LANE, THEIRS), 0)).toThrow(/not found/);
    expect(() => judge(lane(LANE, MINE), 200)).toThrow(/waiting for us/);
    const fields = (queue.ask.mock.calls[0]![0] as { fields: object }).fields;
    queue.ask.mockResolvedValue({ earlier: { id: "first", serviceId: LANE, kind: "nominated", status: "asked", ...fields } });
    expect(await service.ask(LANE, "nominated", cargo, A, agent)).toEqual({ id: "first" });
    await expect(service.ask(LANE, "nominated", { ...cargo, colli: 9 }, A, agent)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.ask(LANE, "routed", cargo, undefined, agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("changes and withdraws only its own", async () => {
    queue.cargoOf.mockResolvedValue({ id: ASKED, serviceId: LANE, agentCustomerId: THEIRS, kind: "nominated" });
    for (const call of [() => service.changeAsked(ASKED, cargo, "x", agent), () => service.withdrawAsked(ASKED, "x", agent)]) await expect(call()).rejects.toMatchObject({ code: "not_found" });
    queue.proposal.mockResolvedValue({ id: ASKED, agentCustomerId: THEIRS });
    await expect(service.withdrawProposal(ASKED, agent)).rejects.toMatchObject({ code: "not_found" });
    expect(queue.change).not.toHaveBeenCalled();
    expect(queue.settleProposal).not.toHaveBeenCalled();
    queue.cargoOf.mockResolvedValue({ id: ASKED, serviceId: LANE, agentCustomerId: MINE, kind: "nominated" });
    queue.change.mockResolvedValue("changed");
    await expect(service.withdrawAsked(ASKED, "x", agent)).rejects.toMatchObject({ code: "aborted" });
  });

  it("proposes a box as a sailing is checked", async () => {
    queue.propose.mockResolvedValue({ id: "p1" });
    expect(await service.propose(LANE, proposed, " soon ", undefined, agent)).toEqual({ id: "p1" });
    expect(queue.propose).toHaveBeenCalledWith(expect.objectContaining({ note: "soon", agentCustomerId: MINE }), COMPANY, expect.anything(), expect.any(Function), expect.any(Date));
    await expect(service.propose(LANE, { ...proposed, pol: "" }, "", undefined, agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("proposes a box once for one form, however often it is sent", async () => {
    const first = { id: "p1", serviceId: LANE, status: "waiting", note: "", ...proposed, containerCount: 1, cutoffDate: null, departureDate: null };
    queue.propose.mockResolvedValue({ earlier: first });
    expect(await service.propose(LANE, proposed, "", ASKED, agent)).toEqual({ id: "p1" });
    expect(queue.propose.mock.calls[0]![0]).toMatchObject({ requestId: ASKED });
    expect(records.add).not.toHaveBeenCalled();
    await expect(service.propose(LANE, { ...proposed, vessel: "Other" }, "", ASKED, agent)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.propose(LANE, proposed, "", "x", agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("says the day its cargo came in, on what is in its list", async () => {
    await service.received([A], "2026-01-02", undefined, agent);
    expect(queue.setReceived).toHaveBeenCalledWith(MINE, [A], "2026-01-02", COMPANY, { id: "ag1", name: "Agent Wang" }, undefined);
    expect(records.add).toHaveBeenCalledWith(expect.objectContaining({ side: "agent", did: "received", sailingId: null, shipmentIds: [A], text: "Received on 02.01.2026: CZ1", agentText: "Received on 02.01.2026: CZ1" }));
    await expect(service.received([A], "2999-01-01", undefined, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    // Put in a box by our people, never confirmed: it gets its row first.
    listed([queued(A, { confirmedAt: null, sailingId: SAILING })]);
    await service.received([A], null, undefined, agent);
    expect(queue.ensureConfirmed).toHaveBeenCalledWith(LANE, MINE, [A], COMPANY);
    queue.setReceived.mockResolvedValue(null);
    await expect(service.received([B], null, undefined, agent)).rejects.toMatchObject({ code: "not_found" });
  });
});

/** A shipment's cargo as it is declared: 10 colli, 1,200 kg, 8 cbm. */
const own = (more: object = {}) => ({ pcs: "10", totalWeightTons: "1.2", totalVolumeCbm: "8", freightMode: "Sea Freight", cargoDimensions: [], containers: [], dangerous: "", accepted: null, ...more });
const [FIGURES, SAID] = [{ colli: 9, weightKg: 1250, volumeCbm: null }, "Measured 9 colli (declared 10), 1,250 kg (declared 1,200)"];

describe("what the agent measured", () => {
  beforeEach(() => sailings.cargoOfShipments.mockResolvedValue(new Map([[A, own()]])));

  it("goes with the day it came, of one shipment, told beside what is declared", async () => {
    await service.received([A], "2026-01-02", { ...FIGURES, damage: " Wet carton " }, agent);
    expect(queue.setReceived).toHaveBeenCalledWith(MINE, [A], "2026-01-02", COMPANY, expect.anything(), { figures: FIGURES, damage: "Wet carton", words: `${SAID}. Damage: Wet carton` });
    expect(records.add).toHaveBeenCalledWith(expect.objectContaining({ did: "received", text: `Received on 02.01.2026: CZ1. ${SAID}. Damage: Wet carton` }));
    expect(box.boxTouched).not.toHaveBeenCalled();
    await expect(service.received([A, B], "2026-01-02", { ...FIGURES, damage: "" }, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.received([A], "2026-01-02", { ...FIGURES, colli: 0, damage: "" }, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(queue.setReceived).toHaveBeenCalledTimes(1);
  });

  it("measures the box again when figures that counted in it are taken back", async () => {
    queue.setReceived.mockResolvedValue([{ serviceId: LANE, shipmentId: A, jobNumber: "CZ1", accepted: FIGURES }]);
    sailings.sailingsOf.mockResolvedValue([{ shipmentId: A, sailingId: SAILING }]);
    await service.received([A], null, undefined, agent);
    expect(box.boxTouched).toHaveBeenCalledWith(SAILING, COMPANY);
  });

  it("is accepted by whoever may change the shipment, and says when the box is over its limit by it", async () => {
    queue.acceptMeasured.mockImplementation(async (...args: unknown[]) => {
      expect((args[5] as (m: object) => string)(FIGURES)).toBe(SAID);
      return { told: { serviceId: LANE, shipmentId: A, jobNumber: "CZ1" }, measured: FIGURES };
    });
    sailings.sailingsOf.mockResolvedValue([{ shipmentId: A, sailingId: SAILING }]);
    sailings.get.mockResolvedValue(row({ overNotified: true }));
    expect(await service.acceptMeasured(LANE, A, "at", staff)).toEqual({ over: true });
    expect(shipments.requireDetailsEditor).toHaveBeenCalledWith(A, staff);
    expect(queue.acceptMeasured).toHaveBeenCalledWith(MINE, A, "at", COMPANY, { id: "u1", name: "Agent Wang" }, expect.any(Function));
    expect(records.add).toHaveBeenCalledWith(expect.objectContaining({ side: "ours", did: "accepted", agentText: `What you measured is accepted: CZ1. ${SAID}` }));
    expect(box.boxTouched).toHaveBeenCalledWith(SAILING, COMPANY);
    sailings.sailingsOf.mockResolvedValue([]);
    expect(await service.acceptMeasured(LANE, A, "at", staff)).toEqual({ over: false });
  });

  it("is not accepted by others, nor unseen, nor twice", async () => {
    shipments.requireDetailsEditor.mockRejectedValueOnce(APIError.permissionDenied("no"));
    await expect(service.acceptMeasured(LANE, A, "at", staff)).rejects.toMatchObject({ code: "permission_denied" });
    expect(queue.acceptMeasured).not.toHaveBeenCalled();
    for (const [outcome, code] of [["gone", "not_found"], ["changed", "aborted"], ["same", "failed_precondition"]] as const) {
      queue.acceptMeasured.mockResolvedValue(outcome);
      await expect(service.acceptMeasured(LANE, A, "at", staff)).rejects.toMatchObject({ code });
    }
    await expect(service.acceptMeasured(LANE, B, "at", staff)).rejects.toMatchObject({ code: "not_found" });
    expect(records.add).not.toHaveBeenCalled();
  });
});

describe("what the agent plans by", () => {
  it("is in its list until the box has left, with the contact as the Customer Database has it, read for the company", async () => {
    const at = { shipperId: "cust", shipperContactId: "c1", shipperContact: "typed", pickupAddress: "1 Harbour Rd", pickupPostcode: null, pickupCountry: null, customerReference: "PO 7", cargoReadinessDate: null, outOfGauge: "" };
    listed([queued(A, at), queued(B, { ...at, sailingId: SAILING, stage: "departed", loadState: "loaded" })]);
    customers._internalCustomerRefs.mockResolvedValue({ contacts: [{ id: "c1", name: "Li Wei", email: "", phone: "+86 1" }] });
    const plans = (await service.queue(agent)).shipments.map((s) => s.plan);
    expect(plans).toEqual([expect.objectContaining({ contact: "Li Wei, +86 1", pickup: "1 Harbour Rd", orderReference: "PO 7" }), null]);
    expect(customers._internalCustomerRefs).toHaveBeenCalledWith({ customerIds: ["cust"] }, { authData: { userID: "", companyID: COMPANY, role: "user" } });
    // The list never fails for them.
    customers._internalCustomerRefs.mockRejectedValue(new Error("down"));
    expect((await service.queue(agent)).shipments[0]!.plan).toMatchObject({ contact: "typed" });
  });
});

describe("dangerous goods the agent puts in a box", () => {
  it("are named in our bell and mark it, put in or moved", async () => {
    const line = { pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "", stackable: "", adrUn: "1263", adrClass: "3" };
    sailings.cargoOfShipments.mockResolvedValue(new Map([[A, own({ cargoDimensions: [line] })], [B, own()]]));
    await service.put(SAILING, [A, B], agent);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ did: "put", dangerous: true, text: "Put in the box: CZ1, CZ2. Dangerous goods: CZ1 (UN 1263 · class 3)" }));
    await service.move(SAILING, [A], OTHER, "Full", agent);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ did: "moved", dangerous: true }));
    await service.put(SAILING, [B], agent);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ dangerous: false }));
  });
});

describe("our side", () => {
  it("confirms to the import service's own agent, all or none", async () => {
    queue.toConfirm.mockResolvedValue({ rows: [{ id: A }, { id: B }], more: false });
    expect(await service.confirm(LANE, [A, B], "", staff)).toEqual({ confirmed: 2 });
    expect(queue.confirm).toHaveBeenCalledWith(LANE, MINE, [A, B], COMPANY, { id: "u1", name: "Agent Wang" }, expect.any(Function), "");
    queue.toConfirm.mockResolvedValue({ rows: [{ id: A }], more: false });
    await expect(service.confirm(LANE, [A, B], "", staff)).rejects.toMatchObject({ code: "failed_precondition" });
    for (const other of [lane(LANE, null), lane(LANE, MINE, "export")]) {
      lanes.requireOpen.mockResolvedValue(other);
      await expect(service.confirm(LANE, [A], "", staff)).rejects.toMatchObject({ code: "failed_precondition" });
    }
    expect(queue.confirm).toHaveBeenCalledTimes(1);
  });

  it("says when a list is cut short", async () => {
    queue.toConfirm.mockResolvedValue({ rows: [{ id: A, jobNumber: "CZ1" }], more: true });
    listed([queued(B)], true);
    // Counted by what it stands on, put together by status.
    queue.standing.mockResolvedValue([{ serviceId: LANE, cancelled: false, stage: null, loadState: null, n: 400 }, { serviceId: LANE, cancelled: false, stage: "open", loadState: "booked", n: 100 }, { serviceId: LANE, cancelled: false, stage: "closed", loadState: "booked", n: 20 }]);
    expect(await service.ofService(LANE, COMPANY)).toMatchObject({ toConfirm: [{ id: A }], moreToConfirm: true, shipments: [{ id: B }], more: true, counts: [{ serviceId: LANE, status: "waiting_box", count: 400 }, { serviceId: LANE, status: "in_box", count: 120 }] });
    lanes.get.mockResolvedValue(lane(LANE, MINE, "export"));
    expect(await service.ofService(LANE, COMPANY)).toEqual({ toConfirm: [], moreToConfirm: false, shipments: [], more: false, counts: null, asked: [], proposals: [], emailOn: false, reminders: [] });
  });

  it("takes back only what is in no box", async () => {
    queue.takeBack.mockResolvedValueOnce("done").mockResolvedValueOnce("in_box").mockResolvedValueOnce("gone");
    await expect(service.takeBack(LANE, [A], staff)).resolves.toBeUndefined();
    await expect(service.takeBack(LANE, [A], staff)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.takeBack(LANE, [A], staff)).rejects.toMatchObject({ code: "not_found" });
  });

  it("makes a shipment of the agent's cargo in one transaction with its confirmation and its money, in no box", async () => {
    const asked = { id: ASKED, companyId: COMPANY, serviceId: LANE, agentCustomerId: MINE, status: "asked", ...cargo, kind: "routed", weightKg: "100.0", volumeCbm: "1.000", charges: [{ type: "revenue", what: "Freight", amount: 5, currency: "EUR" }] };
    queue.cargoOf.mockResolvedValue(asked);
    queue.holdAsked.mockResolvedValue(asked);
    // Routed: a manager's. Nominated cargo any of us confirms.
    await expect(service.acceptAsked(ASKED, "t", {}, staff)).rejects.toMatchObject({ code: "permission_denied" });
    expect(shipments.create).not.toHaveBeenCalled();
    shipments.create.mockImplementation(async (_c: string, _v: object, _u: string, o: { within: { before: (tx: unknown) => Promise<void>; after: (tx: unknown, s: object) => Promise<void> } }) => {
      await o.within.before("tx");
      await o.within.after("tx", { id: A });
      return { shipment: { id: A, jobNumber: "CZ9" } };
    });
    expect(await service.acceptAsked(ASKED, "t", {}, boss)).toEqual({ shipmentId: A, jobNumber: "CZ9" });
    expect(shipments.create).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ personInCharge: "jana@cto.cz", agentId: MINE }), "u1", expect.anything());
    expect(queue.confirmAsked).toHaveBeenCalledWith("tx", asked, A, { id: "u1", name: "Agent Wang" });
    expect(push.oweAgentCharges).toHaveBeenCalledWith("tx", { companyId: COMPANY, shipmentId: A, userId: "u1", role: "manager" }, ASKED);
    expect(roll.link).not.toHaveBeenCalled();
    // Changed by the agent meanwhile, or answered by a colleague: nothing is made.
    for (const [now, code] of [["changed", "aborted"], ["decided", "failed_precondition"]] as const) {
      queue.holdAsked.mockResolvedValue(now);
      await expect(service.acceptAsked(ASKED, "t", {}, boss)).rejects.toMatchObject({ code });
    }
    expect(queue.confirmAsked).toHaveBeenCalledTimes(1);
    lanes.requireOpen.mockResolvedValue(lane(LANE, THEIRS));
    await expect(service.acceptAsked(ASKED, "t", {}, boss)).rejects.toMatchObject({ message: expect.stringContaining("another handling agent") });
  });

  it("makes a sailing of a proposed box once, and refuses with a reason", async () => {
    queue.proposal.mockResolvedValue({ id: ASKED, serviceId: LANE, agentCustomerId: MINE, containerCount: 1, cutoffDate: null, departureDate: null, ...proposed, note: "x" });
    box.create.mockImplementation(async (_s: string, _i: object, _a: object, within: (tx: unknown, made: object) => Promise<void>) => (await within("tx", { id: SAILING }), { id: SAILING }));
    expect(await service.approve(ASKED, undefined, staff)).toEqual({ sailingId: SAILING });
    expect(queue.settleProposal).toHaveBeenCalledWith(ASKED, COMPANY, { status: "approved", sailingId: SAILING }, expect.anything(), "tx");
    queue.settleProposal.mockResolvedValue(false);
    await expect(service.approve(ASKED, undefined, staff)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.refuseProposal(ASKED, " ", staff)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.refuseAsked(ASKED, "t", "", staff)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("says its note with the confirming and changes it later; the agent reads it without who wrote it", async () => {
    queue.toConfirm.mockResolvedValue({ rows: [{ id: A, jobNumber: "CZ1" }], more: false });
    await service.confirm(LANE, [A], " Deliver to the CFS by the 5th. ", staff);
    expect(queue.confirm).toHaveBeenCalledWith(LANE, MINE, [A], COMPANY, expect.anything(), expect.any(Function), "Deliver to the CFS by the 5th.");
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ side: "ours", did: "confirmed", text: "Confirmed to the agent: CZ1. Our note: Deliver to the CFS by the 5th", agentText: "Confirmed to you: CZ1. Deliver to the CFS by the 5th" }));
    await service.noteToAgent(LANE, [A], "By the 6th", staff);
    expect(queue.setOurNote).toHaveBeenCalledWith(MINE, [A], "By the 6th", COMPANY);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ side: "ours", did: "note", agentText: "Note on CZ1: By the 6th" }));
    queue.setOurNote.mockResolvedValue([]);
    records.add.mockClear();
    await service.noteToAgent(LANE, [A], "By the 6th", staff);
    expect(records.add).not.toHaveBeenCalled();
    queue.setOurNote.mockResolvedValue(null);
    await expect(service.noteToAgent(LANE, [A], "x", staff)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.noteToAgent(LANE, [A], "x".repeat(301), staff)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("tells a manager of what no coordinator who is still here hears", async () => {
    queue.waitingForUs.mockResolvedValue([]);
    records.bellFor.mockResolvedValue([]);
    records.coordinated.mockResolvedValue([{ id: LANE, coordinatorIds: ["gone"] }, { id: OTHER, coordinatorIds: ["gone", "here"] }]);
    people.companyUsers.mockResolvedValue([{ id: "here", email: "", displayName: "" }]);
    await service.work(staff);
    expect(records.bellFor).toHaveBeenLastCalledWith(COMPANY, { userId: "u1", manager: false, unheard: [] }, expect.any(Date));
    await service.work(boss);
    for (const read of [queue.waitingForUs, records.bellFor]) expect(read.mock.lastCall!.slice(0, 2)).toEqual([COMPANY, { userId: "u1", manager: true, unheard: [LANE] }]);
    // Not known: they are taken to be here.
    people.companyUsers.mockRejectedValue(new Error("down"));
    await service.work(boss);
    expect(records.bellFor.mock.lastCall![1]).toMatchObject({ unheard: [] });
  });
});

describe("what each side tells the other", () => {
  it("holds cargo with a reason of the list, Other in words, and takes the hold off", async () => {
    await expect(service.hold([A], "weather", "", agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.hold([A], "other", " ", agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.hold([A], "shipper", "", staff)).rejects.toMatchObject({ code: "permission_denied" });
    expect(queue.setHold).not.toHaveBeenCalled();
    await service.hold([A], "shipper", " called twice ", agent);
    expect(queue.setHold).toHaveBeenCalledWith(MINE, [A], "shipper", "called twice", COMPANY);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ side: "agent", did: "hold", text: "On hold: CZ1. Shipper not reachable: called twice" }));
    await service.hold([A], "", "left over", agent);
    expect(queue.setHold).toHaveBeenLastCalledWith(MINE, [A], "", "", COMPANY);
  });

  it("asks why a shipment is Short-shipped before anything is marked, and says it in the bell", async () => {
    for (const said of [{}, { reason: "bad" }, { reason: "other", note: " " }]) await expect(service.mark(SAILING, [A], "short_shipped", said, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(roll.mark).not.toHaveBeenCalled();
    await service.mark(SAILING, [A], "short_shipped", { reason: "no_space", note: "too high" }, agent);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ did: "marked", text: "CZ1 marked Short-shipped: No space: too high" }));
    sailings.cargoOfShipments.mockResolvedValue(new Map([[A, { pcs: "10", totalWeightTons: "1", totalVolumeCbm: "2", freightMode: "Sea Freight", cargoDimensions: [], containers: [], dangerous: "" }]]));
    await service.mark(SAILING, [A], "loaded", { loadedColli: 6 }, agent);
    expect(records.add).toHaveBeenLastCalledWith(expect.objectContaining({ text: "CZ1 marked Loaded: 6 of 10 colli" }));
    for (const loadedColli of [0, 10, 2.5]) await expect(service.mark(SAILING, [A], "loaded", { loadedColli }, agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("lists the agent's news as its own account's, and to our people all of it", async () => {
    records.newsOf.mockResolvedValue([{ id: "n1", serviceId: LANE, service: "Shanghai", sailingId: null, vessel: "", voyage: "", did: "confirmed", shipmentIds: [A], text: "Confirmed", agentText: "Confirmed to you: CZ1", at: new Date("2026-12-31T08:00:00Z") }]);
    expect(await service.news(agent, THEIRS)).toEqual([{ id: "n1", at: "2026-12-31T08:00:00.000Z", serviceId: LANE, service: "Shanghai", sailingId: null, sailing: "", text: "Confirmed to you: CZ1" }]);
    expect(records.newsOf).toHaveBeenLastCalledWith([LANE, EXPORT], MINE, COMPANY, "ag1", expect.any(Date));
    await service.news(boss, MINE);
    expect(records.newsOf).toHaveBeenLastCalledWith([LANE, EXPORT], MINE, COMPANY, null, expect.any(Date));
    // Our answer to a charge for the box names its amount: a manager's to read, as the box costs are.
    records.newsOf.mockResolvedValue([{ id: "n2", serviceId: LANE, service: "Shanghai", sailingId: null, vessel: "", voyage: "", did: "answered", shipmentIds: [], text: "Accepted the agent's charge: Storage", agentText: "Your charge is accepted: 250.00 EUR, Storage", at: new Date("2026-12-31T08:00:00Z") }]);
    expect((await service.news(boss, MINE))[0]!.text).toContain("250.00 EUR");
    expect((await service.news({ ...boss, role: "user" }, MINE))[0]!.text).toBe("Accepted the agent's charge: Storage");
    await service.newsSeen([A, A, "x"], agent);
    expect(records.seen).toHaveBeenCalledWith([A], COMPANY, "ag1", { side: "ours", agentCustomerId: MINE });
    await expect(service.newsSeen([A], boss)).rejects.toMatchObject({ code: "permission_denied" });
  });
});

describe("e-mail to the agent (Council Outlay 18, T4)", () => {
  it("reminds of what waits with the agent, all or none, and of nothing that left, was cancelled or is not its", async () => {
    mails.remind.mockResolvedValue({ emailed: false });
    await service.remind(LANE, [A, B], "S", "T", staff);
    expect(mails.remind).toHaveBeenCalledWith({ serviceId: LANE, agentCustomerId: MINE, shipmentIds: [A, B], jobs: "CZ1, CZ2" }, "S", "T", staff);
    mails.remind.mockClear();
    for (const gone of [{ cancelled: true }, { sailingId: SAILING, stage: "departed" }]) {
      listed([queued(A), queued(B, gone)]);
      await expect(service.remind(LANE, [A, B], "S", "T", staff)).rejects.toThrow(/does not wait with the agent/);
    }
    listed([queued(A)]);
    await expect(service.remind(LANE, [B], "S", "T", staff)).rejects.toThrow(/does not wait/);
    lanes.requireOpen.mockResolvedValue(lane(EXPORT, MINE, "export"));
    await expect(service.remind(EXPORT, [A], "S", "T", staff)).rejects.toThrow(/does not wait/);
    expect(mails.remind).not.toHaveBeenCalled();
  });

  it("is switched by the agent's own account, and our people are offered no switch", async () => {
    mails.wanted.mockResolvedValue({ on: true });
    expect(await service.mail(agent)).toEqual({ on: true });
    expect(await service.mail(boss)).toBeNull();
    await service.setMail(false, agent);
    expect(mails.want).toHaveBeenCalledWith(false, agent);
    await expect(service.setMail(false, boss)).rejects.toThrow();
    expect(mails.want).toHaveBeenCalledTimes(1);
  });

  it("goes at once for a refusal and an approved box, not for a confirmed booking", async () => {
    const said = () => records.add.mock.calls.map(([a]) => a.mail);
    mail.emailConfigured.mockReturnValue(true);
    queue.proposal.mockResolvedValue({ id: ASKED, serviceId: LANE, agentCustomerId: MINE, status: "waiting", ...proposed });
    await service.refuseProposal(ASKED, "Full", boss);
    expect(said()).toEqual(["now"]);
    box.create.mockImplementation(async (_s: string, _i: object, _a: object, within: (tx: unknown, made: object) => Promise<void>) => (await within("tx", { id: SAILING }), { id: SAILING }));
    await service.approve(ASKED, undefined, boss);
    expect(said()).toEqual(["now", "now"]);
    queue.toConfirm.mockResolvedValue({ rows: [{ id: A, jobNumber: "CZ1" }], more: false });
    await service.confirm(LANE, [A], "", staff);
    expect(said().at(-1)).toBe("daily");
    mail.emailConfigured.mockReturnValue(false);
    await service.refuseProposal(ASKED, "Full", boss);
    expect(said().at(-1)).toBe("");
  });
});
