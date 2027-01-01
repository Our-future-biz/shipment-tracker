import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), shipmentFacts: vi.fn(), peopleOf: vi.fn(), linksForDeparture: vi.fn(), sailingsOf: vi.fn(), leftBehindOf: vi.fn(async (..._args: unknown[]): Promise<Set<string>> => new Set()), shipmentsToLink: vi.fn(), leftBehindAmong: vi.fn() }));
const sailings = vi.hoisted(() => ({ moveAsked: vi.fn(), moveShipment: vi.fn(), moveShipments: vi.fn(), setStage: vi.fn(), unlinkShipment: vi.fn(), unlinkShipments: vi.fn(), setLoadStates: vi.fn(), linkShipments: vi.fn() }));
const shipments = vi.hoisted(() => ({ update: vi.fn() }));
const masterJobs = vi.hoisted(() => ({ unlinkShipment: vi.fn(), update: vi.fn(), giveBoxFacts: vi.fn(), splitFollowsBox: vi.fn(), takeBoxFactsBack: vi.fn(), leaveItsBoxes: vi.fn() }));
const stored = vi.hoisted(() => ({ shipment: vi.fn(), houses: vi.fn(), masterJob: vi.fn(), masterJobContainers: vi.fn(), containers: vi.fn() }));
const chat = vi.hoisted(() => ({ post: vi.fn(), users: vi.fn(), email: vi.fn() }));
const serviceOf = vi.hoisted(() => ({ get: vi.fn() }));
// What the warehouse says of the shipments (Test Council S5-05, S5-06): nothing, unless a test says so.
const hub = vi.hoisted(() => ({ facts: vi.fn() }));
vi.mock("../../services/coLoadingWarehouseFacts", () => ({ warehouseFactsOf: hub.facts }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const agentRecord = vi.hoisted(() => ({ weDid: vi.fn() }));
// What was not written is kept on the sailing (Council Outlay 19, T2), and a link fills in what is empty (coLoadingCopy.service.test).
const todo = vi.hoisted(() => ({ keep: vi.fn() }));
const copies = vi.hoisted(() => ({ fillEmpty: vi.fn() }));
vi.mock("../../services/coLoadingTodo.service", () => ({ coLoadingTodoService: todo }));
vi.mock("../../services/coLoadingCopy.service", () => ({ coLoadingCopyService: copies }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: agentRecord }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: chat.post } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { getByIdForCompany: stored.shipment, findByMasterJobId: stored.houses } }));
vi.mock("../../services/masterJobBoxFollow", () => ({ countedHouses: vi.fn(async () => []) }));
vi.mock("../../repositories/masterJobFiling.repository", () => ({ masterJobFilingRepository: { list: async () => [] } }));
vi.mock("../../repositories/masterJobPlannedContainer.repository", () => ({ masterJobPlannedContainerRepository: { list: async () => [] } }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: stored.masterJob } }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: { listByMasterJobId: stored.masterJobContainers } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: { listByShipmentId: stored.containers } }));
vi.mock("../../repositories/cargoItem.repository", () => ({ cargoItemRepository: { listByShipmentId: async () => [] } }));
vi.mock("../../repositories/cargoDimension.repository", () => ({ cargoDimensionRepository: { listByShipmentId: async () => [] } }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: chat.users, userEmailOf: chat.email }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "svc", companyID, role: "user" }) }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: serviceOf }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: masterJobs }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { actualDepartureRefusal, atdToCheckWords, departurePlan, departureTakenBack, notSailedWords, rolledNotice, rollWrite, type DepartureHouse, type DepartureLink, type RolledShipment } from "../../lib/coLoadingRoll";
import { CONTAINERS_CHANGED } from "../../lib/cargoLinesGuard";
import { coLoadingDepartureService as departure } from "../../services/coLoadingDeparture.service";
import { coLoadingRollService as service } from "../../services/coLoadingRoll.service";

// A roll (Owl Council 2, L4, T3, S1, S2): the move is the sailing service's; what is asked with it
// - off the old Master Job, the new sailing's dates - is best effort and said, and the shipment's
// Person in Charge and Sales Person are told in its chat. Test Council S1: the roll and "Departed"
// follow each house's own rule (S1-04), the roll writes what the new box really is and takes the old
// box off (S1-03), and "Departed" writes no ATD to cargo that did not sail (S1-01) nor over one
// already recorded (S1-02).

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "55555555-5555-4555-8555-555555555555";
const [FROM, TO] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const [A, B] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"];
const MCZ = "33333333-3333-4333-8333-333333333333";
// The signed-in user is the Person in Charge of A; B names nobody, so it is open to anyone.
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const MANAGER = { userID: "u-boss", companyID: COMPANY, role: "manager" };
const sailing = (id: string, vessel: string, more = {}) => ({ id, serviceId: SERVICE, vessel, voyage: "", stage: "open", departureDate: null as string | null, cutoffDate: null as string | null, masterJobId: null as string | null, ...more });
const fact = (id: string, jobNumber: string, more = {}) => ({ id, jobNumber, status: "Booked [IMP]", masterJobId: null as string | null, actualDeparture: null as string | null, personInCharge: "", holidayCover: "", ...more });
const both = { copyFacts: true, leaveMasterJob: true };
// A shipment as the roll reads it after the move: off the old Master Job, with what that box gave it.
const record = (id: string, more = {}) => ({
  id,
  status: "Booked [IMP]",
  vessel: "MSC ANNA",
  voyage: "445W",
  shippingLine: "MSC",
  estimatedDeparture: "2026-12-01",
  estimatedArrival: "2026-12-19",
  etaWarehouse: null,
  closingDate: "2026-11-28",
  vgmClosing: null,
  siClosing: null,
  amsDeadline: null,
  isfDeadline: null,
  actualDeparture: null as string | null,
  actualArrival: null as string | null,
  masterBolNumber: "MEDU1234567",
  bookingNumber: "BK-1",
  masterJobId: null as string | null,
  ...more,
});
const line = (id: string, containerNumber: string) => ({ id, containerNumber, sealNumber: "S1", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "" });

beforeEach(() => {
  // A refusal one test sets must not stay for the next.
  vi.resetAllMocks();
  hub.facts.mockResolvedValue(new Map());
  copies.fillEmpty.mockResolvedValue({ filled: 0, differs: [] });
  // None was left behind of its Master Job, unless a test says so.
  repo.leftBehindAmong.mockResolvedValue([]);
  masterJobs.giveBoxFacts.mockResolvedValue(null);
  repo.get.mockImplementation(async (id: string) =>
    id === FROM ? sailing(FROM, "WEEK 51", { masterJobId: MCZ, departureDate: "2026-12-01", cutoffDate: "2026-11-28" }) : id === TO ? sailing(TO, "WEEK 52", { departureDate: "2026-12-08", cutoffDate: "2026-12-05" }) : null,
  );
  repo.shipmentFacts.mockResolvedValue([fact(A, "CZLCL00000001", { masterJobId: MCZ, personInCharge: "me@x.cz" }), fact(B, "CZLCL00000002"), fact("other", "CZLCL00000009", { masterJobId: MCZ })]);
  repo.peopleOf.mockImplementation(async (id: string) => ({ jobNumber: id === A ? "CZLCL00000001" : "CZLCL00000002", personInCharge: "pic@x.cz", holidayCover: "", salesPerson: "sales@x.cz" }));
  sailings.moveShipments.mockResolvedValue({ moved: 2 });
  stored.shipment.mockImplementation(async (id: string) => (id === A ? record(A) : record(B, { vessel: "", voyage: "", estimatedDeparture: null, estimatedArrival: null, closingDate: null, masterBolNumber: "", bookingNumber: "" })));
  stored.containers.mockImplementation(async (id: string) => (id === A ? [line("c1", "MSKU1234567"), line("c2", "OWNU7654320")] : []));
  stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", masterBolNumber: "MEDU1234567", bookingNumber: "BK-1", estimatedArrival: "2026-12-19", estimatedDeparture: "2026-12-01", closingDate: "2026-11-28", actualDeparture: null, etaWarehouse: null });
  stored.masterJobContainers.mockResolvedValue([{ containerNumber: "MSKU1234567", sealNumber: "S1", type: "40' HC", shipmentIds: [A] }]);
  // No house of a Master Job is on another sailing, unless a test says so.
  repo.sailingsOf.mockResolvedValue([]);
  // 18 days at sea: WEEK 52 leaving 08.12 is at the port on 26.12.
  serviceOf.get.mockResolvedValue({ transitDays: 18, hubDays: 3 });
  chat.email.mockResolvedValue("me@x.cz");
  chat.users.mockResolvedValue([
    { id: "u-pic", email: "pic@x.cz", displayName: "Petra" },
    { id: "u-sales", email: "sales@x.cz", displayName: "Standa" },
    { id: "u-user", email: "me@x.cz", displayName: "Jana" },
  ]);
});

/** Why cargo was left behind: always asked. */
const WHY = { reason: "no_space" };
const NO_SPACE = { shortReason: "no_space", shortNote: "", loadedColli: null, words: "No space" };

describe("a roll with everything asked", () => {
  it("tells the shipments' people when a handling agent moves them, whose account may not read our users: read as the company's own", async () => {
    const outcome = await service.move(FROM, [B], TO, "Box full", { copyFacts: false, leaveMasterJob: false }, { ...USER, userID: "u-agent", role: "agent" });
    expect(chat.users).toHaveBeenCalledWith({ userID: "svc", companyID: COMPANY, role: "user" });
    expect(chat.post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ shipmentId: B, authorId: "u-agent", mentionedUserIds: ["u-pic", "u-sales"] }));
    expect(outcome.notes).toEqual([]);
  });

  it("moves by the sailing's own rules first, then takes the shipment off the old Master Job and tells its people what really changed (S1-03)", async () => {
    const outcome = await service.move(FROM, [A, B], TO, " Box full ", both, USER);
    expect(sailings.moveShipments).toHaveBeenCalledWith(FROM, [A, B], TO, " Box full ", USER, undefined);
    // Only the one that sat on the old sailing's Master Job leaves it, as the one who rolled it (its split is asked about there).
    expect(masterJobs.unlinkShipment.mock.calls).toEqual([[MCZ, COMPANY, A, "u-user"]]);
    expect(outcome).toEqual({ moved: 2, copied: 2, leftMasterJob: 1, notes: [] });
    const [, , written] = shipments.update.mock.calls[0] as unknown as [string, string, Record<string, unknown>];
    // The old box taken off where it is still its own; the new sailing's facts written - a week names no vessel.
    expect(written).toMatchObject({ masterBolNumber: "", bookingNumber: "", vessel: "", voyage: "", estimatedDeparture: "2026-12-08", closingDate: null, estimatedArrival: "2026-12-26" });
    expect(written.containers).toEqual([line("c2", "OWNU7654320")]);
    // Through its own rules, as the one who rolled it; the box's container gives its cargo lines to the shipment (Review R1-M3).
    expect(shipments.update.mock.calls[0]!.slice(3)).toEqual(["u-user", "user", undefined, undefined, { keepCargoOfRemovedContainers: true, expectedContainers: [line("c1", "MSKU1234567"), line("c2", "OWNU7654320")] }]);
    const [, first] = chat.post.mock.calls[0] as unknown as [string, { shipmentId: string; message: string; mentionedUserIds: string[]; authorId: string }];
    expect(first).toMatchObject({ shipmentId: A, authorId: "u-user", mentionedUserIds: ["u-pic", "u-sales"] });
    expect(first.message).toBe(
      "CZLCL00000001 was moved from Co-Loading sailing WEEK 51 to WEEK 52: Box full\n" +
        "Written from WEEK 52: no vessel yet (WEEK 52 names none), ETD 08.12.2026 and ETA 26.12.2026.\n" +
        "Taken off it as the old box's: container MSKU1234567, Master B/L, booking number and Closing Date.\n" +
        "The customer is still to be told.\n@Petra @Standa",
    );
  });

  it("names a date the new sailing does not give and the shipment keeps, and counts as copied only what was written", async () => {
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { departureDate: "2026-12-01" }) : id === TO ? sailing(TO, "MSC BETA", { voyage: "12E" }) : null));
    serviceOf.get.mockResolvedValue({ transitDays: null, hubDays: null });
    stored.shipment.mockResolvedValue(record(B, { vessel: "MSC BETA", voyage: "12E", estimatedArrival: "2026-12-20", estimatedDeparture: "2026-12-01", closingDate: null, masterBolNumber: "", bookingNumber: "" }));
    const outcome = await service.move(FROM, [B], TO, "Late", both, USER, true);
    // Its ETD was the old sailing's and is cleared; its ETA of its own stays and is named: nothing of the new sailing was written.
    expect(shipments.update.mock.calls[0]![2]).toEqual({ estimatedDeparture: null });
    expect(outcome.copied).toBe(0);
    const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    expect(posted.message).toContain("Taken off it as the old box's: ETD.");
    expect(posted.message).toContain("Check before the customer is told: its ETA 20.12.2026 was kept: the new sailing has no departure date yet.");
    // A service that does have them is not said to have none; with a departure date, a service without them is named.
    serviceOf.get.mockResolvedValue({ transitDays: 18, hubDays: 3 });
    await service.move(FROM, [B], TO, "Late", both, USER, true);
    expect((chat.post.mock.calls[1] as unknown as [string, { message: string }])[1].message).toContain("the new sailing has no departure date yet");
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { departureDate: "2026-12-01" }) : id === TO ? sailing(TO, "MSC BETA", { voyage: "12E", departureDate: "2026-12-08" }) : null));
    serviceOf.get.mockResolvedValue({ transitDays: null, hubDays: null });
    await service.move(FROM, [B], TO, "Late", both, USER, true);
    expect((chat.post.mock.calls[2] as unknown as [string, { message: string }])[1].message).toContain("its ETA 20.12.2026 was kept: the new sailing's service has no transit days");
  });

  it("says the service's transit days could not be read, never that it has none, when that read fails - and logs it", async () => {
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { departureDate: "2026-12-01" }) : id === TO ? sailing(TO, "MSC BETA", { voyage: "12E", departureDate: "2026-12-08" }) : null));
    serviceOf.get.mockRejectedValue(new Error("connection reset"));
    stored.shipment.mockResolvedValue(record(B, { vessel: "MSC BETA", voyage: "12E", estimatedArrival: "2026-12-20", estimatedDeparture: "2026-12-01", closingDate: null, masterBolNumber: "", bookingNumber: "" }));
    const outcome = await service.move(FROM, [B], TO, "Late", both, USER, true);
    // The one who rolled is told too, not only the shipment's chat (COL-2744).
    expect(outcome.notes).toContain("No ETA of MSC BETA 12E was written to CZLCL00000002: its service's transit days could not be read. Set it yourself.");
    const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    expect(posted.message).toContain("its ETA 20.12.2026 was kept: the new sailing's service's transit days could not be read");
    expect(posted.message).not.toContain("has no transit days");
    expect(log.warn).toHaveBeenCalledWith(expect.any(Error), "Co-Loading roll: the service's transit days could not be read", expect.objectContaining({ serviceId: SERVICE }));
  });

  it("names a kept ETA Warehouse/HUB to the one who moves and in the shipment's chat", async () => {
    stored.shipment.mockImplementation(async (id: string) => record(id, { etaWarehouse: "2027-01-01" }));
    const outcome = await service.move(FROM, [A, B], TO, "Box full", both, USER);
    expect(outcome.notes).toContain("The old ETA Warehouse/HUB was kept on CZLCL00000001 (01.01.2027) and CZLCL00000002 (01.01.2027): a move writes none. Check it yourself.");
    expect((chat.post.mock.calls[0] as unknown as [string, { message: string }])[1].message).toContain("its ETA Warehouse/HUB 01.01.2027 was kept: a move writes none");
  });

  it("moves one shipment through the single move, with its own wording of a refusal", async () => {
    await service.move(FROM, [A], TO, "Late cargo", both, USER, true);
    expect(sailings.moveShipment).toHaveBeenCalledWith(FROM, A, TO, "Late cargo", USER);
    expect(sailings.moveShipments).not.toHaveBeenCalled();
  });

  it("refuses what nobody may do before it asks about the shipments' people or the warehouse", async () => {
    sailings.moveAsked.mockRejectedValue(APIError.invalidArgument("Say why the shipments are moved."));
    // A is another's: its rule is not what is said.
    await expect(service.move(FROM, [A, B], TO, "", both, { ...USER, userID: "u-other" })).rejects.toMatchObject({ code: "invalid_argument", message: "Say why the shipments are moved." });
    expect(sailings.moveAsked).toHaveBeenCalledWith(FROM, TO, "", COMPANY, true);
    expect(chat.email).not.toHaveBeenCalled();
    expect(hub.facts).not.toHaveBeenCalled();
    expect(sailings.moveShipments).not.toHaveBeenCalled();
  });

  it("knows a shipment sent with its id in capitals: off the Master Job, the new dates, its chat - as in small letters", async () => {
    const outcome = await service.move(FROM, [A.toUpperCase(), B.toUpperCase()], TO, "Box full", both, USER);
    expect(sailings.moveShipments).toHaveBeenCalledWith(FROM, [A, B], TO, "Box full", USER, undefined);
    expect(outcome).toEqual({ moved: 2, copied: 2, leftMasterJob: 1, notes: [] });
    expect(chat.post).toHaveBeenCalledTimes(2);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect(await service.mark(FROM, [A.toUpperCase()], "short_shipped", true, USER, undefined, WHY)).toMatchObject({ marked: 1, leftMasterJob: 1 });
    sailings.unlinkShipment.mockResolvedValue(undefined);
    expect(await service.remove(FROM, [A.toUpperCase()], "Not ready", true, USER, true)).toMatchObject({ removed: 1, leftMasterJob: 1 });
  });

  it("does nothing more when the move itself is refused", async () => {
    sailings.moveShipments.mockRejectedValue(APIError.invalidArgument("Say why the shipment is moved."));
    await expect(service.move(FROM, [A, B], TO, "", both, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
    expect(chat.post).not.toHaveBeenCalled();
  });
});

describe("a roll by someone who may not change a house (S1-04, S1-Q1 (a))", () => {
  it("is refused as a whole before anything moves, naming the house, when it would take it off its Master Job", async () => {
    chat.email.mockResolvedValue("jana@x.cz");
    await expect(service.move(FROM, [A, B], TO, "Box full", both, USER)).rejects.toMatchObject({
      code: "permission_denied",
      message: 'Only the user in Handled By or Holiday Cover, or a manager, can take CZLCL00000001 off the Master Job of WEEK 51. Nothing was moved: ask its Person in Charge or a manager, or untick "Take them off this sailing\'s Master Job" to move it without it.',
    });
    expect(sailings.moveShipments).not.toHaveBeenCalled();
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });

  it("moves a house it would only give the new sailing's facts, and names the copy its own rule refuses (Review R1-m9)", async () => {
    // A's Person in Charge is someone else; with the Master Job leave unticked, only the copy would change it.
    chat.email.mockResolvedValue("jana@x.cz");
    repo.shipmentFacts.mockResolvedValue([fact(A, "CZLCL00000001", { personInCharge: "me@x.cz" }), fact(B, "CZLCL00000002")]);
    stored.shipment.mockImplementation(async (id: string) => record(id, { masterBolNumber: "", bookingNumber: "" }));
    shipments.update.mockImplementation(async (id: string) => {
      if (id === A) throw APIError.permissionDenied("Only the user in this shipment's Handled By or Holiday Cover, or a manager, can change its details");
    });
    const outcome = await service.move(FROM, [A, B], TO, "Box full", { copyFacts: true, leaveMasterJob: false }, USER);
    expect(sailings.moveShipments).toHaveBeenCalledWith(FROM, [A, B], TO, "Box full", USER, undefined);
    expect(outcome.moved).toBe(2);
    expect(outcome.copied).toBe(1);
    expect(outcome.notes).toEqual(["CZLCL00000001: the new sailing's vessel and dates were not written - Only the user in this shipment's Handled By or Holiday Cover, or a manager, can change its details"]);
  });

  it("lets a manager roll it, and anyone move it alone with both unticked", async () => {
    chat.email.mockResolvedValue("jana@x.cz");
    await service.move(FROM, [A, B], TO, "Box full", both, MANAGER);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, A, "u-boss");
    vi.clearAllMocks();
    chat.email.mockResolvedValue("jana@x.cz");
    chat.users.mockResolvedValue([]);
    await service.move(FROM, [A, B], TO, "Box full", { copyFacts: false, leaveMasterJob: false }, USER);
    expect(sailings.moveShipments).toHaveBeenCalled();
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });
});

describe("a roll with less asked, or less done", () => {
  it("leaves the Master Job and the dates alone when not asked, says so, and warns the people in the chat", async () => {
    const outcome = await service.move(FROM, [A, B], TO, "Box full", { copyFacts: false, leaveMasterJob: false }, USER);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ moved: 2, copied: 0, leftMasterJob: 0, notes: ["1 shipment is still on the Master Job of WEEK 51: its Master B/L and dates keep being written to it."] });
    const [, first] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    // Said as what was not done: a take-off may take the old box's vessel off (Review R1-m7), so "not changed" would not hold.
    expect(first.message).toContain("Check before the customer is told: the vessel and dates of WEEK 52 were not written to it, and it is still on the Master Job of WEEK 51.");
  });

  it("keeps the move when a follow-up fails, and names what was not done", async () => {
    masterJobs.unlinkShipment.mockRejectedValue(APIError.failedPrecondition("The Master Job is locked."));
    // Not taken off, it is still on the Master Job when it is read again.
    stored.shipment.mockImplementation(async (id: string) => (id === A ? record(A, { masterJobId: MCZ }) : record(B, { masterBolNumber: "", bookingNumber: "" })));
    shipments.update.mockRejectedValue(APIError.permissionDenied("The tax date can't change."));
    const outcome = await service.move(FROM, [A, B], TO, "Box full", both, USER);
    expect(outcome.moved).toBe(2);
    expect(outcome.copied).toBe(0);
    expect(outcome.notes).toEqual([
      "CZLCL00000001 could not be taken off the Master Job of WEEK 51: The Master Job is locked.",
      // Still on the Master Job: its dates come from there.
      "CZLCL00000001: its vessel and dates were left as they are - In a master job: its vessel and dates come from there.",
      "CZLCL00000002: the new sailing's vessel and dates were not written - The tax date can't change.",
    ]);
  });

  it("names only the shipments whose people could not be told (S1-12)", async () => {
    chat.post.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("chat down"));
    expect((await service.move(FROM, [A, B], TO, "Box full", both, USER)).notes).toContain("The people of CZLCL00000002 could not be told in its chat: tell them yourself.");
    chat.post.mockRejectedValue(new Error("chat down"));
    expect((await service.move(FROM, [A, B], TO, "Box full", both, USER)).notes).toContain("The shipments' people could not be told in their chats: tell them yourself.");
  });

  it("names the shipments and the reason when the company's users could not be read (COL-2745)", async () => {
    chat.users.mockRejectedValue(new Error("auth down"));
    expect((await service.move(FROM, [B], TO, "Box full", both, USER)).notes).toContain("The people of CZLCL00000002 could not be told in its chat - the company's users could not be read: tell them yourself.");
    expect(chat.post).not.toHaveBeenCalled();
  });

  it("says when a shipment's dates are left as they are because it has departed", async () => {
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-25", masterBolNumber: "", bookingNumber: "" }));
    const outcome = await service.move(FROM, [B], TO, "Box full", both, USER, true);
    expect(outcome.notes).toContain("CZLCL00000002: its vessel and dates were left as they are - Has departed already.");
    expect(shipments.update).not.toHaveBeenCalled();
  });
});

describe("the line that tells a moved shipment's people", () => {
  const users = [
    { id: "u-pic", email: "pic@x.cz", displayName: "Petra" },
    { id: "u-sales", email: "sales@x.cz", displayName: "" },
  ];
  const shipment = { jobNumber: "CZLCL00000001", personInCharge: "pic@x.cz — Petra", salesPerson: "sales@x.cz" };
  const none = { written: [], cleared: [], stale: [] };

  it("tags the Person in Charge and the Sales Person, never the one who moved it, and each once", () => {
    expect(rolledNotice(shipment, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, none, users, "u-pic").tagged.map((u) => u.id)).toEqual(["u-sales"]);
    const same = rolledNotice({ ...shipment, salesPerson: "pic@x.cz" }, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, none, users, "u-other");
    expect(same.tagged.map((u) => u.id)).toEqual(["u-pic"]);
    expect(same.message.endsWith("@Petra")).toBe(true);
  });

  it("tags nobody it does not know, and says what still shows the old sailing", () => {
    const notice = rolledNotice({ jobNumber: "", personInCharge: "", salesPerson: "gone@x.cz" }, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, { ...none, stale: ["it is still on the Master Job of WEEK 51"] }, users, "u-other");
    expect(notice.tagged).toEqual([]);
    expect(notice.message).toBe("This shipment was moved from Co-Loading sailing WEEK 51 to WEEK 52: Box full\nCheck before the customer is told: it is still on the Master Job of WEEK 51.");
  });
});

describe("what a roll writes onto one shipment (S1-03)", () => {
  const shipment = (more: Partial<RolledShipment> = {}): RolledShipment => ({ ...record(A), containers: [], ...more }) as RolledShipment;
  const oldBox = { sailing: { vessel: "WEEK 51", voyage: "", departureDate: "2026-12-01", cutoffDate: "2026-11-28", etaPort: "2026-12-19" }, masterJob: null };

  it("writes a named vessel with its voyage, and only what changes", () => {
    const write = rollWrite(shipment({ vessel: "MSC BETA", voyage: "12E" }), oldBox, { vessel: "MSC BETA", voyage: "12E", departureDate: "2026-12-08", cutoffDate: null, etaPort: null }, "Cancelled Shipment");
    expect(write.data).toEqual({ estimatedDeparture: "2026-12-08", closingDate: null, estimatedArrival: null });
    expect(write.written).toEqual(["ETD 08.12.2026"]);
    // The old sailing's cut-off and arrival are taken off: the new sailing has none of its own yet.
    expect(write.cleared).toEqual(["Closing Date", "ETA"]);
  });

  it("leaves a shipment in another Master Job, a cancelled one and one that has departed as they are", () => {
    const next = { vessel: "WEEK 52", voyage: "", departureDate: "2026-12-08", cutoffDate: null, etaPort: null };
    expect(rollWrite(shipment({ masterJobId: "x" }), oldBox, next, "Cancelled Shipment")).toMatchObject({ data: {}, skipped: "In a master job: its vessel and dates come from there." });
    expect(rollWrite(shipment({ status: "Cancelled Shipment" }), oldBox, next, "Cancelled Shipment")).toMatchObject({ data: {}, skipped: "Cancelled." });
    expect(rollWrite(shipment({ actualDeparture: "2026-11-30" }), oldBox, next, "Cancelled Shipment").skipped).toBe("Has departed already.");
  });

  it("takes off the old Master Job only what is still its own value", () => {
    const write = rollWrite(shipment({ masterBolNumber: "OWN-BL", bookingNumber: "BK-1" }), { ...oldBox, masterJob: { masterBolNumber: "MEDU1234567", bookingNumber: "BK-1", containers: [] } }, null, "Cancelled Shipment");
    expect(write.data).toEqual({ bookingNumber: "" });
    expect(write.cleared).toEqual(["booking number"]);
  });

  it("takes off only the containers the old Master Job gave it, never the shipment's own", () => {
    const containers = [line("c1", "MSKU1234567"), line("c2", "OWNU7654320")];
    const mj = (shipmentIds: string[], more = {}) => ({ ...oldBox, masterJob: { containers: [{ ...line("m1", "MSKU1234567"), shipmentIds }], ...more } }) as never;
    const given = rollWrite(shipment({ containers }), mj([A]), null, "Cancelled Shipment");
    expect(given.data.containers).toEqual([line("c2", "OWNU7654320")]);
    expect(given.cleared).toEqual(["container MSKU1234567"]);
    // The same number, but not given to it by the Master Job; and a Full Load on either side.
    for (const write of [
      rollWrite(shipment({ containers }), mj([B]), null, "Cancelled Shipment"),
      rollWrite(shipment({ containers, loadType: "Full Load" }), mj([A]), null, "Cancelled Shipment"),
      rollWrite(shipment({ containers }), mj([A], { loadType: "Full Load" }), null, "Cancelled Shipment"),
    ]) {
      expect(write.data).not.toHaveProperty("containers");
      expect(write.cleared).toEqual([]);
    }
  });

  it("says the ETA Warehouse/HUB it keeps, and writes none", () => {
    const next = { vessel: "WEEK 52", voyage: "", departureDate: "2026-12-08", cutoffDate: null, etaPort: null };
    const write = rollWrite(shipment({ etaWarehouse: "2027-01-01" } as never), oldBox, next, "Cancelled Shipment");
    expect(write.data).not.toHaveProperty("etaWarehouse");
    expect(write.keptEtaWarehouse).toBe("2027-01-01");
    expect(write.stale).toContain("its ETA Warehouse/HUB 01.01.2027 was kept: a move writes none");
    expect(rollWrite(shipment(), oldBox, next, "Cancelled Shipment").keptEtaWarehouse).toBeNull();
  });
});

describe("Remove from sailing and the Short-shipped mark, off the Master Job (S1-01, S2-06)", () => {
  // What the box gave A, named in the answer (Review R1-m7): its ETD is the Master Job's too, so it goes with the rest.
  const takenBack = "CZLCL00000001: taken off it as the box's - container MSKU1234567, ETD, Master B/L, booking number, ETA and Closing Date.";

  it("takes the removed house off the sailing's Master Job and off what the box gave it, when asked", async () => {
    sailings.unlinkShipment.mockResolvedValue(undefined);
    const answer = await service.remove(FROM, [A], "Cargo not ready", true, USER, true);
    expect(sailings.unlinkShipment).toHaveBeenCalledWith(FROM, A, USER, "Cargo not ready");
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, A, "u-user");
    expect(shipments.update.mock.calls[0]![2]).toMatchObject({ masterBolNumber: "", bookingNumber: "", estimatedArrival: null, closingDate: null, estimatedDeparture: null });
    expect(answer).toEqual({ removed: 1, leftMasterJob: 1, notes: [takenBack] });
  });

  it("leaves the Master Job alone when unticked, and refuses before removing a house the person may not change", async () => {
    sailings.unlinkShipments.mockResolvedValue({ removed: 2 });
    expect(await service.remove(FROM, [A, B], "Shipper cancelled", false, USER)).toEqual({ removed: 2, leftMasterJob: 0, notes: [] });
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    chat.email.mockResolvedValue("jana@x.cz");
    await expect(service.remove(FROM, [A], "Short-shipped", true, USER, true)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("can take CZLCL00000001 off the Master Job of WEEK 51. Nothing was removed") });
    expect(sailings.unlinkShipment).not.toHaveBeenCalled();
  });

  it("names the tick as the dialog has it: by how many shipments are asked for, not by how many are refused", async () => {
    chat.email.mockResolvedValue("jana@x.cz");
    const tick = (word: string) => ({ message: expect.stringContaining(`untick "Take ${word} off this sailing's Master Job"`) });
    await expect(service.remove(FROM, [A], "Short-shipped", true, USER, true)).rejects.toMatchObject(tick("it"));
    await expect(service.remove(FROM, [A, B], "Short-shipped", true, USER)).rejects.toMatchObject(tick("them"));
    await expect(service.mark(FROM, [A], "short_shipped", true, USER, undefined, WHY)).rejects.toMatchObject(tick("it"));
    await expect(service.mark(FROM, [A, B], "short_shipped", true, USER, undefined, WHY)).rejects.toMatchObject(tick("them"));
    await expect(service.move(FROM, [A], TO, "Late", both, USER, true)).rejects.toMatchObject(tick("it"));
  });

  it("takes a house marked Short-shipped off the Master Job, and never one marked Loaded", async () => {
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect(await service.mark(FROM, [A], "short_shipped", true, USER, undefined, WHY)).toEqual({ marked: 1, leftMasterJob: 1, notes: [takenBack] });
    expect(sailings.setLoadStates).toHaveBeenCalledWith(FROM, [A], "short_shipped", USER, undefined, NO_SPACE, undefined);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, A, "u-user");
    vi.clearAllMocks();
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [A], "loaded", true, USER);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });
});

describe("a Short-shipped mark taken back while the shipment stays on the Master Job (F-1)", () => {
  const [a, b] = [{ id: A, jobNumber: "CZLCL00000001", masterJobId: MCZ }, { id: B, jobNumber: "CZLCL00000002", masterJobId: MCZ }];

  it("gives it the Master Job's vessel, voyage, ATD and ATA at once, once the mark is saved", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([a]).mockResolvedValue([]);
    sailings.setLoadStates.mockImplementation(async () => {
      expect(masterJobs.giveBoxFacts).not.toHaveBeenCalled();
      return { marked: 2 };
    });
    expect(await service.mark(FROM, [A, B], "booked", false, USER)).toEqual({ marked: 2, leftMasterJob: 0, notes: [] });
    // Only the one that was left behind; a mark on another writes nothing on it.
    expect(masterJobs.giveBoxFacts.mock.calls).toEqual([[A, COMPANY, { userID: "u-user", role: "user" }]]);
  });

  it("does so for one linked again to the sailing it was left behind of", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([a]).mockResolvedValue([]);
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    await service.link(FROM, [A], USER);
    expect(masterJobs.giveBoxFacts).toHaveBeenCalledTimes(1);
  });

  it("keeps the mark and says so when the values can't be written, and leaves one still left behind alone", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([a, b]).mockResolvedValue([b]);
    sailings.setLoadStates.mockResolvedValue({ marked: 2 });
    masterJobs.giveBoxFacts.mockResolvedValue("it is already invoiced, and its ATA / ATD can't change: credit the invoice first");
    expect(await service.mark(FROM, [A, B], "booked", false, USER)).toMatchObject({
      marked: 2,
      notes: ["CZLCL00000001: the vessel, voyage and dates of the Master Job were not written - it is already invoiced, and its ATA / ATD can't change: credit the invoice first."],
    });
    expect(masterJobs.giveBoxFacts).toHaveBeenCalledTimes(1);
  });

  it("does so for one moved back to the sailing whose Master Job it stayed on, and does not say its vessel and dates are old", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([a]).mockResolvedValue([]);
    sailings.moveShipments.mockImplementation(async () => {
      expect(masterJobs.giveBoxFacts).not.toHaveBeenCalled();
      return { moved: 2 };
    });
    await service.move(FROM, [A, B], TO, "Back in the box", { copyFacts: false, leaveMasterJob: false }, USER);
    expect(repo.leftBehindAmong.mock.calls[0]).toEqual([[A, B], COMPANY]);
    expect(masterJobs.giveBoxFacts.mock.calls).toEqual([[A, COMPANY, { userID: "u-user", role: "user" }]]);
    const said = chat.post.mock.calls.map((c) => (c as unknown as [string, { shipmentId: string; message: string }])[1]);
    expect(said.find((m) => m.shipmentId === A)!.message).not.toContain("were not written to it");
    expect(said.find((m) => m.shipmentId === B)!.message).toContain("the vessel and dates of WEEK 52 were not written to it");
  });

  it("does not ask about one the move takes off that Master Job, nor write to one that is still left behind", async () => {
    repo.leftBehindAmong.mockResolvedValue([b]);
    await service.move(FROM, [A, B], TO, "Late", both, USER);
    expect(repo.leftBehindAmong.mock.calls[0]).toEqual([[B], COMPANY]);
    expect(masterJobs.giveBoxFacts).not.toHaveBeenCalled();
  });

  it("asks the Master Job's people to process the split again: it carries the box's costs again", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([a, b]).mockResolvedValue([b]);
    sailings.setLoadStates.mockResolvedValue({ marked: 2 });
    await service.mark(FROM, [A, B], "loaded", false, USER);
    expect(masterJobs.splitFollowsBox.mock.calls).toEqual([[MCZ, COMPANY, [a], "back_in_box", "u-user", USER.role]]);
  });
});

describe("a shipment marked Short-shipped and kept on the Master Job carries none of the box's costs (owner's decision, 31 Dec 2026)", () => {
  const [a, b] = [{ id: A, jobNumber: "CZLCL00000001", masterJobId: MCZ }, { id: B, jobNumber: "CZLCL00000002", masterJobId: MCZ }];

  it("asks for the split once, only for one that was in the box before, and takes its containers' milestones off it (MJ32-6463)", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([b]).mockResolvedValue([a, b]);
    sailings.setLoadStates.mockResolvedValue({ marked: 2 });
    await service.mark(FROM, [A, B], "short_shipped", false, USER, undefined, WHY);
    expect(masterJobs.leaveItsBoxes.mock.calls).toEqual([[A, COMPANY, "u-user"]]);
    expect(masterJobs.splitFollowsBox.mock.calls).toEqual([[MCZ, COMPANY, [a], "left_behind", "u-user", USER.role]]);
    expect(masterJobs.giveBoxFacts).not.toHaveBeenCalled();
  });

  // Its account reads neither our costs nor our users: the Master Job is told whose act it was, and reads them as the company.
  it("asks the same when a handling agent marks it, with the check of the agent's box run in the mark's own transaction", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([]).mockResolvedValue([a]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    const within = async () => undefined;
    const byAgent = { ...USER, userID: "u-agent", role: "agent" };
    await service.mark(FROM, [A], "short_shipped", false, byAgent, within, WHY);
    expect(sailings.setLoadStates).toHaveBeenCalledWith(FROM, [A], "short_shipped", byAgent, within, NO_SPACE, undefined);
    expect(masterJobs.splitFollowsBox.mock.calls).toEqual([[MCZ, COMPANY, [a], "left_behind", "u-agent", "agent"]]);
  });

  it("does so for one linked as Short-shipped, and asks nothing for one taken off the Master Job", async () => {
    repo.leftBehindAmong.mockResolvedValueOnce([]).mockResolvedValue([a]);
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    await service.link(FROM, [A], USER, "Left in Prague", "short_shipped", undefined, WHY);
    expect(masterJobs.splitFollowsBox).toHaveBeenCalledTimes(1);
    repo.leftBehindAmong.mockReset().mockResolvedValue([]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [A], "short_shipped", true, USER, undefined, WHY);
    expect(masterJobs.splitFollowsBox).toHaveBeenCalledTimes(1);
  });

  it("keeps the mark when it cannot be read who was left behind", async () => {
    repo.leftBehindAmong.mockRejectedValue(new Error("down"));
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect(await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY)).toMatchObject({ marked: 1 });
    expect(masterJobs.splitFollowsBox).not.toHaveBeenCalled();
  });
});

describe("a shipment marked Short-shipped after its sailing left, and kept on the Master Job", () => {
  const onIt = (id: string, jobNumber: string, more = {}) => fact(id, jobNumber, { masterJobId: MCZ, ...more });
  const [a, b] = [onIt(A, "CZLCL00000001"), onIt(B, "CZLCL00000002")];
  const EDITOR = { userID: "u-user", role: "user" };
  beforeEach(() => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20", masterJobId: MCZ }));
    repo.shipmentFacts.mockResolvedValue([a, b]);
    repo.leftBehindAmong.mockImplementation(async (ids: string[]) => [a, b].filter((s) => ids.includes(s.id)).map((s) => ({ id: s.id, jobNumber: s.jobNumber })));
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    masterJobs.takeBoxFactsBack.mockResolvedValue({ why: null, was: { vessel: "WEEK 51", voyage: "445W", estimatedDeparture: "2026-11-19", estimatedArrival: "2026-12-24", actualDeparture: "2026-11-20" } });
  });

  it("gives back the vessel, voyage and dates of the box it did not sail in, and says so", async () => {
    sailings.setLoadStates.mockImplementation(async () => {
      expect(masterJobs.takeBoxFactsBack).not.toHaveBeenCalled();
      return { marked: 1 };
    });
    expect(await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY)).toEqual({
      marked: 1,
      leftMasterJob: 0,
      notes: ["CZLCL00000001: taken off it as the box's - Vessel WEEK 51, Voyage 445W, ETD 19.11.2026, ETA 24.12.2026 and ATD 20.11.2026. It stays on the Master Job."],
    });
    expect(masterJobs.takeBoxFactsBack.mock.calls).toEqual([[A, COMPANY, EDITOR]]);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });

  it("names the closings taken off too, and the vessel left on it (MJ32)", async () => {
    masterJobs.takeBoxFactsBack.mockResolvedValue({ why: null, was: { siClosing: "2026-11-15" }, ownVessel: "WEEK 50 444W" });
    expect((await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY)).notes).toEqual([
      "CZLCL00000001: taken off it as the box's - SI closing 15.11.2026. It stays on the Master Job.",
      "CZLCL00000001: its vessel WEEK 50 444W was left on it, as the Master Job has another one: check whether it is its own.",
    ]);
  });

  it("does so for one linked again as Short-shipped, and says nothing when it held nothing of the box's", async () => {
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    masterJobs.takeBoxFactsBack.mockResolvedValue({ why: null, was: {} });
    expect(await service.link(FROM, [A], USER, "Left in Prague", "short_shipped", undefined, WHY)).toEqual({ linked: 1, notes: [], filled: 0, differs: [] });
    expect(masterJobs.takeBoxFactsBack.mock.calls).toEqual([[A, COMPANY, EDITOR]]);
  });

  it("names one it could not be taken off, and keeps the mark", async () => {
    masterJobs.takeBoxFactsBack.mockResolvedValueOnce({ why: "it is already invoiced, and its ATA / ATD can't change: credit the invoice first", was: {} }).mockRejectedValueOnce(new Error("down"));
    const { marked, notes } = await service.mark(FROM, [A, B], "short_shipped", false, USER, undefined, WHY);
    expect(marked).toBe(1);
    expect(notes[0]).toBe("CZLCL00000001: the vessel, voyage and dates the box gave were not taken off - it is already invoiced, and its ATA / ATD can't change: credit the invoice first.");
    expect(notes[1]).toMatch(/^CZLCL00000002: the vessel, voyage and dates the box gave were not taken off - /);
    expect(notes).toHaveLength(2);
    repo.leftBehindAmong.mockRejectedValue(new Error("down"));
    expect((await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY)).notes).toEqual([expect.stringMatching(/^CZLCL00000001: .* - it could not be read whether they are left behind/)]);
  });

  it("asks nothing before the sailing leaves, nor of a shipment on another Master Job", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "closed", masterJobId: MCZ }));
    // What it has stays on it and follows the Master Job no more: that is said (check before the commit).
    expect((await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY)).notes).toEqual([
      "CZLCL00000001 stays on the Master Job with the vessel and dates it has now, and follows the Master Job's no more: correct them on the shipment yourself.",
    ]);
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20", masterJobId: MCZ }));
    repo.shipmentFacts.mockResolvedValue([onIt(A, "CZLCL00000001", { masterJobId: "44444444-4444-4444-8444-444444444444" })]);
    await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY);
    expect(masterJobs.takeBoxFactsBack).not.toHaveBeenCalled();
  });
});

describe("a shipment linked or marked Loaded after its sailing left (S1-07)", () => {
  beforeEach(() => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20" }));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002"), fact(A, "CZLCL00000001", { actualDeparture: "2026-11-21" })]);
    sailings.linkShipments.mockResolvedValue({ linked: 2 });
  });

  it("takes the day it left as its ATD when it carries none, through its own rules", async () => {
    expect(await service.link(FROM, [A, B], USER, "Forgot to link", "loaded")).toEqual({ linked: 2, notes: [], filled: 0, differs: [] });
    expect(sailings.linkShipments).toHaveBeenCalledWith(FROM, [A, B], USER, "Forgot to link", "loaded", undefined, undefined);
    expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-20" }, "u-user", "user"]]);
  });

  it("writes nothing when it is linked Short-shipped, and names a refusal", async () => {
    await service.link(FROM, [B], USER, "Left in Shanghai", "short_shipped", undefined, WHY);
    expect(shipments.update).not.toHaveBeenCalled();
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    shipments.update.mockRejectedValue(APIError.permissionDenied("Only its Person in Charge changes it."));
    expect((await service.mark(FROM, [B], "loaded", false, USER)).notes).toEqual(["CZLCL00000002: the actual departure 20.11.2026 was not written - Only its Person in Charge changes it."]);
  });
});

describe("a house the warehouse has in a box, or kept behind (Test Council S5-05, S5-06)", () => {
  const inBox = (id: string, stuffed: boolean) => [id, { shipmentId: id, ref: "WCZ2026112601", box: { number: "MSCU6119027", stuffed }, stillAtHub: true }] as const;

  it("refuses the roll of a house stuffed in a box at the hub before anything moves, naming the box", async () => {
    hub.facts.mockResolvedValue(new Map([inBox(A, true)]));
    await expect(service.move(FROM, [A, B], TO, "late clearance", both, MANAGER)).rejects.toThrow(/CZLCL00000001 is stuffed in container MSCU6119027 at the warehouse.*Nothing was moved/);
    expect(hub.facts).toHaveBeenCalledWith([A, B]);
    expect(sailings.moveShipments).not.toHaveBeenCalled();
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });

  it("moves a house only planned into a box, and tells the person to have it taken off the stuffing plan", async () => {
    hub.facts.mockResolvedValue(new Map([inBox(B, false)]));
    const outcome = await service.move(FROM, [A, B], TO, "box full", both, USER);
    expect(sailings.moveShipments).toHaveBeenCalled();
    expect(outcome.notes).toEqual(["CZLCL00000002 is still on the stuffing plan of container MSCU6119027 at the warehouse: tell the warehouse to take it off the plan, or the crew stuffs it from it."]);
  });

  it("refuses Remove from sailing for a stuffed house, and removes a planned one with the note", async () => {
    hub.facts.mockResolvedValue(new Map([inBox(A, true)]));
    await expect(service.remove(FROM, [A], "customer's request", true, MANAGER)).rejects.toThrow(/stuffed in container MSCU6119027.*Nothing was removed/);
    expect(sailings.unlinkShipments).not.toHaveBeenCalled();
    hub.facts.mockResolvedValue(new Map([inBox(B, false)]));
    sailings.unlinkShipments.mockResolvedValue({ removed: 1 });
    const answer = await service.remove(FROM, [B], "customer's request", false, USER);
    expect(answer.removed).toBe(1);
    expect(answer.notes).toEqual([expect.stringContaining("CZLCL00000002 is still on the stuffing plan of container MSCU6119027")]);
  });

  it("changes nothing where the warehouse knows none of them: the same answer, the shipments read once", async () => {
    sailings.unlinkShipments.mockResolvedValue({ removed: 1 });
    expect(await service.remove(FROM, [B], undefined, false, USER)).toEqual({ removed: 1, leftMasterJob: 0, notes: [] });
    // Once, before they leave: the sailing may be set to Departed meanwhile (COL-2803).
    expect(repo.shipmentFacts).toHaveBeenCalledTimes(1);
  });

  it('refuses "Departed - the rest was loaded" while an unmarked house is still in the warehouse, before the stage is touched', async () => {
    const link = (id: string, jobNumber: string, loadState: string) => ({ id, jobNumber, status: "Booked [IMP]", loadState, masterJobId: null, actualDeparture: null, personInCharge: "", holidayCover: "" });
    repo.linksForDeparture.mockResolvedValue([link(A, "CZLCL00000301", "in_hub"), link(B, "CZLCL00000302", "loaded")]);
    hub.facts.mockResolvedValue(new Map([[A, { shipmentId: A, ref: "WCZ2026112601", box: null, stillAtHub: true }]]));
    await expect(departure.setStage(FROM, "departed", { markLoaded: true, writeAtd: false }, MANAGER)).rejects.toThrow(/CZLCL00000301 \(WCZ2026112601\) is still in the warehouse: it was not loaded in the box\. Nothing was set: mark it Short-shipped/);
    // Only the shipments the step itself would mark Loaded are asked about.
    expect(hub.facts).toHaveBeenCalledWith([A]);
    expect(sailings.setStage).not.toHaveBeenCalled();
  });

  // Review 5, M2: the desk ticks every house and marks it Loaded, then sets Departed - the warehouse was never asked.
  it("refuses a Loaded mark given by hand for a house the warehouse still has, before anything is marked", async () => {
    hub.facts.mockResolvedValue(new Map([[A, { shipmentId: A, ref: "WCZ2026112601", box: null, stillAtHub: true }]]));
    await expect(service.mark(FROM, [A, B], "loaded", false, MANAGER)).rejects.toThrow(/CZLCL00000001 \(WCZ2026112601\) is still in the warehouse: it was not loaded in the box\. Nothing was marked: mark it Short-shipped or roll it to the next sailing - or, if it did leave in the box, have the warehouse stamp the box's gate-out - then mark it again\./);
    expect(hub.facts).toHaveBeenCalledWith([A, B]);
    expect(sailings.setLoadStates).not.toHaveBeenCalled();
    // Short-shipped is what the refusal asks for: cargo still at the hub, in no box, is not held.
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect(await service.mark(FROM, [A], "short_shipped", false, MANAGER, undefined, WHY)).toMatchObject({ marked: 1 });
  });

  it("refuses Short-shipped for a house stuffed in a box at the hub, as a roll and a removal; one only planned, and no answer from the warehouse, go through", async () => {
    hub.facts.mockResolvedValue(new Map([inBox(A, true)]));
    await expect(service.mark(FROM, [A, B], "short_shipped", false, MANAGER, undefined, WHY)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "CZLCL00000001 is stuffed in container MSCU6119027 at the warehouse: it would leave in that box all the same. Nothing was marked: ask the warehouse to take it out of the container first (a manager voids its close), then do it again.",
    });
    expect(hub.facts).toHaveBeenCalledWith([A, B]);
    expect(sailings.setLoadStates).not.toHaveBeenCalled();
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    hub.facts.mockResolvedValue(new Map([inBox(A, false)]));
    await service.mark(FROM, [A], "short_shipped", false, MANAGER, undefined, WHY);
    hub.facts.mockResolvedValue(new Map());
    await service.mark(FROM, [A], "short_shipped", false, MANAGER, undefined, WHY);
    expect(sailings.setLoadStates).toHaveBeenCalledTimes(2);
  });

  it("refuses Short-shipped where the page did not say what to do with the Master Job a shipment is on, and marks one that is on none", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { masterJobId: MCZ }));
    repo.shipmentFacts.mockResolvedValue([fact(A, "CZLCL00000001", { masterJobId: MCZ }), fact(B, "CZLCL00000002")]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await expect(service.mark(FROM, [A, B], "short_shipped", undefined, USER, undefined, WHY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZLCL00000001 is on the Master Job of WEEK 51. Nothing was marked: read the page again, then say whether to take it off the Master Job too.",
    });
    expect(sailings.setLoadStates).not.toHaveBeenCalled();
    // On none: nothing to ask. Answered No: marked, and left on it as the person said. Another mark is never asked about.
    await service.mark(FROM, [B], "short_shipped", undefined, USER, undefined, WHY);
    await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY);
    await service.mark(FROM, [A], "booked", undefined, USER);
    expect(sailings.setLoadStates).toHaveBeenCalledTimes(3);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });

  // Fix step 4 promised it: a Loaded link to a sailing that has left gives the house the box's departure all the same.
  it("refuses a Loaded link to a sailing that has left for a house the warehouse still has, before anything is linked", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20" }));
    repo.shipmentsToLink.mockResolvedValue([fact(A, "CZLCL00000001"), fact(B, "CZLCL00000002")]);
    hub.facts.mockResolvedValue(new Map([[B, { shipmentId: B, ref: "WCZ2026112602", box: null, stillAtHub: true }]]));
    await expect(service.link(FROM, [A, B], USER, "Forgot to link", "loaded")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZLCL00000002 (WCZ2026112602) is still in the warehouse: it was not loaded in the box. Nothing was linked: link it Short-shipped, or to the next sailing - or, if it did leave in the box, have the warehouse stamp the box's gate-out - then link it again.",
    });
    expect(hub.facts).toHaveBeenCalledWith([A, B]);
    expect(sailings.linkShipments).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
    // Linked Short-shipped, one still in the warehouse is where it is said to be.
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    await service.link(FROM, [B], USER, "Left in Prague", "short_shipped", undefined, WHY);
    // To a sailing still to leave (the link keeps no mark then), the warehouse is not asked.
    hub.facts.mockClear();
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "open" }));
    await service.link(FROM, [B], USER, undefined, "loaded");
    expect(hub.facts).not.toHaveBeenCalled();
    expect(sailings.linkShipments).toHaveBeenCalledTimes(2);
  });

  it("refuses a Short-shipped link to a sailing that has left for a house stuffed in a box at the hub, as it refuses the mark", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20" }));
    repo.shipmentsToLink.mockResolvedValue([fact(A, "CZLCL00000001"), fact(B, "CZLCL00000002")]);
    hub.facts.mockResolvedValue(new Map([[B, { shipmentId: B, ref: "WCZ2026112602", box: { number: "MSCU6119027", stuffed: true }, stillAtHub: true }]]));
    await expect(service.link(FROM, [A, B], USER, "Left in Prague", "short_shipped", undefined, WHY)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/CZLCL00000002.*MSCU6119027.*linked/s) });
    expect(sailings.linkShipments).not.toHaveBeenCalled();
  });

  it("refuses Departed when a Master Job's house on no sailing, said to have sailed in this box, is still in the warehouse", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    const G = "00000000-0000-4000-8000-000000000320";
    const link = (id: string, jobNumber: string, loadState: string) => ({ id, jobNumber, status: "Booked [IMP]", loadState, masterJobId: MCZ, actualDeparture: null, personInCharge: "", holidayCover: "" });
    repo.linksForDeparture.mockResolvedValue([link(A, "CZLCL00000001", "loaded")]);
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: null });
    stored.houses.mockResolvedValue([
      { id: A, jobNumber: "CZLCL00000001", status: "Booked [IMP]", actualDeparture: null, personInCharge: "", holidayCover: "", masterJobId: MCZ },
      { id: G, jobNumber: "CZLCL00000320", status: "Booked [IMP]", actualDeparture: null, personInCharge: "", holidayCover: "", masterJobId: MCZ },
    ]);
    hub.facts.mockResolvedValue(new Map([[G, { shipmentId: G, ref: "WCZ2026112620", box: null, stillAtHub: true }]]));
    await expect(departure.setStage(FROM, "departed", { markLoaded: false, actualDeparture: "2026-11-25", sailedInBoxIds: [G] }, MANAGER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZLCL00000320 (WCZ2026112620) is still in the warehouse: it was not loaded in the box. Nothing was set: take it off the Master Job instead of saying it sailed in this box - or, if it did leave in the box, have the warehouse stamp the box's gate-out - then set the sailing to Departed.",
    });
    expect(hub.facts).toHaveBeenCalledWith([G]);
    expect(sailings.setStage).not.toHaveBeenCalled();
    expect(masterJobs.update).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  // Asked before anything is read or marked; what is marked is told to the box's agent.
  it("asks our own people why too, and tells the agent of the box in its own words", async () => {
    await expect(service.mark(FROM, [A], "short_shipped", false, USER)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/reason/) });
    await expect(service.link(FROM, [A], USER, "Left in Prague", "short_shipped")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(sailings.setLoadStates).not.toHaveBeenCalled();
    expect(agentRecord.weDid).not.toHaveBeenCalled();
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [A], "short_shipped", false, USER, undefined, WHY);
    expect(agentRecord.weDid).toHaveBeenCalledWith(FROM, "marked", [A], expect.any(Function), USER);
    expect((agentRecord.weDid.mock.calls[0]![3] as (jobs: string) => object)("CZ1")).toEqual({ text: "CZ1 marked Short-shipped: No space" });
    // In hub is our own hub's word.
    await service.mark(FROM, [A], "in_hub", false, USER);
    expect(agentRecord.weDid).toHaveBeenCalledTimes(1);
  });

  it("leaves In hub to our warehouse for export cargo it has a record of, and marks the others (Council Outlay 19, W3)", async () => {
    serviceOf.get.mockResolvedValue({ direction: "export", transitDays: 18, hubDays: 3 });
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    hub.facts.mockResolvedValue(new Map([[A, { state: "expected" }]]));
    const answer = await service.mark(FROM, [A, B], "in_hub", false, USER);
    expect(sailings.setLoadStates.mock.calls.map((c) => c.slice(0, 3))).toEqual([[FROM, [B], "in_hub"]]);
    expect(answer.notes[0]).toMatch(/has a record in our warehouse: In hub is shown from there/);
    sailings.setLoadStates.mockClear();
    await expect(service.mark(FROM, [A], "in_hub", false, USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Nothing was marked") });
    expect(sailings.setLoadStates).not.toHaveBeenCalled();
    // An import box is packed abroad: our warehouse has no say in it.
    serviceOf.get.mockResolvedValue({ direction: "import", transitDays: 18, hubDays: 3 });
    await service.mark(FROM, [A], "in_hub", false, USER);
    expect(sailings.setLoadStates).toHaveBeenCalledTimes(1);
  });

  it("marks Loaded as before where the warehouse knows nothing of them", async () => {
    sailings.setLoadStates.mockResolvedValue({ marked: 2 });
    expect(await service.mark(FROM, [A, B], "loaded", false, USER)).toMatchObject({ marked: 2, leftMasterJob: 0 });
    expect(sailings.setLoadStates).toHaveBeenCalledWith(FROM, [A, B], "loaded", USER, undefined, undefined, undefined);
  });

  it("sets Departed once the house kept behind is marked Short-shipped, and when nothing is marked by the step", async () => {
    const link = (id: string, jobNumber: string, loadState: string) => ({ id, jobNumber, status: "Booked [IMP]", loadState, masterJobId: null, actualDeparture: null, personInCharge: "", holidayCover: "" });
    repo.linksForDeparture.mockResolvedValue([link(A, "CZLCL00000301", "short_shipped"), link(B, "CZLCL00000302", "in_hub")]);
    hub.facts.mockImplementation(async (ids: string[]) => new Map(ids.includes(A) ? [[A, { shipmentId: A, ref: "WCZ2026112601", box: null, stillAtHub: true }]] : []));
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    await departure.setStage(FROM, "departed", { markLoaded: true, writeAtd: false }, MANAGER);
    expect(sailings.setStage).toHaveBeenCalledTimes(1);
    // Without "the rest was loaded" the warehouse is not asked: the sailing's own rule holds the unmarked ones.
    hub.facts.mockClear();
    await departure.setStage(FROM, "departed", { markLoaded: false, writeAtd: false }, MANAGER);
    expect(hub.facts).not.toHaveBeenCalled();
  });
});

describe("Departed with the actual departure (Owl Council 2, L13; Test Council S1-01, S1-02, S1-04, S1-Q2)", () => {
  const OTHER_MCZ = "44444444-4444-4444-8444-444444444444";
  const [C, D, E, F] = ["00000000-0000-4000-8000-0000000000c3", "00000000-0000-4000-8000-0000000000d4", "00000000-0000-4000-8000-0000000000e5", "00000000-0000-4000-8000-0000000000f6"];
  const link = (id: string, jobNumber: string, more = {}) => ({ id, jobNumber, status: "Booked [IMP]", loadState: "loaded", masterJobId: null as string | null, actualDeparture: null as string | null, personInCharge: "", holidayCover: "", ...more });
  const house = (id: string, jobNumber: string, more = {}) => ({ id, jobNumber, status: "Booked [IMP]", actualDeparture: null as string | null, personInCharge: "", holidayCover: "", masterJobId: MCZ, ...more });
  const input = (more = {}) => ({ markLoaded: true, actualDeparture: "2026-11-25", ...more });

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { masterJobId: MCZ, departureDate: "2026-11-24" }));
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    repo.linksForDeparture.mockResolvedValue([
      link(A, "CZLCL00000001", { masterJobId: MCZ }),
      link(B, "CZLCL00000002"),
      link(C, "CZLCL00000003", { loadState: "short_shipped" }),
      link(D, "CZLCL00000004", { status: "Cancelled Shipment" }),
      link(E, "CZLCL00000005", { masterJobId: OTHER_MCZ }),
      link(F, "CZLCL00000006", { actualDeparture: "2026-11-25" }),
    ]);
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: null });
    // The Master Job holds A only.
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001")]);
  });

  it("sets the stage by the sailing's own rules - the day it left becomes its departure date - then writes the day to the Master Job and to each loaded shipment in none", async () => {
    const answer = await departure.setStage(FROM, "departed", input({ unmarkedSeen: 0 }), USER);
    expect(sailings.setStage).toHaveBeenCalledWith(FROM, "departed", USER, { markLoaded: true, unmarkedSeen: 0, departureDate: "2026-11-25", screeningReason: undefined, clearAtd: undefined });
    // The Master Job carries it to its houses, as the one who set it: their rule holds.
    expect(masterJobs.update.mock.calls).toEqual([[MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", { userID: "u-user", role: "user" }]]);
    expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", "user"]]);
    // A, B, and the one that carried the day already; another Master Job's house is named.
    expect(answer).toMatchObject({ stage: "departed", atd: { written: 3, notes: ["CZLCL00000005 is in another Master Job: its actual departure comes from there."] } });
  });

  it("writes it to the Master Job past a Short-shipped house that stays on it: that one keeps its own dates (owner's decision, 29 Dec 2026)", async () => {
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(C, "CZLCL00000003")]);
    const kept = await departure.setStage(FROM, "departed", input(), USER);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", { userID: "u-user", role: "user" });
    expect(kept.atd!.notes.join(" ")).not.toContain("was not written to the Master Job");
    // Marked Short-shipped on a sailing it is no longer linked to, it was left behind of this Master Job: the same.
    const away = "00000000-0000-4000-8000-000000000320";
    vi.clearAllMocks();
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(away, "CZLCL00000320")]);
    repo.leftBehindOf.mockResolvedValue(new Set([away]));
    await departure.setStage(FROM, "departed", input(), USER);
    expect(repo.leftBehindOf).toHaveBeenCalledWith(MCZ, COMPANY);
    expect(masterJobs.update).toHaveBeenCalled();
    repo.leftBehindOf.mockResolvedValue(new Set());
  });

  it("takes a Short-shipped house off the Master Job first when asked to (S1-01)", async () => {
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(C, "CZLCL00000003")]);
    await departure.setStage(FROM, "departed", input({ leaveMasterJobIds: [C] }), USER);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, C, "u-user");
    expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", { userID: "u-user", role: "user" });
  });

  it("fills only an empty ATD: one recorded that differs is named and left, unless asked to replace it (S1-02)", async () => {
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-24" });
    repo.linksForDeparture.mockResolvedValue([link(A, "CZLCL00000001", { masterJobId: MCZ, actualDeparture: "2026-11-24" }), link(B, "CZLCL00000002", { actualDeparture: "2026-11-23" })]);
    const left = await departure.setStage(FROM, "departed", input(), USER);
    expect(masterJobs.update).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
    expect(left.atd!.notes).toEqual([
      'The Master Job MCZCONSOL00000030 carries the actual departure 24.11.2026: left as it is. To put 25.11.2026 over it, write it on the Master Job\'s page, or a manager sets the sailing back and sets Departed again with "Replace" ticked.',
      "CZLCL00000002 carries the actual departure 23.11.2026: left as it is.",
    ]);
    await departure.setStage(FROM, "departed", input({ replaceAtd: true }), USER);
    expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", expect.anything());
    expect(shipments.update).toHaveBeenCalledWith(B, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", "user");
  });

  it("is refused before the stage is touched when the person may not change a house it would write to (S1-04)", async () => {
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001", { personInCharge: "pic@x.cz" })]);
    await expect(departure.setStage(FROM, "departed", input(), USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("can change CZLCL00000001") });
    expect(sailings.setStage).not.toHaveBeenCalled();
    // The stage alone is the sailing's, not the house's.
    expect(await departure.setStage(FROM, "departed", input({ writeAtd: false }), USER)).toEqual({ id: FROM, stage: "departed" });
    expect(masterJobs.update).not.toHaveBeenCalled();
    // A manager writes it.
    await departure.setStage(FROM, "departed", input(), MANAGER);
    expect(masterJobs.update).toHaveBeenCalled();
  });

  it("refuses a day that is none, one still to come, or one with a stage the sailing does not leave by, before the stage is touched", async () => {
    await expect(departure.setStage(FROM, "departed", input({ actualDeparture: "25.11.2026" }), USER)).rejects.toMatchObject({ code: "invalid_argument", message: "The actual departure is not a date." });
    await expect(departure.setStage(FROM, "departed", input({ actualDeparture: "2026-02-31" }), USER)).rejects.toMatchObject({ code: "invalid_argument", message: "The actual departure is not a date." });
    await expect(departure.setStage(FROM, "departed", input({ actualDeparture: "2026-11-27" }), USER)).rejects.toMatchObject({ message: "The actual departure cannot be after today." });
    await expect(departure.setStage(FROM, "closed", input(), USER)).rejects.toMatchObject({ message: "The actual departure is written when the sailing leaves: set it to Departed, Arrived or Devanned." });
    expect(sailings.setStage).not.toHaveBeenCalled();
    // Straight from Closed to Arrived leaves too (S1-12).
    expect(actualDepartureRefusal("arrived", "2026-11-26", "2026-11-26")).toBeNull();
  });

  it("keeps the stage when a write is refused, and names what was not written", async () => {
    masterJobs.update.mockRejectedValue(APIError.failedPrecondition("The Master Job is locked."));
    shipments.update.mockRejectedValue(APIError.permissionDenied("Only its Person in Charge changes it."));
    const answer = await departure.setStage(FROM, "departed", input(), USER);
    expect(answer.stage).toBe("departed");
    expect(answer.atd).toEqual({
      written: 1,
      notes: [
        "The actual departure was not written to the sailing's Master Job: The Master Job is locked.",
        "CZLCL00000002: the actual departure was not written - Only its Person in Charge changes it.",
        "CZLCL00000005 is in another Master Job: its actual departure comes from there.",
      ],
    });
  });

  it("does not write when the stage itself is refused", async () => {
    sailings.setStage.mockRejectedValue(APIError.failedPrecondition("2 shipments are not marked"));
    await expect(departure.setStage(FROM, "departed", input(), USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobs.update).not.toHaveBeenCalled();
  });

  it("passes a set-back with no word on the ATD on as none, so a stale page's set-back is refused, not taken as \"keep it\"", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-25" }));
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "closed" });
    await departure.setStage(FROM, "closed", { markLoaded: false }, MANAGER);
    expect(sailings.setStage).toHaveBeenLastCalledWith(FROM, "closed", MANAGER, expect.objectContaining({ clearAtd: undefined }));
    await departure.setStage(FROM, "closed", { markLoaded: false, clearAtd: false }, MANAGER);
    expect(sailings.setStage).toHaveBeenLastCalledWith(FROM, "closed", MANAGER, expect.objectContaining({ clearAtd: false }));
  });

  it("clears on a manager's set-back the ATD that is still the sailing's departure date (S1-08)", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { masterJobId: MCZ, stage: "departed", departureDate: "2026-11-25" }));
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-25" });
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001", { actualDeparture: "2026-11-25" })]);
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "closed" });
    const answer = await departure.setStage(FROM, "closed", { markLoaded: false, clearAtd: true }, MANAGER);
    expect(sailings.setStage).toHaveBeenCalledWith(FROM, "closed", MANAGER, expect.objectContaining({ clearAtd: true, departureDate: undefined }));
    expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: null }, "u-boss", { userID: "u-boss", role: "manager" });
    // A shipment of its own that left on that day; one with another day stays.
    expect(shipments.update.mock.calls).toEqual([[F, COMPANY, { actualDeparture: null }, "u-boss", "manager"]]);
    expect(answer.atd).toMatchObject({ cleared: 2, notes: [] });
  });

  it("does not count on a set-back a house left behind that keeps its own dates on the Master Job, and names it", async () => {
    const G = "00000000-0000-4000-8000-000000000320";
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { masterJobId: MCZ, stage: "departed", departureDate: "2026-11-25" }));
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-25" });
    // C is Short-shipped on the sailing, G was left behind and taken off it since; both still carry the day.
    stored.houses.mockResolvedValue([A, C, G].map((id) => house(id, id === A ? "CZLCL00000001" : id === C ? "CZLCL00000003" : "CZLCL00000320", { actualDeparture: "2026-11-25" })));
    repo.leftBehindOf.mockResolvedValue(new Set([G]));
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "closed" });
    const answer = await departure.setStage(FROM, "closed", { markLoaded: false, clearAtd: true }, MANAGER);
    // A through the Master Job, F of its own.
    expect(answer.atd).toMatchObject({
      cleared: 2,
      notes: ["CZLCL00000003, CZLCL00000320 are Short-shipped and keep their own dates on the Master Job MCZCONSOL00000030: the actual departure 25.11.2026 is still on them - clear it on the shipments yourself."],
    });
  });

  it("does not count a house left behind that is said to have sailed in this box, and says it keeps its own dates", async () => {
    const G = "00000000-0000-4000-8000-000000000320";
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(G, "CZLCL00000320")]);
    repo.leftBehindOf.mockResolvedValue(new Set([G]));
    const answer = await departure.setStage(FROM, "departed", input({ sailedInBoxIds: [G] }), USER);
    expect(answer.atd!.written).toBe(3);
    expect(answer.atd!.notes).toContain(
      "CZLCL00000320 was marked Short-shipped, so it keeps its own dates on the Master Job MCZCONSOL00000030: the actual departure was not written to it. If it did sail in this box, put it on the sailing as Loaded.",
    );
  });

  it("asks for a stage before it judges the day sent with none", async () => {
    for (const day of ["2026-11-25", "soon"])
      await expect(departure.setStage(FROM, "gone", input({ actualDeparture: day }), USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Pick the stage: Open, Closed for cargo, Departed, Arrived or Devanned." });
    expect(sailings.setStage).not.toHaveBeenCalled();
  });

  describe("only what the person agreed to is taken off (Review R1-M2, R1-m8)", () => {
    // CZLCL00000320 is in the box but could not be linked to the sailing: it is on its Master Job and on no sailing.
    const G = "00000000-0000-4000-8000-000000000320";

    it("takes off only the houses sent, as the dialog showed them: one added to the Master Job since stays, and holds its ATD back", async () => {
      stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(C, "CZLCL00000003"), house(G, "CZLCL00000320")]);
      const answer = await departure.setStage(FROM, "departed", input({ leaveMasterJobIds: [C] }), USER);
      expect(masterJobs.unlinkShipment.mock.calls).toEqual([[MCZ, COMPANY, C, "u-user"]]);
      expect(masterJobs.update).not.toHaveBeenCalled();
      expect(answer.atd!.notes).toContain(
        "The actual departure was not written to the Master Job MCZCONSOL00000030: CZLCL00000320 is on it and on no sailing, not said to have sailed in this box. Write the ATD on the Master Job's page once it is taken off it, or known to have sailed in this box.",
      );
    });

    it("counts a house on no sailing that the person says sailed in this box: it takes the day through the Master Job", async () => {
      stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(G, "CZLCL00000320")]);
      const answer = await departure.setStage(FROM, "departed", input({ sailedInBoxIds: [G] }), USER);
      expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
      expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", expect.anything());
      // A and CZLCL00000320 through the Master Job, B of its own, and the one that carried the day already.
      expect(answer.atd!.written).toBe(4);
    });

    it("refuses more than 200 shipments on its preview too, in either list (CO31-3389)", async () => {
      const many = Array.from({ length: 201 }, () => G);
      for (const asked of [{ leaveMasterJobIds: many }, { sailedInBoxIds: many }]) await expect(departure.preview(FROM, USER, asked)).rejects.toMatchObject({ code: "invalid_argument", message: "At most 200 shipments at once." });
      await expect(departure.preview(FROM, USER, { leaveMasterJobIds: many.slice(1) })).resolves.toBeDefined();
    });

    it("names a house linked to another sailing by that sailing, and takes it off only when sent", async () => {
      stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(G, "CZLCL00000320")]);
      repo.sailingsOf.mockResolvedValue([{ shipmentId: G, sailingId: TO, serviceId: SERVICE, vessel: "WEEK 52", voyage: "" }]);
      expect((await departure.preview(FROM, USER)).notSailed).toEqual([{ shipmentId: G, jobNumber: "CZLCL00000320", place: "other_sailing", sailing: "WEEK 52" }]);
      const kept = await departure.setStage(FROM, "departed", input(), USER);
      expect(kept.atd!.notes).toContain("The actual departure was not written to the Master Job MCZCONSOL00000030: CZLCL00000320 (on WEEK 52) is on it and did not sail in this box. Write the ATD on the Master Job's page once it is taken off it.");
      await departure.setStage(FROM, "departed", input({ leaveMasterJobIds: [G] }), USER);
      expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, G, "u-user");
    });

    it("leaves a cancelled house on the Master Job: it holds nothing back, is not taken off, and the Master Job's save holds it to its rule", async () => {
      stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(D, "CZLCL00000004", { status: "Cancelled Shipment" })]);
      expect((await departure.preview(FROM, USER)).notSailed).toEqual([]);
      const answer = await departure.setStage(FROM, "departed", input({ leaveMasterJobIds: [D] }), USER);
      expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
      expect(masterJobs.update).toHaveBeenCalled();
      expect(answer.atd!.written).toBe(3);
      // The save writes the cancelled house too: one the person may not change refuses it, before the stage is touched -
      // named as cancelled, with how it comes off the Master Job (second review, Minor 4).
      vi.clearAllMocks();
      stored.houses.mockResolvedValue([house(A, "CZLCL00000001"), house(D, "CZLCL00000004", { status: "Cancelled Shipment", personInCharge: "pic@x.cz" })]);
      const refused = departure.setStage(FROM, "departed", input(), USER);
      await expect(refused).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("can change CZLCL00000004 (cancelled, still on the Master Job), which the actual departure") });
      await expect(refused).rejects.toMatchObject({ message: expect.stringContaining("A cancelled one is taken off on the Master Job's page, or by its Person in Charge.") });
      expect(sailings.setStage).not.toHaveBeenCalled();
      expect((await departure.preview(FROM, USER, { actualDeparture: "2026-11-25", markLoaded: true })).cancelledOnMasterJob).toEqual(["CZLCL00000004"]);
    });
  });

  it("leaves the Master Job unwritten while a house on it carries another ATD and it has none of its own, unless replaced - as the dialog said (Review R1-m1)", async () => {
    // Rolled from WEEK 51 onto this sailing's Master Job, it kept the 20.11.2026 it had.
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001", { actualDeparture: "2026-11-20" }), house(C, "CZLCL00000003")]);
    repo.linksForDeparture.mockResolvedValue([link(A, "CZLCL00000001", { masterJobId: MCZ, actualDeparture: "2026-11-20" }), link(C, "CZLCL00000003", { masterJobId: MCZ })]);
    const preview = await departure.preview(FROM, USER, { actualDeparture: "2026-11-25", markLoaded: true });
    expect(preview.differing).toEqual([{ what: "CZLCL00000001", actualDeparture: "2026-11-20", onMasterJob: true }]);
    const left = await departure.setStage(FROM, "departed", input(), USER);
    expect(masterJobs.update).not.toHaveBeenCalled();
    expect(left.atd!.notes).toEqual(['The actual departure was not written to the Master Job MCZCONSOL00000030: CZLCL00000001 20.11.2026 on it carries another actual departure, left as it is. To put 25.11.2026 over it, write it on the Master Job\'s page, or a manager sets the sailing back and sets Departed again with "Replace" ticked.']);
    await departure.setStage(FROM, "departed", input({ replaceAtd: true }), USER);
    expect(masterJobs.update).toHaveBeenCalledWith(MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", expect.anything());
  });

  it("warns in the dialog only of the shipments the step would really change for the day asked (Review R1-m10)", async () => {
    // A is someone else's; B and F are open to anyone. The Master Job carries the day already: nothing is written to A.
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-25" });
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001", { personInCharge: "pic@x.cz", actualDeparture: "2026-11-25" })]);
    expect((await departure.preview(FROM, USER, { actualDeparture: "2026-11-25" })).notYours).toEqual([]);
    // Another day: the Master Job's differs and is written only with Replace - then A is touched.
    expect((await departure.preview(FROM, USER, { actualDeparture: "2026-11-24" })).notYours).toEqual([]);
    expect((await departure.preview(FROM, USER, { actualDeparture: "2026-11-24", replaceAtd: true })).notYours).toEqual(["CZLCL00000001"]);
    // A manager may change every one.
    expect((await departure.preview(FROM, MANAGER, { actualDeparture: "2026-11-24", replaceAtd: true })).notYours).toEqual([]);
  });

  it("takes the departure the box gave a house it takes off, with its vessel and dates, and names them (Review R1-M1, R1-m7)", async () => {
    // The import desk typed the ATD on the Master Job from the pre-alert: the short-shipped house got it at once.
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-25", vessel: "MSC ANNA", voyage: "445W", estimatedDeparture: "2026-12-01", shippingLine: "MSC" });
    stored.houses.mockResolvedValue([house(A, "CZLCL00000001", { actualDeparture: "2026-11-25" }), house(C, "CZLCL00000003", { actualDeparture: "2026-11-25" })]);
    stored.shipment.mockResolvedValue(record(C, { actualDeparture: "2026-11-25", masterBolNumber: "", bookingNumber: "", estimatedArrival: null, closingDate: null }));
    stored.containers.mockResolvedValue([]);
    const answer = await departure.setStage(FROM, "departed", input({ leaveMasterJobIds: [C] }), USER);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, C, "u-user");
    const [first, second] = shipments.update.mock.calls as unknown as [string, string, Record<string, unknown>][];
    // Its departure first, in an update of its own; then the box's sailing.
    expect(first!.slice(0, 3)).toEqual([C, COMPANY, { actualDeparture: null }]);
    expect(second!.slice(0, 3)).toEqual([C, COMPANY, { vessel: "", voyage: "", estimatedDeparture: null, shippingLine: "" }]);
    expect(answer.atd!.notes).toContain("CZLCL00000003: taken off it as the box's - ATD 25.11.2026, vessel, voyage, ETD and shipping line.");
  });
});

describe("what Departed writes, worked out before it writes", () => {
  const house = (id: string, more: Partial<DepartureHouse> = {}): DepartureHouse => ({ id, jobNumber: id.toUpperCase(), status: "Booked [IMP]", actualDeparture: null, personInCharge: "", holidayCover: "", masterJobId: "mj", ...more });
  const on = (id: string, loadState: string, more: Partial<DepartureLink> = {}): DepartureLink => ({ ...house(id), loadState, ...more });
  const base = { day: "2026-11-25", masterJob: { id: "mj", mczNumber: "MCZCONSOL00000030", actualDeparture: null }, markLoaded: false, replace: false, cancelledStatus: "Cancelled Shipment" };

  it("counts what is confirmed as loaded, and blocks the Master Job while a house that did not sail is on it", () => {
    const plan = departurePlan({ ...base, houses: [house("a"), house("b"), house("x")], links: [on("a", "loaded"), on("b", "booked")] });
    expect(plan.notSailed.map((h) => [h.id, h.place])).toEqual([["b", "unmarked"], ["x", "off_sailing"]]);
    expect(plan.masterJob).toBe("blocked");
    const confirmed = departurePlan({ ...base, markLoaded: true, leaveMasterJobIds: ["x"], houses: [house("a"), house("b"), house("x")], links: [on("a", "loaded"), on("b", "booked")] });
    expect(confirmed.notSailed.map((h) => h.id)).toEqual(["x"]);
    expect(confirmed.leaving.map((h) => h.id)).toEqual(["x"]);
    expect(confirmed.masterJob).toBe("write");
    expect(confirmed.touched.map((h) => h.id)).toEqual(["a", "b", "x"]);
  });

  it("writes no Master Job that has no loaded house, and none at all for a sailing without one", () => {
    expect(departurePlan({ ...base, houses: [house("x")], links: [on("a", "loaded", { masterJobId: null })] }).masterJob).toBe("none");
    const own = departurePlan({ ...base, masterJob: null, houses: [], links: [on("a", "loaded", { masterJobId: null }), on("b", "loaded", { masterJobId: null, actualDeparture: "2026-11-25" })] });
    expect(own.own.map((o) => o.step)).toEqual(["write", "same"]);
    expect(own.touched.map((h) => h.id)).toEqual(["a"]);
  });

  it("tells a house on another sailing from one on none, and takes off only those agreed to (Review R1-M2)", () => {
    const houses = [house("a"), house("s"), house("w"), house("n"), house("late")];
    const links = [on("a", "loaded"), on("s", "short_shipped")];
    const asked = { ...base, houses, links, elsewhere: new Map([["w", "WEEK 52"]]) };
    const plan = departurePlan({ ...asked, leaveMasterJobIds: ["s", "w"], sailedInBoxIds: ["n"] });
    expect(plan.notSailed.map((h) => [h.id, h.place, h.sailing])).toEqual([
      ["s", "short_shipped", undefined],
      ["w", "other_sailing", "WEEK 52"],
      ["n", "off_sailing", undefined],
      ["late", "off_sailing", undefined],
    ]);
    expect(plan.saidSailed.map((h) => h.id)).toEqual(["n"]);
    expect(plan.leaving.map((h) => h.id)).toEqual(["s", "w"]);
    // One nobody was asked about stays, and holds the Master Job's ATD back.
    expect(plan.staying.map((h) => h.id)).toEqual(["late"]);
    expect(plan.masterJob).toBe("blocked");
    const answered = departurePlan({ ...asked, leaveMasterJobIds: ["s", "w", "late"], sailedInBoxIds: ["n"] });
    expect(answered.masterJob).toBe("write");
    expect(answered.throughMasterJob.map((h) => h.id)).toEqual(["a", "n"]);
    // Only one on no sailing can be said to have sailed in the box: a short-shipped one stays short-shipped.
    expect(departurePlan({ ...asked, sailedInBoxIds: ["s"] }).saidSailed).toEqual([]);
    // Left on the Master Job, a short-shipped one holds nothing back and is not written to: it keeps its own dates.
    const kept = departurePlan({ ...asked, houses: [house("a"), house("s", { actualDeparture: "2026-11-01" })], leaveMasterJobIds: [] });
    expect(kept.notSailed.map((h) => h.id)).toEqual(["s"]);
    expect(kept.staying).toEqual([]);
    expect(kept.otherDays).toEqual([]);
    expect(kept.masterJob).toBe("write");
    expect(kept.touched.map((h) => h.id)).toEqual(["a"]);
    expect(notSailedWords({ place: "other_sailing", sailing: "WEEK 52" })).toBe("on WEEK 52");
    expect(notSailedWords({ place: "off_sailing" })).toBe("on no sailing");
  });

  it("holds a cancelled house to nothing but the Master Job's own save, which writes it (Review R1-m8, R1-M2)", () => {
    const plan = departurePlan({ ...base, houses: [house("a"), house("c", { status: "Cancelled Shipment" })], links: [on("a", "loaded")] });
    expect(plan.notSailed).toEqual([]);
    expect(plan.masterJob).toBe("write");
    expect(plan.touched.map((h) => h.id)).toEqual(["a", "c"]);
    // Not written to the Master Job: only the houses taken off and the shipments of its own are touched.
    const same = departurePlan({ ...base, masterJob: { ...base.masterJob, actualDeparture: "2026-11-25" }, houses: [house("a"), house("c", { status: "Cancelled Shipment" })], links: [on("a", "loaded")] });
    expect(same.masterJob).toBe("same");
    expect(same.touched).toEqual([]);
  });

  it("names a house's own ATD on a Master Job that has none: it differs, and is written over only with Replace (Review R1-m1)", () => {
    const houses = [house("a", { actualDeparture: "2026-11-20" }), house("b")];
    const links = [on("a", "loaded", { actualDeparture: "2026-11-20" }), on("b", "loaded"), on("own", "loaded", { masterJobId: null, actualDeparture: "2026-11-23" })];
    const plan = departurePlan({ ...base, houses, links });
    expect(plan.masterJob).toBe("differs");
    expect(plan.otherDays.map((h) => h.id)).toEqual(["a"]);
    expect(plan.differing).toEqual([
      { what: "A", actualDeparture: "2026-11-20", onMasterJob: true },
      { what: "OWN", actualDeparture: "2026-11-23", onMasterJob: false },
    ]);
    // Still named with Replace ticked, so the dialog keeps offering it as ticked.
    const replaced = departurePlan({ ...base, houses, links, replace: true });
    expect(replaced.masterJob).toBe("write");
    expect(replaced.differing).toHaveLength(2);
    // The Master Job's own ATD decides once it has one.
    expect(departurePlan({ ...base, masterJob: { ...base.masterJob, actualDeparture: "2026-11-24" }, houses, links }).differing[0]).toEqual({ what: "Master Job MCZCONSOL00000030", actualDeparture: "2026-11-24", onMasterJob: true });
  });
});

describe("what the box gave a shipment that did not sail, of its departure (Review R1-M1)", () => {
  const shipment = (more = {}) => ({ status: "Booked [IMP]", masterJobId: null as string | null, actualDeparture: "2026-11-20" as string | null, actualArrival: null as string | null, ...more });

  it("takes back the ATD and ATA that came with the Master Job it left, never a day of its own", () => {
    expect(departureTakenBack(shipment({ actualArrival: "2026-12-15" }), { actualDeparture: "2026-11-20", actualArrival: "2026-12-15" }, null, "Cancelled Shipment")).toEqual({ data: { actualDeparture: null, actualArrival: null }, cleared: ["ATD 20.11.2026", "ATA 15.12.2026"], toCheck: null });
    expect(departureTakenBack(shipment({ actualDeparture: "2026-11-19" }), { actualDeparture: "2026-11-20" }, null, "Cancelled Shipment")).toEqual({ data: {}, cleared: [], toCheck: null });
    expect(departureTakenBack(shipment({ status: "Cancelled Shipment" }), { actualDeparture: "2026-11-20" }, null, "Cancelled Shipment").cleared).toEqual([]);
  });

  it("takes back the day a sailing that has left went from one in no Master Job: its departure date, or its Master Job's ATD", () => {
    expect(departureTakenBack(shipment(), null, { departureDate: "2026-11-20", masterJobAtd: null }, "Cancelled Shipment").cleared).toEqual(["ATD 20.11.2026"]);
    expect(departureTakenBack(shipment(), null, { departureDate: "2026-11-18", masterJobAtd: "2026-11-20" }, "Cancelled Shipment").cleared).toEqual(["ATD 20.11.2026"]);
    // Still in a Master Job, its ATD comes from there; a day of its own stays.
    expect(departureTakenBack(shipment({ masterJobId: "mj" }), null, { departureDate: "2026-11-20", masterJobAtd: null }, "Cancelled Shipment").cleared).toEqual([]);
    expect(departureTakenBack(shipment({ actualDeparture: "2026-11-22" }), null, { departureDate: "2026-11-20", masterJobAtd: "2026-11-20" }, "Cancelled Shipment").cleared).toEqual([]);
  });
});

describe("a house that did not sail gives back what the box gave it, its departure too (Review R1-M1, R1-m7)", () => {
  // WEEK 51 left on 20.11.2026 through Master Job MCZCONSOL00000030, which carries that ATD and has given it to its houses.
  const LEFT = { stage: "departed", masterJobId: MCZ, departureDate: "2026-11-20", cutoffDate: "2026-11-15" };
  const MASTER_JOB = { id: MCZ, mczNumber: "MCZCONSOL00000030", masterBolNumber: "MEDU1234567", bookingNumber: "BK-1", estimatedArrival: "2026-12-19", estimatedDeparture: "2026-11-20", closingDate: "2026-11-15", actualDeparture: "2026-11-20", vessel: "MSC ANNA", voyage: "445W", shippingLine: "MSC" };
  // The shipments and their container rows as stored: each write of the stand-in lands on them, as the database would.
  const store = new Map<string, ReturnType<typeof record>>();
  const boxes = new Map<string, ReturnType<typeof line>[]>();
  const leftBehind = () => record(A, { masterJobId: MCZ, estimatedDeparture: "2026-11-20", closingDate: "2026-11-15", actualDeparture: "2026-11-20" });
  const saved = (id: string, data: Record<string, unknown>) => {
    const { containers, ...rest } = data;
    if (containers) boxes.set(id, containers as ReturnType<typeof line>[]);
    store.set(id, { ...store.get(id)!, ...rest });
  };

  beforeEach(() => {
    store.clear();
    boxes.clear();
    store.set(A, leftBehind());
    boxes.set(A, [line("c1", "MSKU1234567")]);
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", LEFT) : id === TO ? sailing(TO, "WEEK 52", { departureDate: "2026-12-08", cutoffDate: "2026-12-05" }) : null));
    repo.shipmentFacts.mockImplementation(async () => [...store.values()].map((s) => fact(s.id, s.id === A ? "CZLCL00000301" : "CZLCL00000302", { masterJobId: s.masterJobId, actualDeparture: s.actualDeparture, personInCharge: "me@x.cz" })));
    repo.peopleOf.mockResolvedValue({ jobNumber: "CZLCL00000301", personInCharge: "pic@x.cz", holidayCover: "", salesPerson: "sales@x.cz" });
    stored.shipment.mockImplementation(async (id: string) => store.get(id) ?? null);
    stored.masterJob.mockResolvedValue(MASTER_JOB);
    stored.masterJobContainers.mockResolvedValue([{ containerNumber: "MSKU1234567", sealNumber: "S1", type: "40' HC", shipmentIds: [A] }]);
    stored.containers.mockImplementation(async (id: string) => boxes.get(id) ?? []);
    masterJobs.unlinkShipment.mockImplementation(async (_mj: string, _c: string, id: string) => void store.set(id, { ...store.get(id)!, masterJobId: null }));
    shipments.update.mockImplementation(async (id: string, _c: string, data: Record<string, unknown>) => saved(id, data));
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    sailings.unlinkShipment.mockResolvedValue(undefined);
  });

  it("found left behind after Departed: marked Short-shipped with the tick, then rolled - its ATD is gone and the new sailing's facts are written (council scenario 32)", async () => {
    const marked = await service.mark(FROM, [A], "short_shipped", true, USER, undefined, WHY);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, A, "u-user");
    // Its departure first, in an update of its own, through its own rules.
    expect(shipments.update.mock.calls[0]).toEqual([A, COMPANY, { actualDeparture: null }, "u-user", "user"]);
    expect(marked.notes).toEqual(["CZLCL00000301: taken off it as the box's - ATD 20.11.2026, container MSKU1234567, vessel, voyage, ETD, shipping line, Master B/L, booking number, ETA and Closing Date."]);
    expect(store.get(A)).toMatchObject({ actualDeparture: null, vessel: "", voyage: "", shippingLine: "", estimatedDeparture: null, masterBolNumber: "", masterJobId: null });

    // On the next sailing it is no "Has departed already": the roll writes WEEK 52's facts.
    const rolled = await service.move(FROM, [A], TO, "Left behind in Shanghai", both, USER, true);
    expect(rolled).toMatchObject({ moved: 1, copied: 1 });
    expect(rolled.notes).toEqual([]);
    expect(store.get(A)).toMatchObject({ actualDeparture: null, estimatedDeparture: "2026-12-08", closingDate: null, estimatedArrival: "2026-12-26" });
  });

  it("rolled straight off the Master Job, gives back the box's ATD first, then takes the new sailing's facts, and its chat says so", async () => {
    const rolled = await service.move(FROM, [A], TO, "Left behind in Shanghai", both, USER, true);
    expect(shipments.update.mock.calls[0]).toEqual([A, COMPANY, { actualDeparture: null }, "u-user", "user"]);
    expect(rolled).toMatchObject({ moved: 1, copied: 1, leftMasterJob: 1 });
    expect(rolled.notes).toEqual(["CZLCL00000301: its ATD 20.11.2026 was taken off - it did not sail in WEEK 51."]);
    expect(store.get(A)).toMatchObject({ actualDeparture: null, estimatedDeparture: "2026-12-08", estimatedArrival: "2026-12-26" });
    const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    // The box's shipping line too: the new sailing names none (second review, Minor 6).
    expect(posted.message).toContain("Taken off it as the old box's: ATD 20.11.2026, container MSKU1234567, shipping line, Master B/L, booking number and Closing Date.");
  });

  it("in no Master Job, Loaded at Departed and found left behind later: marked Short-shipped, removed or rolled off, it gives back the day the sailing left", async () => {
    // Its own ATD, written by Departed: the sailing's departure date.
    store.set(A, record(A, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    // Another with a day of its own, which stays - named as one to check (second review, Minor 1).
    store.set(B, record(B, { actualDeparture: "2026-11-22", masterBolNumber: "", bookingNumber: "" }));
    const marked = await service.mark(FROM, [A, B], "short_shipped", true, USER, undefined, WHY);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(shipments.update.mock.calls).toEqual([[A, COMPANY, { actualDeparture: null }, "u-user", "user"]]);
    expect(marked.notes).toEqual([
      "CZLCL00000301: taken off it as the box's - ATD 20.11.2026.",
      "CZLCL00000302: its ATD 22.11.2026 was left as it is - it is not the departure date of WEEK 51 (20.11.2026): check it.",
    ]);

    store.set(A, record(A, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    shipments.update.mockClear();
    expect((await service.remove(FROM, [A], "Short-shipped", true, USER, true)).notes).toEqual(["CZLCL00000301: taken off it as the box's - ATD 20.11.2026."]);
    expect(shipments.update.mock.calls).toEqual([[A, COMPANY, { actualDeparture: null }, "u-user", "user"]]);

    store.set(A, record(A, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    const rolled = await service.move(FROM, [A], TO, "Left behind", both, USER, true);
    expect(rolled).toMatchObject({ copied: 1, notes: ["CZLCL00000301: its ATD 20.11.2026 was taken off - it did not sail in WEEK 51."] });
    expect(store.get(A)).toMatchObject({ actualDeparture: null, estimatedDeparture: "2026-12-08" });
  });

  it("an invoiced export house keeps its ATD, named in the refusal's own words, and gives back all the rest", async () => {
    const LOCKED = "The tax date (ATA / ATD, or a road job's delivery) and the trade direction can't change once the job is invoiced — credit the invoice first";
    shipments.update.mockImplementation(async (id: string, _c: string, data: Record<string, unknown>) => {
      if ("actualDeparture" in data) throw APIError.failedPrecondition(LOCKED);
      saved(id, data);
    });
    const removed = await service.remove(FROM, [A], "Short-shipped", true, USER, true);
    expect(removed.leftMasterJob).toBe(1);
    expect(removed.notes).toEqual([
      `CZLCL00000301: its ATD 20.11.2026 was not taken off - ${LOCKED}`,
      "CZLCL00000301: taken off it as the box's - container MSKU1234567, vessel, voyage, ETD, shipping line, Master B/L, booking number, ETA and Closing Date.",
    ]);
    expect(store.get(A)).toMatchObject({ actualDeparture: "2026-11-20", vessel: "", masterBolNumber: "", estimatedArrival: null });

    // Rolled, it keeps the old vessel and dates it departed with, and its chat says what to check.
    store.set(A, leftBehind());
    boxes.set(A, [line("c1", "MSKU1234567")]);
    chat.post.mockClear();
    const rolled = await service.move(FROM, [A], TO, "Left behind", both, USER, true);
    expect(rolled.notes).toEqual([`CZLCL00000301: its ATD 20.11.2026 was not taken off - ${LOCKED}`, "CZLCL00000301: its vessel and dates were left as they are - Has departed already."]);
    const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    expect(posted.message).toContain("Check before the customer is told: the vessel and dates of WEEK 52 were not written to it, and its ATD 20.11.2026 of WEEK 51 is still on it.");
  });

  it("gives back the ATA too where it came with the Master Job", async () => {
    stored.masterJob.mockResolvedValue({ ...MASTER_JOB, actualArrival: "2026-12-15" });
    store.set(A, { ...leftBehind(), actualArrival: "2026-12-15" });
    await service.remove(FROM, [A], "Short-shipped", true, USER, true);
    expect(shipments.update.mock.calls[0]).toEqual([A, COMPANY, { actualDeparture: null, actualArrival: null }, "u-user", "user"]);
  });
});

describe("a take-off's write keeps the house's cargo lines (Review R1-M3)", () => {
  it("names a container the Master Job took back itself when the shipment left it (owner's decision 21)", async () => {
    let reads = 0;
    stored.containers.mockImplementation(async (id: string) => (id === A && reads++ === 0 ? [line("c1", "MSKU1234567")] : []));
    sailings.unlinkShipment.mockResolvedValue(undefined);
    const answer = await service.remove(FROM, [A], "customer's request", true, MANAGER, true);
    expect(answer.notes).toEqual([expect.stringContaining("taken off it as the box's - container MSKU1234567, ")]);
  });

  it("asks the shipment's update to keep the cargo of a container it takes off, and only when it sends containers", async () => {
    sailings.unlinkShipment.mockResolvedValue(undefined);
    await service.remove(FROM, [A], "Cargo not ready", true, USER, true);
    expect(shipments.update.mock.calls[0]![2]).toHaveProperty("containers");
    // With the containers it was made from: a colleague's change of them meanwhile refuses it (second review, Minor 7).
    expect(shipments.update.mock.calls[0]![7]).toEqual({ keepCargoOfRemovedContainers: true, expectedContainers: [line("c1", "MSKU1234567"), line("c2", "OWNU7654320")] });
    // B has no container of the old box: its write sends none.
    vi.clearAllMocks();
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { departureDate: "2026-12-01" }) : sailing(TO, "WEEK 52", { departureDate: "2026-12-08", cutoffDate: "2026-12-05" })));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    stored.shipment.mockResolvedValue(record(B, { masterBolNumber: "", bookingNumber: "" }));
    stored.containers.mockResolvedValue([]);
    serviceOf.get.mockResolvedValue({ transitDays: 18, hubDays: 3 });
    chat.users.mockResolvedValue([]);
    await service.move(FROM, [B], TO, "Box full", both, USER, true);
    expect(shipments.update.mock.calls[0]![2]).not.toHaveProperty("containers");
    expect(shipments.update.mock.calls[0]![7]).toEqual({ keepCargoOfRemovedContainers: false });
  });
});

describe("a shipment linked late takes the day its sailing's Master Job left (Review R1-m5)", () => {
  it("writes the Master Job's ATD when it carries one, the sailing's departure date only without", async () => {
    // Set to Departed before Departed set the date: the departure date is still the planned day.
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-18", masterJobId: MCZ }));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-20" });
    await service.link(FROM, [B], USER, "Forgot to link", "loaded");
    expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-20" }, "u-user", "user"]]);
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: null });
    shipments.update.mockClear();
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [B], "loaded", false, USER);
    expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-18" }, "u-user", "user"]]);
  });
});

describe("an ATD that stays though the shipment did not sail in the box, named as one to check (second review, Minor 1)", () => {
  const shipment = (more = {}) => ({ status: "Booked [IMP]", masterJobId: null as string | null, actualDeparture: "2026-11-20" as string | null, actualArrival: null as string | null, ...more });

  it("is the ATD of a shipment in no Master Job that is neither the day the sailing left nor its Master Job's", () => {
    // A sailing set to Departed before Departed set its departure date: the planned 18.11, the day typed 20.11.
    expect(departureTakenBack(shipment(), null, { departureDate: "2026-11-18", masterJobAtd: null }, "Cancelled Shipment")).toEqual({ data: {}, cleared: [], toCheck: "2026-11-20" });
    // Taken back, or still in a Master Job, or cancelled, or with no ATD: nothing to check.
    expect(departureTakenBack(shipment(), null, { departureDate: "2026-11-20", masterJobAtd: null }, "Cancelled Shipment").toCheck).toBeNull();
    expect(departureTakenBack(shipment({ masterJobId: "mj" }), null, { departureDate: "2026-11-18", masterJobAtd: null }, "Cancelled Shipment").toCheck).toBeNull();
    expect(departureTakenBack(shipment({ status: "Cancelled Shipment" }), null, { departureDate: "2026-11-18", masterJobAtd: null }, "Cancelled Shipment").toCheck).toBeNull();
    expect(departureTakenBack(shipment({ actualDeparture: null }), null, { departureDate: "2026-11-18", masterJobAtd: null }, "Cancelled Shipment").toCheck).toBeNull();
    // Not marked, removed or rolled off a sailing that has left: nothing is weighed.
    expect(departureTakenBack(shipment(), { actualDeparture: "2026-11-19" }, null, "Cancelled Shipment").toCheck).toBeNull();
  });

  it("says why in words", () => {
    expect(atdToCheckWords("CZLCL00000305", "WEEK 51", "2026-11-20", { departureDate: "2026-11-18", masterJobAtd: null })).toBe("CZLCL00000305: its ATD 20.11.2026 was left as it is - it is not the departure date of WEEK 51 (18.11.2026): check it.");
    expect(atdToCheckWords("CZLCL00000305", "WEEK 51", "2026-11-20", { departureDate: "2026-11-18", masterJobAtd: "2026-11-19" })).toBe(
      "CZLCL00000305: its ATD 20.11.2026 was left as it is - it is neither the departure date of WEEK 51 (18.11.2026) nor the ATD of its Master Job (19.11.2026): check it.",
    );
    expect(atdToCheckWords("CZLCL00000305", "WEEK 51", "2026-11-20", { departureDate: null, masterJobAtd: null })).toBe("CZLCL00000305: its ATD 20.11.2026 was left as it is - WEEK 51 has no departure date to tell it by: check it.");
  });

  it("is named when a shipment is marked Short-shipped on, removed from or rolled off an older sailing, and nothing is written over it", async () => {
    // WEEK 51 was set to Departed before this fix: its departure date is still the planned day, and it has no Master Job.
    repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-18" }) : id === TO ? sailing(TO, "WEEK 52", { departureDate: "2026-12-08", cutoffDate: "2026-12-05" }) : null));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002", { actualDeparture: "2026-11-20" })]);
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    stored.containers.mockResolvedValue([]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    sailings.unlinkShipment.mockResolvedValue(undefined);
    const words = "CZLCL00000002: its ATD 20.11.2026 was left as it is - it is not the departure date of WEEK 51 (18.11.2026): check it.";
    expect((await service.mark(FROM, [B], "short_shipped", true, USER, undefined, WHY)).notes).toEqual([words]);
    expect((await service.remove(FROM, [B], "Short-shipped", true, USER, true)).notes).toEqual([words]);
    expect(shipments.update).not.toHaveBeenCalled();
    const rolled = await service.move(FROM, [B], TO, "Left behind", both, USER, true);
    expect(rolled.notes).toEqual([words, "CZLCL00000002: its vessel and dates were left as they are - Has departed already."]);
    const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    expect(posted.message).toContain("Check before the customer is told: the vessel and dates of WEEK 52 were not written to it, and its ATD 20.11.2026 is still on it.");
  });
});

describe("Short-shipped while the sailing is set to Departed (COL-2803)", () => {
  it("takes back the ATD the departure wrote meanwhile: the stage is read again after the mark", async () => {
    // Read Open before the mark; Departed won the lock first and wrote its day onto the shipment.
    repo.get.mockResolvedValueOnce(sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" })).mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20" }));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002", { actualDeparture: "2026-11-20" })]);
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    stored.containers.mockResolvedValue([]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [B], "short_shipped", false, USER, undefined, WHY);
    expect((shipments.update.mock.calls[0] as unknown as [string, string, object])[2]).toEqual({ actualDeparture: null });
  });

  it("takes the ATD off again when the mark came while Departed was writing it", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    const link = (loadState: string, actualDeparture: string | null) => ({ id: B, jobNumber: "CZLCL00000002", status: "Booked [IMP]", loadState, masterJobId: null, actualDeparture, personInCharge: "", holidayCover: "" });
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-25" }));
    // Loaded when Departed planned (before and after the stage); Short-shipped, with the day on it, once it was written.
    repo.linksForDeparture.mockResolvedValueOnce([link("loaded", null)]).mockResolvedValueOnce([link("loaded", null)]).mockResolvedValue([link("short_shipped", "2026-11-25")]);
    sailings.setStage.mockResolvedValue({ id: FROM });
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-25", masterBolNumber: "", bookingNumber: "" }));
    stored.containers.mockResolvedValue([]);
    const answer = await departure.setStage(FROM, "departed", { markLoaded: false, actualDeparture: "2026-11-25" }, MANAGER);
    const writes = shipments.update.mock.calls.map((c) => (c as unknown as [string, string, { actualDeparture?: string | null }])[2].actualDeparture);
    expect(writes.slice(0, 2)).toEqual(["2026-11-25", null]);
    expect(answer.atd).toMatchObject({ written: 0, notes: [expect.stringContaining("CZLCL00000002: taken off it as the box's - ATD 25.11.2026")] });
    vi.useRealTimers();
  });

  it("takes the ATD off a shipment removed or moved while Departed was writing it, and nothing else of it", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    const link = { id: B, jobNumber: "CZLCL00000002", status: "Booked [IMP]", loadState: "loaded", masterJobId: null, actualDeparture: null, personInCharge: "", holidayCover: "" };
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-25" }));
    repo.linksForDeparture.mockResolvedValueOnce([link]).mockResolvedValueOnce([link]).mockResolvedValue([]);
    sailings.setStage.mockResolvedValue({ id: FROM });
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-25" }));
    const answer = await departure.setStage(FROM, "departed", { markLoaded: false, actualDeparture: "2026-11-25" }, MANAGER);
    expect(shipments.update.mock.calls.map((c) => (c as unknown as [string, string, object])[2])).toEqual([{ actualDeparture: "2026-11-25" }, { actualDeparture: null }]);
    expect(answer.atd).toEqual({ written: 0, notes: ["CZLCL00000002 was taken off this sailing meanwhile: the actual departure 25.11.2026 was not left on it."] });
    vi.useRealTimers();
  });

  it("takes back the ATD written before a removal or a move looked: both read the stage again", async () => {
    const open = sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" });
    const left = sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-20" });
    const atdOf = () => (shipments.update.mock.calls[0] as unknown as [string, string, object] | undefined)?.[2];
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: "2026-11-20", masterBolNumber: "", bookingNumber: "" }));
    stored.containers.mockResolvedValue([]);
    sailings.unlinkShipment.mockResolvedValue(undefined);
    repo.get.mockResolvedValueOnce(open).mockResolvedValue(left);
    await service.remove(FROM, [B], "Left behind", true, USER, true);
    expect(atdOf()).toEqual({ actualDeparture: null });
    shipments.update.mockClear();
    let reads = 0;
    repo.get.mockImplementation(async (id: string) => (id === TO ? sailing(TO, "WEEK 52", { departureDate: "2026-12-08" }) : reads++ === 0 ? open : left));
    await service.move(FROM, [B], TO, "Left behind", both, USER, true);
    expect(atdOf()).toEqual({ actualDeparture: null });
  });

  // Review of system-29: a read again that failed was taken as "not departed" without a word - an ATD Departed wrote
  // meanwhile then stayed on the shipment, unsaid.
  const unread = "The sailing WEEK 51 could not be read again, so it is not known whether it left meanwhile: check the actual departure of CZLCL00000002 yourself.";

  it("stands by the saved mark when the sailing cannot be read again, and says what is not known", async () => {
    repo.get.mockResolvedValueOnce(sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" })).mockRejectedValue(new Error("connection reset"));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect(await service.mark(FROM, [B], "short_shipped", false, USER, undefined, WHY)).toEqual({ marked: 1, leftMasterJob: 0, notes: [unread] });
  });

  it("stands by a removal or a move when the sailing cannot be read again, and says what is not known", async () => {
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    sailings.unlinkShipment.mockResolvedValue(undefined);
    repo.get.mockResolvedValueOnce(sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" })).mockRejectedValue(new Error("connection reset"));
    expect(await service.remove(FROM, [B], "Left behind", false, USER, true)).toEqual({ removed: 1, leftMasterJob: 0, notes: [unread] });
    expect(shipments.update).not.toHaveBeenCalled();
    // A move: the new sailing is read, the old one again is not.
    let reads = 0;
    repo.get.mockReset();
    repo.get.mockImplementation(async (id: string) => {
      if (id === TO) return sailing(TO, "WEEK 52", { departureDate: "2026-12-08" });
      if (reads++ === 0) return sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" });
      throw new Error("connection reset");
    });
    sailings.moveShipment.mockResolvedValue(undefined);
    expect((await service.move(FROM, [B], TO, "Left behind", { copyFacts: false, leaveMasterJob: false }, USER, true)).notes).toContain(unread);
  });

  it("says so when the box cannot be read again after Departed wrote the ATD", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    const link = { id: B, jobNumber: "CZLCL00000002", status: "Booked [IMP]", loadState: "loaded", masterJobId: null, actualDeparture: null, personInCharge: "", holidayCover: "" };
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-25" }));
    // Read before and after the stage; the read once the ATD is written fails.
    repo.linksForDeparture.mockResolvedValueOnce([link]).mockResolvedValueOnce([link]).mockRejectedValue(new Error("connection reset"));
    sailings.setStage.mockResolvedValue({ id: FROM });
    stored.shipment.mockResolvedValue(record(B, { actualDeparture: null }));
    const answer = await departure.setStage(FROM, "departed", { markLoaded: false, actualDeparture: "2026-11-25" }, MANAGER);
    expect(answer.atd?.notes).toContain(
      "The sailing could not be read again after the actual departure 25.11.2026 was written: a shipment marked Short-shipped, removed or moved meanwhile may still carry it - check the actual departure of CZLCL00000002 yourself.",
    );
    vi.useRealTimers();
  });

  describe("marked Loaded while the sailing is set to Departed", () => {
    beforeEach(() => {
      repo.get.mockResolvedValueOnce(sailing(FROM, "WEEK 51", { departureDate: "2026-11-24" })).mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-25" }));
      sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    });

    it("takes the day it left, read after the mark", async () => {
      repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
      expect(await service.mark(FROM, [B], "loaded", false, USER)).toEqual({ marked: 1, leftMasterJob: 0, notes: [] });
      expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", "user"]]);
    });

    it("leaves an ATD Departed has written since", async () => {
      repo.shipmentFacts.mockResolvedValueOnce([fact(B, "CZLCL00000002")]).mockResolvedValue([fact(B, "CZLCL00000002", { actualDeparture: "2026-11-23" })]);
      expect((await service.mark(FROM, [B], "loaded", false, USER)).notes).toEqual([]);
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it("stands by the mark when the shipment cannot be read again, and says so", async () => {
      repo.shipmentFacts.mockResolvedValueOnce([fact(B, "CZLCL00000002")]).mockRejectedValue(new Error("connection reset"));
      expect(await service.mark(FROM, [B], "loaded", false, USER)).toEqual({
        marked: 1,
        leftMasterJob: 0,
        notes: ["The sailing WEEK 51 left meanwhile, and CZLCL00000002 could not be read again: no actual departure was written - check it yourself."],
      });
      expect(shipments.update).not.toHaveBeenCalled();
    });
  });

  it("reads nothing again for another mark", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { departureDate: "2026-11-20" }));
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    await service.mark(FROM, [B], "booked", false, USER);
    expect(repo.get).toHaveBeenCalledTimes(1);
  });
});

describe("a roll with the new sailing's facts takes the old box's shipping line off too (second review, Minor 6)", () => {
  const shipment = (more: Partial<RolledShipment> = {}): RolledShipment => ({ ...record(A), containers: [], ...more }) as RolledShipment;
  const old = { sailing: { vessel: "WEEK 51", voyage: "", departureDate: "2026-12-01", cutoffDate: null, etaPort: null }, masterJob: { shippingLine: "MSC", containers: [] } };
  const next = { vessel: "WEEK 52", voyage: "", departureDate: "2026-12-08", cutoffDate: null, etaPort: null };

  it("where it is still the old Master Job's: the new sailing names none to write", () => {
    const write = rollWrite(shipment(), old, next, "Cancelled Shipment");
    expect(write.data).toMatchObject({ shippingLine: "" });
    expect(write.cleared).toContain("shipping line");
    // A line of its own stays.
    expect(rollWrite(shipment({ shippingLine: "MAERSK" }), old, next, "Cancelled Shipment").data).not.toHaveProperty("shippingLine");
  });
});

describe("a colleague's change of a house's containers while it is taken off (second review, Minor 7)", () => {
  it("refuses that house's write, named, and deletes nothing: the take-off stands", async () => {
    sailings.unlinkShipment.mockResolvedValue(undefined);
    shipments.update.mockRejectedValue(APIError.aborted(CONTAINERS_CHANGED));
    const answer = await service.remove(FROM, [A], "Cargo not ready", true, USER, true);
    expect(masterJobs.unlinkShipment).toHaveBeenCalledWith(MCZ, COMPANY, A, "u-user");
    // The write was sent with the containers it was made from: the shipment's own turn compares them and refuses.
    expect(shipments.update.mock.calls[0]![7]).toMatchObject({ expectedContainers: [line("c1", "MSKU1234567"), line("c2", "OWNU7654320")] });
    expect(answer).toEqual({ removed: 1, leftMasterJob: 1, notes: ["CZLCL00000001: its containers were changed meanwhile, so what the old box gave it was not taken off - check its containers, Master B/L and dates yourself."] });
  });
});

describe("a read that fails after the action is saved (second review, Minor 8)", () => {
  it("keeps a mark and a removal and says what was not done, never a raw error", async () => {
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    stored.masterJob.mockRejectedValue(new Error("connection reset"));
    const marked = await service.mark(FROM, [A], "short_shipped", true, USER, undefined, WHY);
    expect(marked).toMatchObject({ marked: 1, leftMasterJob: 1 });
    expect(marked.notes[0]).toBe("The Master Job of WEEK 51 could not be read: what it gave CZLCL00000001 was not taken off it - check it yourself.");
    stored.masterJob.mockResolvedValue({ id: MCZ, mczNumber: "MCZCONSOL00000030", actualDeparture: null });
    stored.shipment.mockRejectedValue(new Error("connection reset"));
    sailings.unlinkShipment.mockResolvedValue(undefined);
    expect(await service.remove(FROM, [A], "Cargo not ready", true, USER, true)).toEqual({
      removed: 1,
      leftMasterJob: 1,
      notes: ["CZLCL00000001: it could not be read, so what the old box gave it was not taken off - check it yourself."],
    });
    stored.shipment.mockResolvedValue(record(A));
    stored.containers.mockRejectedValue(new Error("connection reset"));
    expect((await service.remove(FROM, [A], "Cargo not ready", true, USER, true)).notes).toEqual(["CZLCL00000001: it could not be read, so what the old box gave it was not taken off - check it yourself."]);
  });

  it("keeps a move when the new sailing cannot be read after it, and says nothing else was done", async () => {
    repo.get.mockImplementation(async (id: string) => {
      if (id === TO) throw new Error("connection reset");
      return sailing(FROM, "WEEK 51", { masterJobId: MCZ, departureDate: "2026-12-01" });
    });
    const outcome = await service.move(FROM, [A, B], TO, "Box full", both, USER);
    expect(sailings.moveShipments).toHaveBeenCalled();
    expect(outcome).toEqual({ moved: 2, copied: 0, leftMasterJob: 0, notes: ["The shipments were moved, but the new sailing could not be read: nothing else was done - no vessel or dates written, none taken off the old Master Job, nobody told in the chat. Do it yourself."] });
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
  });

  it("keeps a late link and a Loaded mark when what gives them their departure cannot be read", async () => {
    repo.get.mockResolvedValue(sailing(FROM, "WEEK 51", { stage: "departed", departureDate: "2026-11-18", masterJobId: MCZ }));
    sailings.linkShipments.mockResolvedValue({ linked: 1 });
    repo.shipmentFacts.mockRejectedValue(new Error("connection reset"));
    expect(await service.link(FROM, [B], USER, "Forgot to link", "loaded")).toEqual({ linked: 1, notes: ["The shipments were linked, but they could not be read again: their actual departure was not written - set it on them yourself."], filled: 0, differs: [] });
    repo.shipmentFacts.mockResolvedValue([fact(B, "CZLCL00000002")]);
    stored.masterJob.mockRejectedValue(new Error("connection reset"));
    sailings.setLoadStates.mockResolvedValue({ marked: 1 });
    expect((await service.mark(FROM, [B], "loaded", false, USER)).notes).toEqual([
      "The Master Job of WEEK 51 could not be read, so the day it left is not known: no actual departure was written to CZLCL00000002 - set it on it yourself.",
    ]);
    expect(shipments.update).not.toHaveBeenCalled();
  });
});

describe("after a step (Council Outlay 19)", () => {
  beforeEach(() => sailings.linkShipments.mockResolvedValue({ linked: 1 }));

  it("fills in what a linked shipment has empty and names the ones that differ; not for cargo left behind, nor for an agent's account", async () => {
    copies.fillEmpty.mockResolvedValue({ filled: 1, differs: [B] });
    expect(await service.link(FROM, [A, B], USER)).toMatchObject({ filled: 1, differs: [B] });
    expect(copies.fillEmpty).toHaveBeenCalledWith(FROM, [A, B], USER, expect.any(Array));
    copies.fillEmpty.mockClear();
    await service.link(FROM, [B], { ...USER, role: "agent" });
    await service.link(FROM, [B], USER, "Left in Shanghai", "short_shipped", undefined, { reason: "no_space" });
    expect(copies.fillEmpty).not.toHaveBeenCalled();
  });

  it("keeps the notes of a step on the sailing it was taken on", async () => {
    copies.fillEmpty.mockImplementation(async (_s: string, _ids: string[], _a: object, notes: string[]) => (notes.push("CZ1: not written"), { filled: 0, differs: [] }));
    await service.link(FROM, [A], USER);
    expect(todo.keep).toHaveBeenCalledWith(FROM, ["CZ1: not written"], USER);
  });

  it("sets the loaded shipments' status as the sailing leaves, each by its own rules, and keeps the refused", async () => {
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    repo.linksForDeparture.mockResolvedValue([
      { id: A, jobNumber: "CZ1", status: "Booked", loadState: "loaded" },
      { id: B, jobNumber: "CZ2", status: "Booked", loadState: "loaded" },
      { id: "c", jobNumber: "CZ3", status: "Booked", loadState: "short_shipped" },
      { id: "d", jobNumber: "CZ4", status: "Cancelled Shipment", loadState: "loaded" },
    ]);
    shipments.update.mockImplementation(async (id: string) => {
      if (id === B) throw APIError.permissionDenied("Only its Person in Charge can change it.");
    });
    const done = await departure.setStage(FROM, "departed", { markLoaded: false, shipmentStatus: "Pre-Alert Sent [EXP]" }, USER);
    expect(done.statuses).toEqual({ set: 1, refused: [{ jobNumber: "CZ2", reason: "Only its Person in Charge can change it." }] });
    expect(shipments.update.mock.calls.map((c) => [c[0], c[2]])).toEqual([[A, { status: "Pre-Alert Sent [EXP]" }], [B, { status: "Pre-Alert Sent [EXP]" }]]);
    expect(todo.keep).toHaveBeenCalledWith(FROM, ['CZ2: the status "Pre-Alert Sent [EXP]" was not set - Only its Person in Charge can change it.'], USER);
  });

  it("refuses a status that is none, a cancellation and one with no leaving before the stage is touched; with none picked, changes no status", async () => {
    for (const [stage, shipmentStatus] of [["departed", "Departed"], ["departed", "Cancelled Shipment"], ["closed", "Pre-Alert Sent [EXP]"]] as const)
      await expect(departure.setStage(FROM, stage, { markLoaded: false, shipmentStatus }, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(sailings.setStage).not.toHaveBeenCalled();
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    expect(await departure.setStage(FROM, "departed", { markLoaded: false }, USER)).not.toHaveProperty("statuses");
    expect(shipments.update).not.toHaveBeenCalled();
  });
});
