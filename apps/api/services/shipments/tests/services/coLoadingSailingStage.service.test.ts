import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ waitingCustomersOf: vi.fn(async (): Promise<{ customer: string; customerId: string | null }[]> => []), cargoOfShipments: vi.fn(async (): Promise<Map<string, unknown>> => new Map()),
  get: vi.fn(),
  setStageRecorded: vi.fn(),
  setLoadStates: vi.fn(),
  shipmentsToLink: vi.fn(),
  sailingsOf: vi.fn(),
  link: vi.fn(),
  boxShipments: vi.fn(async (): Promise<object[]> => []),
  rememberLinked: vi.fn(),
  setOverNotified: vi.fn(),
  partiesOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  comingOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  onTheWaterOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  listByService: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  slippedBeforeOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  waitingByKind: vi.fn(async (): Promise<object[]> => []),
  boxShipmentsOf: vi.fn(async () => new Map()),
}));
const services = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), requireOpen: vi.fn(), planningVolumePct: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn(), _internalCustomerRefs: vi.fn() }));
const warehouse = vi.hoisted(() => ({ _internalWarehouseStates: vi.fn() }));
vi.mock("../../services/containerParts", () => ({ containerPartsOf: vi.fn(async () => []) }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: { ofSailing: vi.fn(async () => []), weDid: vi.fn(), weChanged: vi.fn(), add: vi.fn(), hearer: vi.fn() } }));
// How long a clear screening counts, the files on a shipment, and the telling of a match (Council Outlay 19, C4-C8): stand-ins.
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { documentTypesByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../services/coLoadingMatchNotice.service", () => ({ coLoadingMatchNoticeService: { nameScreened: vi.fn(async () => undefined), companyScreened: vi.fn(async () => 0) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
const onMasterJob = vi.hoisted(() => ({ containers: [] as { containerNumber: string; sealNumber: string }[] }));
vi.mock("../../services/masterJobBoxFollow", () => ({ countedHouses: vi.fn(async () => []) }));
vi.mock("../../repositories/masterJobFiling.repository", () => ({ masterJobFilingRepository: { list: async () => [] } }));
vi.mock("../../repositories/masterJobPlannedContainer.repository", () => ({ masterJobPlannedContainerRepository: { list: async () => [] } }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: async (id: string) => ({ id, loadType: "Consolidation" }) } }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: { listByMasterJobId: async () => onMasterJob.containers, listByMasterJobIds: vi.fn(async () => []) } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: {} }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: {} }));
vi.mock("~encore/clients", () => ({ fx: {}, invoicing: {}, customers, warehouse }));
vi.mock("~encore/auth", () => ({ getAuthData: vi.fn() }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana Nová", userNamesOf: async (ids: (string | null | undefined)[]) => new Map(ids.flatMap((id) => (id ? [[id, "Jana Nová"]] : []))) }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: { waitingOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { cancelledOf: async () => [], restsSaidFor: async () => [], getKept: (...of: unknown[]) => (repo as Record<string, (...a: unknown[]) => unknown>).get!(...of), ...repo }, SailingChangedMeanwhile: class extends Error {} }));
vi.mock("../../repositories/coLoadingBoxCost.repository", () => ({ coLoadingBoxCostRepository: {}, BoxCostsChangedMeanwhile: class extends Error {} }));
vi.mock("../../repositories/coLoadingTodo.repository", () => ({ coLoadingTodoRepository: { openOf: vi.fn(async () => new Map()), add: vi.fn(async () => undefined) } }));
vi.mock("../../repositories/coLoadingFillerCall.repository", () => ({ coLoadingFillerCallRepository: { latestOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: { noticeLinksOf: vi.fn(async () => []), departureChangesOf: vi.fn(async () => []) } }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({ shipmentCustomerNoticeRepository: { ofKind: vi.fn(async () => []), ofKinds: vi.fn(async () => []) } }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: vi.fn() } }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: {} }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: vi.fn(async () => []), companyUsersWithRoles: vi.fn(async () => []) }));
vi.mock("../../services/coLoadingToday", () => ({ inHubOf: vi.fn(async () => new Map()), checklistsOf: vi.fn(async () => null), agentWaitingOf: vi.fn(async () => null) }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));

import log from "encore.dev/log";
// Its parties' screening is the party screening service's (its own repository): a stand-in, nothing screened.
vi.mock("../../services/coLoadingPartyScreening.service", () => ({ coLoadingPartyScreeningService: { ofShipments: vi.fn(async () => ({ read: true, shipments: [] })) } }));

import { coLoadingPartyScreeningService } from "../../services/coLoadingPartyScreening.service";
import { coLoadingSailingService as service } from "../../services/coLoadingSailing.service";

// The rules Test Council S1 and S2 add to setting a sailing's stage, marking its shipments, linking
// to it after it left, and its board - against stand-ins for the database and the Customer
// Database. The repository's turn under the sailing's lock is played by the stand-in: it hands the
// judge the sailing as it is then.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const SAILING = "22222222-2222-4222-8222-222222222222";
const ACME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const MANAGER = { userID: "u-boss", companyID: COMPANY, role: "manager" };
const sailing = (more = {}) => ({
  id: SAILING,
  companyId: COMPANY,
  serviceId: SERVICE,
  vessel: "WEEK 51",
  voyage: "",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  hub: "Praha (CZPRG)",
  containerType: "40' HC",
  containerCount: 1,
  cutoffDate: null as string | null,
  departureDate: "2026-11-24" as string | null,
  stage: "closed",
  masterJobId: null,
  overNotified: false,
  createdById: null,
  createdByName: "Jan",
  createdAt: new Date("2026-11-20T08:00:00Z"),
  // Its box has its number and its seal: a box with neither leaves only on a manager's reason (Council Outlay 19, C3; tested below).
  agentBox: { masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers: [{ containerNumber: "MSKU6119029", sealNumber: "CZ1", tareKg: null, vgmKg: null }] } as object | null,
  ...more,
});

/** The stand-in's turn under the lock: the judge sees `now` with `unmarked` counted shipments not marked and `waiting` bookings of the agent; what it returns is recorded. */
const underLock = (now: ReturnType<typeof sailing>, unmarked = 0, waiting = 0) => {
  const seen: { change: { newNote: string } | null; marks: { departureOnLeaving?: string } | null } = { change: null, marks: null };
  repo.setStageRecorded.mockImplementation(async (_id: string, _c: string, stage: string, _by: unknown, judge: (s: string, n: number, row: object, waiting: number) => { newNote: string } | null, marks: { departureOnLeaving?: string }) => {
    seen.change = judge(now.stage, unmarked, now, waiting);
    seen.marks = marks;
    return { ...now, stage };
  });
  return seen;
};

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockResolvedValue(sailing());
  services.get.mockResolvedValue({ id: SERVICE, name: "Import from Shanghai", transitDays: null, hubDays: null, mode: "sea_lcl", inlandWeightKg: null });
  services.requireOpen.mockResolvedValue({ id: SERVICE, serviceName: "ISHA", mode: "sea_lcl" });
  customers._internalScreeningOf.mockResolvedValue({ parties: [] });
  repo.partiesOf.mockResolvedValue([]);
});

describe("a stage change (Test Council S1-Q2, S1-12, S2-08)", () => {
  it("leaves with the day it left, which becomes its departure date in the same turn", async () => {
    const seen = underLock(sailing());
    await service.setStage(SAILING, "departed", USER, { markLoaded: true, unmarkedSeen: 0, departureDate: "2026-11-25" });
    expect(seen.marks?.departureOnLeaving).toBe("2026-11-25");
  });

  it("refuses the day with a change that does not make the sailing leave, and a sailing with no departure date leaving without one", async () => {
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER, { departureDate: "2026-11-25" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("written when the sailing leaves") });
    underLock(sailing({ departureDate: null }));
    await expect(service.setStage(SAILING, "departed", USER, { markLoaded: true })).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing has no departure date: give the day it left." });
    // With the day it goes.
    underLock(sailing({ departureDate: null }));
    expect((await service.setStage(SAILING, "departed", USER, { markLoaded: true, departureDate: "2026-11-25" })).stage).toBe("departed");
  });

  it("refuses the confirmation when more shipments are unmarked than the dialog showed", async () => {
    underLock(sailing(), 3);
    await expect(service.setStage(SAILING, "departed", USER, { markLoaded: true, unmarkedSeen: 2, departureDate: "2026-11-25" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("not 2 as the dialog showed") });
  });

  it("does not leave while bookings of its handling agent wait, whatever is confirmed: they could only be refused after it", async () => {
    const leave = () => service.setStage(SAILING, "departed", MANAGER, { markLoaded: true, unmarkedSeen: 0, departureDate: "2026-11-25" });
    const seen = underLock(sailing(), 0, 2);
    await expect(leave()).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has 2 bookings of its handling agent waiting: accept or refuse them first." });
    expect(seen.change).toBeNull();
    // Closing it for cargo is no leaving: they are still answered after it.
    underLock(sailing({ stage: "open" }), 0, 2);
    expect((await service.setStage(SAILING, "closed", USER)).stage).toBe("closed");
    underLock(sailing());
    expect((await leave()).stage).toBe("departed");
  });

  it("refuses the day it left and the clearing of the ATD when the stage is already the one asked for: nothing follows a change that was not made", async () => {
    // A colleague set it to Departed with another day first: the second Departed must not write its day over theirs.
    underLock(sailing({ stage: "departed", departureDate: "2026-11-24" }));
    await expect(service.setStage(SAILING, "departed", USER, { markLoaded: true, departureDate: "2026-11-25" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This sailing is set to Departed already: no actual departure was written. Read the sailing again.",
    });
    // Clearing is a manager's set-back only (S1-08): "departed" again with clearAtd is no set-back, for anyone.
    underLock(sailing({ stage: "departed" }));
    await expect(service.setStage(SAILING, "departed", USER, { clearAtd: true })).rejects.toMatchObject({ code: "invalid_argument", message: "The actual departure is cleared only when a sailing that has left is set back." });
    underLock(sailing({ stage: "closed" }));
    await expect(service.setStage(SAILING, "closed", MANAGER, { clearAtd: true })).rejects.toMatchObject({ code: "invalid_argument" });
    // The same stage with nothing to follow it is still no change, answered as the sailing is.
    const seen = underLock(sailing({ stage: "departed" }));
    expect((await service.setStage(SAILING, "departed", USER, { markLoaded: true })).stage).toBe("departed");
    expect(seen.change).toBeNull();
  });

  it("answers the sailing with no arrival when its service's transit days cannot be read, and logs why", async () => {
    underLock(sailing({ stage: "open" }));
    services.get.mockRejectedValue(new Error("connection reset"));
    expect((await service.setStage(SAILING, "closed", USER)).stage).toBe("closed");
    expect(log.warn).toHaveBeenCalledWith(expect.any(Error), "Co-Loading: the service's transit days could not be read; the sailing is answered with no arrival", { serviceId: SERVICE });
  });

  it("refuses a set-back of a sailing that has left when the call does not say whether to clear the ATD: the page judged it before it left (stale page)", async () => {
    // The page still showed Closed for cargo, so it sent the stage alone; a colleague had set it to Departed meanwhile.
    const seen = underLock(sailing({ stage: "departed" }));
    await expect(service.setStage(SAILING, "open", MANAGER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This sailing has left meanwhile: read it again and say whether to clear its actual departure as it is set back. Nothing was changed.",
    });
    expect(seen.change).toBeNull();
    // A page that knows it has left and asked sends the answer, either way.
    underLock(sailing({ stage: "arrived" }));
    expect((await service.setStage(SAILING, "closed", MANAGER, { clearAtd: false })).stage).toBe("closed");
    // A plain user is still told it is a manager's step, and a sailing that has not left needs no answer.
    underLock(sailing({ stage: "departed" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied" });
    underLock(sailing({ stage: "closed" }));
    expect((await service.setStage(SAILING, "open", USER)).stage).toBe("open");
  });

  it("clears the ATD only with a set-back of a sailing that has left", async () => {
    underLock(sailing({ stage: "departed" }));
    await expect(service.setStage(SAILING, "arrived", MANAGER, { clearAtd: true })).rejects.toMatchObject({ code: "invalid_argument", message: "The actual departure is cleared only when a sailing that has left is set back." });
    underLock(sailing({ stage: "departed" }));
    expect((await service.setStage(SAILING, "closed", MANAGER, { clearAtd: true })).stage).toBe("closed");
  });
});

describe("a screening match aboard (Test Council S2-Q2 (b))", () => {
  beforeEach(() => {
    // Acme is the consignee of a shipment on the sailing, and its last screening matched.
    repo.partiesOf.mockResolvedValue([{ sailingId: SAILING, shipmentId: "s1", jobNumber: "CZLCL1", status: "Booked [IMP]", customerId: null, customer: "", shipperId: null, shipper: "", consigneeId: ACME, consignee: "Acme" }]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme s.r.o.", result: "match", screenedAt: new Date().toISOString() }] });
  });

  it("keeps a plain user from closing it for cargo or letting it leave", async () => {
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: "A party on this sailing matched in sanctions screening: only a manager sets it to Closed for cargo, with the reason." });
    underLock(sailing());
    await expect(service.setStage(SAILING, "departed", USER, { markLoaded: true, departureDate: "2026-11-25" })).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("lets a manager go ahead with the reason, which the sailing's record keeps", async () => {
    const seen = underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("say why it goes ahead") });
    await service.setStage(SAILING, "closed", MANAGER, { screeningReason: "Cleared by compliance, ref 42" });
    expect(seen.change?.newNote).toBe("Closed for cargo · screening match aboard, confirmed: Cleared by compliance, ref 42");
  });

  it("asks for the deleted companies too, whose match still counts", async () => {
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied" });
    expect(customers._internalScreeningOf).toHaveBeenCalledWith({ customerIds: [ACME], withDeleted: true });
  });

  it("counts the match of a company for a party typed by the name it had before it was renamed", async () => {
    repo.partiesOf.mockResolvedValue([{ sailingId: SAILING, shipmentId: "s1", jobNumber: "CZLCL1", status: "Booked [IMP]", customerId: null, customer: "", shipperId: null, shipper: "Old  Name s.r.o.", consigneeId: null, consignee: "" }]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [], named: [{ id: ACME, companyName: "New Name s.r.o.", result: "match", screenedAt: new Date().toISOString(), nameKeys: ["old name s.r.o."] }] });
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("matched in sanctions screening") });
  });

  it("is a manager's step while the Customer Database cannot be read: a match could be aboard", async () => {
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("could not be read from the Customer Database: try again in a moment") });
    const seen = underLock(sailing({ stage: "open" }));
    expect((await service.setStage(SAILING, "closed", MANAGER)).stage).toBe("closed");
    expect(seen.change?.newNote).toBe("Closed for cargo · the parties' sanctions screening could not be read");
  });

  it("notes nothing of an unread screening on a change it does not hold back: a sailing that has left, or is set back", async () => {
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    const arrived = underLock(sailing({ stage: "departed" }));
    await service.setStage(SAILING, "arrived", USER);
    expect(arrived.change?.newNote).toBe("Arrived");
    const setBack = underLock(sailing({ stage: "departed" }));
    await service.setStage(SAILING, "closed", MANAGER, { clearAtd: false });
    expect(setBack.change?.newNote).toBe("Closed for cargo");
  });

  it("still counts a match recorded for a name typed by hand while the Customer Database cannot be read (Review R1-m4)", async () => {
    // As the card serves it then: the Database's companies unjudged, the typed name's recorded match known.
    const screening = vi.spyOn(service, "screening").mockResolvedValue({ read: false, parties: [], unscreened: 0, hits: 1 } as unknown as Awaited<ReturnType<typeof service.screening>>);
    try {
      underLock(sailing({ stage: "open" }));
      await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("matched in sanctions screening") });
      const seen = underLock(sailing({ stage: "open" }));
      await service.setStage(SAILING, "closed", MANAGER, { screeningReason: "Typed shipper cleared by compliance" });
      expect(seen.change?.newNote).toBe("Closed for cargo · screening match aboard, confirmed: Typed shipper cleared by compliance");
    } finally {
      screening.mockRestore();
    }
  });
});

describe("marking and linking once the sailing has left (Test Council S1-06, S1-07)", () => {
  it("lets only a manager set a shipment back to Booked or In hub on a sailing that has left", async () => {
    repo.get.mockResolvedValue(sailing({ stage: "departed" }));
    repo.setLoadStates.mockResolvedValue(true);
    await expect(service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "booked", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("Only managers and admins set one back to Booked") });
    expect(repo.setLoadStates).not.toHaveBeenCalled();
    expect(await service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "short_shipped", USER)).toEqual({ marked: 1 });
    expect(await service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "booked", MANAGER)).toEqual({ marked: 1 });
  });

  it("judges that rule again on the stage under the sailing's lock: one set to Departed while the mark waited holds (Review R1-m11)", async () => {
    // Read as Closed for cargo; a colleague's Departed lands before the mark gets the lock.
    repo.get.mockResolvedValue(sailing({ stage: "closed" }));
    const marked: string[] = [];
    repo.setLoadStates.mockImplementation(async (_s: string, _ids: string[], _c: string, state: string, _by: unknown, judge: (now: object) => void) => {
      judge(sailing({ stage: "departed" }));
      marked.push(state);
      return true;
    });
    await expect(service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "booked", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("This sailing is set to Departed") });
    expect(marked).toEqual([]);
    // Loaded and Short-shipped stay anyone's; Booked a manager's.
    expect(await service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "short_shipped", USER)).toEqual({ marked: 1 });
    expect(await service.setLoadStates(SAILING, ["00000000-0000-4000-8000-0000000000a1"], "booked", MANAGER)).toEqual({ marked: 1 });
    expect(marked).toEqual(["short_shipped", "booked"]);
  });

  it("leaves it to a manager to mark Loaded a Short-shipped shipment with a match once the sailing has left: it was not aboard when the stage was judged (owner's decision, 29 Dec 2026)", async () => {
    const id = "00000000-0000-4000-8000-0000000000a1";
    const ACME = "a0000000-0000-4000-8000-0000000000ac";
    repo.partiesOf.mockResolvedValue([{ sailingId: SAILING, shipmentId: id, jobNumber: "CZLCL1", status: "Booked [IMP]", loadState: "short_shipped", customerId: null, customer: "", shipperId: null, shipper: "", consigneeId: ACME, consignee: "Acme" }]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme", result: "match", screenedAt: "2026-11-20T08:00:00Z" }] });
    repo.setLoadStates.mockImplementation(async (_s: string, _ids: string[], _c: string, _state: string, _by: unknown, judge: (now: object) => void) => (judge(await repo.get()), true));
    repo.get.mockResolvedValue(sailing({ stage: "departed" }));
    await expect(service.setLoadStates(SAILING, [id], "loaded", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("matched in sanctions screening") });
    expect(await service.setLoadStates(SAILING, [id], "loaded", MANAGER)).toEqual({ marked: 1 });
    // Before it leaves, anyone: the match is judged when the stage moves on.
    repo.get.mockResolvedValue(sailing({ stage: "closed" }));
    expect(await service.setLoadStates(SAILING, [id], "loaded", USER)).toEqual({ marked: 1 });
    // The Customer Database does not answer: a manager's word too.
    repo.get.mockResolvedValue(sailing({ stage: "departed" }));
    customers._internalScreeningOf.mockRejectedValueOnce(new Error("down"));
    await expect(service.setLoadStates(SAILING, [id], "loaded", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("could not be read") });
  });

  it("refuses a link to a sailing that has left without the word whether they sailed on it, also when it left while the link waited (Review R1-m5)", async () => {
    const id = "00000000-0000-4000-8000-0000000000a1";
    repo.shipmentsToLink.mockResolvedValue([{ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" }]);
    repo.sailingsOf.mockResolvedValue([]);
    repo.get.mockResolvedValue(sailing({ stage: "departed" }));
    await expect(service.linkShipments(SAILING, [id], USER, "Forgot to link")).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing has left: say whether these shipments sailed on it." });
    expect(repo.link).not.toHaveBeenCalled();
    // Read as Closed for cargo, Departed by the time the link has the lock: refused there, nothing linked.
    repo.get.mockResolvedValue(sailing({ stage: "closed" }));
    repo.link.mockImplementation(async (_s: string, _ids: string[], _c: string, _by: unknown, judge: (n: object) => unknown) => {
      judge(sailing({ stage: "departed" }));
      return "linked";
    });
    await expect(service.linkShipments(SAILING, [id], USER, "Carrier took it late")).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing has left: say whether these shipments sailed on it." });
  });

  it("links to a sailing that has left with the mark given, and to one still open as Booked", async () => {
    const id = "00000000-0000-4000-8000-0000000000a1";
    repo.shipmentsToLink.mockResolvedValue([{ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" }]);
    repo.sailingsOf.mockResolvedValue([]);
    const judged: unknown[] = [];
    let now = sailing({ stage: "departed" });
    repo.get.mockImplementation(async () => now);
    repo.link.mockImplementation(async (_s: string, _ids: string[], _c: string, _by: unknown, judge: (n: object) => unknown) => {
      judged.push(judge(now));
      return "linked";
    });
    await service.linkShipments(SAILING, [id], USER, "Forgot to link", "loaded");
    now = sailing({ stage: "open" });
    await service.linkShipments(SAILING, [id], USER, undefined, "loaded");
    expect(judged).toEqual([{ note: "Forgot to link", loadState: "loaded" }, ""]);
    await expect(service.linkShipments(SAILING, [id], USER, "Late", "booked")).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("linking past the cut-off while the sailing is still Open (Council Outlay 19, K12)", () => {
  const id = "00000000-0000-4000-8000-0000000000a1";
  const notes: unknown[] = [];
  beforeEach(() => {
    notes.length = 0;
    repo.shipmentsToLink.mockResolvedValue([{ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" }]);
    repo.sailingsOf.mockResolvedValue([]);
    const late = sailing({ stage: "open", cutoffDate: "2020-01-02", cutoffTime: "14:00" });
    repo.get.mockResolvedValue(late);
    repo.link.mockImplementation(async (_s: string, _ids: string[], _c: string, _by: unknown, judge: (n: object) => unknown) => {
      notes.push(judge(late));
      return "linked";
    });
  });

  it("asks our people why, and keeps the reason", async () => {
    await expect(service.linkShipments(SAILING, [id], USER)).rejects.toMatchObject({ message: "The cut-off of this sailing has passed: say why the shipment still goes on it." });
    expect(repo.link).not.toHaveBeenCalled();
    await service.linkShipments(SAILING, [id], USER, " Carrier took it late ");
    expect(notes).toEqual(["Carrier took it late"]);
  });

  it("asks nothing of the handling agent, who runs the box", async () => {
    await service.linkShipments(SAILING, [id], { ...USER, role: "agent" });
    expect(notes).toEqual([""]);
  });
});

describe("a link as Loaded to a sailing that has left, with a party that matched in sanctions screening", () => {
  const id = "00000000-0000-4000-8000-0000000000a1";
  const screened = (hits: number, read = true) => vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValueOnce({ read, shipments: [{ shipmentId: id, parties: [], unscreened: 0, hits }] });
  beforeEach(() => {
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockClear();
    repo.shipmentsToLink.mockResolvedValue([{ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" }]);
    repo.sailingsOf.mockResolvedValue([]);
    repo.get.mockResolvedValue(sailing({ stage: "departed" }));
    repo.link.mockImplementation(async (_s: string, _ids: string[], _c: string, _by: unknown, judge: (n: object) => unknown) => (judge(await repo.get()), "linked"));
  });

  it("is a manager's word, as marking it Loaded is: taken off and linked anew does not go round it", async () => {
    screened(2);
    await expect(service.linkShipments(SAILING, [id], USER, "Was aboard", "loaded")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("only managers and admins link it as Loaded") });
    expect(coLoadingPartyScreeningService.ofShipments).toHaveBeenCalledExactlyOnceWith([id], COMPANY);
    screened(0, false);
    await expect(service.linkShipments(SAILING, [id], USER, "Was aboard", "loaded")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("could not be read") });
    expect(await service.linkShipments(SAILING, [id], MANAGER, "Was aboard", "loaded")).toMatchObject({ linked: 1 });
  });

  it("is a manager's word too with a party nobody screened, or dangerous goods nobody named: what would have held the box", async () => {
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValueOnce({ read: true, shipments: [{ shipmentId: id, parties: [], unscreened: 1, hits: 0 }] });
    await expect(service.linkShipments(SAILING, [id], USER, "Was aboard", "loaded")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("never screened") });
    screened(0);
    repo.cargoOfShipments.mockResolvedValueOnce(new Map([[id, { dangerous: "Yes", cargoDimensions: [] }]]));
    await expect(service.linkShipments(SAILING, [id], USER, "Was aboard", "loaded")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("no UN number and class") });
    expect(await service.linkShipments(SAILING, [id], MANAGER, "Was aboard", "loaded")).toMatchObject({ linked: 1 });
  });

  it("is anyone's without a match, as Short-shipped, and before the sailing leaves", async () => {
    screened(0);
    expect(await service.linkShipments(SAILING, [id], USER, "Was aboard", "loaded")).toMatchObject({ linked: 1 });
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockClear();
    expect(await service.linkShipments(SAILING, [id], USER, "Left behind", "short_shipped")).toMatchObject({ linked: 1 });
    expect(coLoadingPartyScreeningService.ofShipments).not.toHaveBeenCalled();
    repo.get.mockResolvedValue(sailing({ stage: "closed" }));
    screened(1);
    expect(await service.linkShipments(SAILING, [id], USER, "Late", "loaded")).toMatchObject({ linked: 1 });
  });
});

describe("the board (Test Council S1-09, S1-13)", () => {
  it("counts the sailings that slipped longer ago than it lists, and names a second open service of a lane", async () => {
    services.list.mockResolvedValue([
      { id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null, sameLaneAs: "Shanghai second box" },
    ]);
    repo.slippedBeforeOfServices.mockResolvedValue([{ serviceId: SERVICE, sailings: 4 }]);
    const board = await service.board(COMPANY);
    expect(repo.comingOfServices).toHaveBeenCalledWith([SERVICE], COMPANY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), true);
    expect(repo.slippedBeforeOfServices).toHaveBeenCalledWith([SERVICE], COMPANY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(board.slippedBefore).toEqual([{ serviceId: SERVICE, sailings: 4 }]);
    expect(board.services).toEqual([{ id: SERVICE, name: "Import from Shanghai", frequency: "weekly", waiting: 0, waitingCbm: 0, waitingKg: 0, sameLaneAs: "Shanghai second box" }]);
  });
});

// The Warehouse column of Linked shipments read with the box (Owl Council 2, T14), not by a second request of the page.
describe("who fills the box, after a customer was renamed", () => {
  const cargo = (id: string, customer: string) => ({ id, jobNumber: id, customer, customerId: ACME, status: "Booked [IMP]", dangerous: "", outOfGauge: "", temperatureControlled: "", pcs: "1", totalWeightTons: "1", totalVolumeCbm: "2", cargoDimensions: [], freightMode: "Sea Freight", loadType: "LCL" });

  beforeEach(() => {
    services.planningVolumePct.mockResolvedValue(85);
    repo.listByService.mockResolvedValue([sailing({ stage: "departed", departureDate: "2026-01-10" })]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [cargo("s1", "Acme Old s.r.o."), cargo("s2", "Acme s.r.o.")]]]));
  });

  it("is one customer, by the name the Customer Database has now", async () => {
    customers._internalCustomerRefs.mockResolvedValue({ customers: [{ id: ACME, companyName: "Acme Holding a.s." }], contacts: [] });
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ customerId: ACME, customer: "Acme Holding a.s.", shipments: 2 }]);
    expect(customers._internalCustomerRefs).toHaveBeenCalledWith({ customerIds: [ACME] });
  });

  it("counts the sailings that left, as the trend does: Departed with no date too; one still to leave only says who is booked", async () => {
    const ahead = "00000000-0000-4000-8000-0000000000f9";
    repo.listByService.mockResolvedValue([sailing({ stage: "departed", departureDate: null, cutoffDate: null, createdAt: new Date("2026-01-05T08:00:00Z") }), sailing({ id: ahead, stage: "open", departureDate: "2099-01-10" })]);
    expect(await service.fillers(SERVICE, COMPANY)).toMatchObject({ sailings: 1, from: "", to: "", customers: [{ shipments: 2, lastDeparture: "", notSeen: true }] });
    expect(repo.boxShipmentsOf).toHaveBeenLastCalledWith([SAILING, ahead], COMPANY);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [cargo("s1", "Acme s.r.o.")]], [ahead, [cargo("s3", "Acme s.r.o.")]]]));
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ shipments: 1, notSeen: false }]);
    // Nor is one whose shipment waits for a box, as after a cancelled sailing.
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [cargo("s1", "Acme s.r.o.")]]]));
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ notSeen: true }]);
    repo.waitingCustomersOf.mockResolvedValueOnce([{ customer: "Acme s.r.o.", customerId: ACME }]);
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ notSeen: false }]);
  });

  it("asks for the companies a name typed by hand reads as, and joins the one that had it before", async () => {
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [cargo("s1", "Acme Holding a.s."), { ...cargo("s2", " ACME  Old s.r.o."), customerId: null }]]]));
    customers._internalCustomerRefs.mockResolvedValue({ customers: [{ id: ACME, companyName: "Acme Holding a.s." }], contacts: [], named: [{ id: ACME, companyName: "Acme Holding a.s.", formerNames: ["Acme Old s.r.o."] }] });
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ customerId: ACME, customer: "Acme Holding a.s.", shipments: 2 }]);
    expect(customers._internalCustomerRefs).toHaveBeenLastCalledWith({ customerIds: [ACME], nameKeys: ["acme old s.r.o."] });
  });

  it("is still one customer while the Customer Database cannot be read", async () => {
    customers._internalCustomerRefs.mockRejectedValue(new Error("down"));
    expect((await service.fillers(SERVICE, COMPANY)).customers).toMatchObject([{ customerId: ACME, customer: "Acme Old s.r.o.", shipments: 2 }]);
  });
});

describe("the box's utilization with where each shipment stands in the warehouse", () => {
  const [A, B] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2"];
  const cargo = (id: string, jobNumber: string) => ({ id, jobNumber, customer: "Alfa", status: "Booked [IMP]", dangerous: "", outOfGauge: "", temperatureControlled: "", pcs: "1", totalWeightTons: "1", totalVolumeCbm: "2", cargoDimensions: [], freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", estimatedArrival: null, estimatedDeparture: null, actualArrival: null, actualDeparture: null, masterJobId: null });
  const received = { shipmentId: A, state: "received", waitingFor: [], movementId: "m-1", ref: "WCZ2026112601", at: "2026-11-26T08:00:00.000Z", shortColli: 0, more: 0, measured: { weighedKg: null, weighedVariancePct: null, weighedFlagged: false, remeasured: null }, storage: null, box: null, stillAtHub: false, payment: "not_asked", collection: "unknown" };

  beforeEach(() => {
    services.planningVolumePct.mockResolvedValue(85);
    repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL00000001"), cargo(B, "CZLCL00000002")]);
  });

  it("carries each linked shipment's state, the tolerance and that the column is shown, for every company, with no switch to read", async () => {
    warehouse._internalWarehouseStates.mockResolvedValue({ states: [received], tolerancePct: 7 });
    const box = await service.utilization(SAILING, COMPANY);
    expect(warehouse._internalWarehouseStates).toHaveBeenCalledWith({ shipmentIds: expect.arrayContaining([A, B]) });
    expect(box).toMatchObject({ warehouseShown: true, tolerancePct: 7 });
    expect(new Map(box.rows.map((r) => [r.shipmentId, r.warehouse]))).toEqual(new Map([[A, received], [B, null]]));
  });

  it("leaves the column out, the box still answered, when the warehouse does not answer", async () => {
    warehouse._internalWarehouseStates.mockRejectedValue(new Error("unavailable"));
    const box = await service.utilization(SAILING, COMPANY);
    expect(box).toMatchObject({ warehouseShown: false, tolerancePct: 5, totals: { shipments: 2 } });
    expect(box.rows.every((r) => !("warehouse" in r))).toBe(true);
    expect(log.warn).toHaveBeenCalledWith(expect.any(Error), expect.stringContaining("the Warehouse column is left out"));
  });
});

describe("Departed waits for the box's container and seal (Council Outlay 18, D12)", () => {
  const filled = { id: SERVICE, name: "Shanghai", closedAt: null, direction: "import", mode: "sea_lcl", handlingAgentId: ACME };
  const agentBox = (sealNumber: string) => ({ masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers: [{ containerNumber: "MSKU6119029", sealNumber, tareKg: null, vgmKg: null }] });
  const depart = (row: object, service_: object) => {
    const now = sailing(row);
    repo.get.mockResolvedValue(now);
    services.requireOpen.mockResolvedValue(service_);
    services.get.mockResolvedValue(service_);
    underLock(now);
    return service.setStage(SAILING, "departed", MANAGER);
  };
  beforeEach(() => {
    onMasterJob.containers = [];
    // The handling agent is a party of the box (Council Outlay 19, C2): screened clear here.
    customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme s.r.o.", result: "clear", screenedAt: new Date().toISOString() }] });
  });

  it("is refused on an import service whose agent fills the box, saying what is missing", async () => {
    await expect(depart({ agentBox: null }, filled)).rejects.toThrow(/Missing: the container number and the seal/);
    await expect(depart({ agentBox: agentBox("") }, filled)).rejects.toThrow(/Missing: the seal of MSKU6119029/);
  });

  it("goes with both from the agent, or both on the Master Job", async () => {
    await expect(depart({ agentBox: agentBox("CZ1") }, filled)).resolves.toBeTruthy();
    onMasterJob.containers = [{ containerNumber: "MSKU6119029", sealNumber: "CZ1" }];
    await expect(depart({ masterJobId: SERVICE, agentBox: null }, filled)).resolves.toBeTruthy();
  });

  it("is not the agent's to give on a service with no agent, and is asked of no box by air", async () => {
    // With no agent the box is our own: it leaves with its number and seal on record (the rule below when they are not).
    await expect(depart({}, { ...filled, handlingAgentId: null })).resolves.toBeTruthy();
    await expect(depart({ agentBox: null }, { ...filled, mode: "air" })).resolves.toBeTruthy();
  });
});

describe("a box we send ourselves leaves with its number, seal and VGM on record, or on a manager's reason (Council Outlay 19, C3)", () => {
  const own = { id: SERVICE, name: "Export to Shanghai", closedAt: null, direction: "export", mode: "sea_lcl", handlingAgentId: null };
  const depart = (row: object, actor: typeof USER, options: object = {}) => {
    const now = sailing(row);
    repo.get.mockResolvedValue(now);
    services.requireOpen.mockResolvedValue(own);
    services.get.mockResolvedValue(own);
    const seen = underLock(now);
    return { seen, done: service.setStage(SAILING, "departed", actor, options) };
  };
  beforeEach(() => {
    onMasterJob.containers = [];
  });

  it("keeps a plain user from letting it leave, saying what is missing", async () => {
    await expect(depart({ agentBox: null }, USER).done).rejects.toMatchObject({ code: "permission_denied", message: "The box has no record of the container number and the seal and the VGM: only a manager sets it to Departed, with the reason." });
  });

  it("asks a manager why, and keeps the reason in the sailing's record", async () => {
    await expect(depart({ agentBox: null }, MANAGER).done).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("say why it goes ahead to Departed") });
    const { seen, done } = depart({ agentBox: null }, MANAGER, { screeningReason: "Seal comes with the carrier's release" });
    await done;
    expect(seen.change?.newNote).toBe("Departed · left without a record of the container number and the seal and the VGM, confirmed: Seal comes with the carrier's release");
  });

  it("asks only for the VGM once the number and the seal are there, and for nothing on an import box", async () => {
    await expect(depart({}, MANAGER).done).rejects.toThrow(/The box has no record of the VGM: say why/);
    const now = sailing();
    repo.get.mockResolvedValue(now);
    services.requireOpen.mockResolvedValue({ ...own, direction: "import" });
    underLock(now);
    await expect(service.setStage(SAILING, "departed", USER)).resolves.toBeTruthy();
  });

  it("is not asked when the box is only closed for cargo", async () => {
    const now = sailing({ stage: "open", agentBox: null });
    repo.get.mockResolvedValue(now);
    services.requireOpen.mockResolvedValue(own);
    underLock(now);
    await expect(service.setStage(SAILING, "closed", USER)).resolves.toBeTruthy();
  });
});

describe("parties nobody screened hold the box as a match does (Council Outlay 19, C1, C2)", () => {
  const party = (more: object) => ({ sailingId: SAILING, shipmentId: "s1", jobNumber: "CZLCL1", status: "Booked [IMP]", customerId: null, customer: "", shipperId: null, shipper: "", consigneeId: null, consignee: "", ...more });
  const clear = { id: ACME, companyName: "Acme s.r.o.", result: "clear", screenedAt: new Date().toISOString() };

  it("keeps a plain user from closing it, and asks a manager why", async () => {
    repo.partiesOf.mockResolvedValue([party({ consigneeId: ACME, consignee: "Acme" })]);
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: "A party on this sailing was not screened, or its screening has run out: only a manager sets it to Closed for cargo, with the reason." });
    await expect(service.setStage(SAILING, "closed", MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
    const seen = underLock(sailing({ stage: "open" }));
    await service.setStage(SAILING, "closed", MANAGER, { screeningReason: "Long-standing customer, screening ordered" });
    expect(seen.change?.newNote).toBe("Closed for cargo · 1 party not screened, confirmed: Long-standing customer, screening ordered");
  });

  it("counts the shipment's agent and customs party, and the service's handling agent", async () => {
    const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const HANDLER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    repo.partiesOf.mockResolvedValue([party({ customerId: ACME, customer: "Acme", agentId: AGENT, agent: "Ningbo Agent Ltd." })]);
    services.get.mockResolvedValue({ id: SERVICE, name: "Import from Shanghai", transitDays: null, hubDays: null, mode: "sea_lcl", direction: "import", inlandWeightKg: null, handlingAgentId: HANDLER });
    customers._internalScreeningOf.mockResolvedValue({ parties: [clear] });
    const read = await service.screening(SAILING, COMPANY);
    expect(read.unscreened).toBe(2);
    expect(read.parties.map((p) => p.roles.join())).toEqual(expect.arrayContaining(["Customer", "Agent", "Handling agent"]));
    expect(customers._internalScreeningOf).toHaveBeenCalledWith({ customerIds: expect.arrayContaining([ACME, AGENT, HANDLER]), withDeleted: true });
  });

  it("lets it go once every party is screened clear", async () => {
    repo.partiesOf.mockResolvedValue([party({ consigneeId: ACME, consignee: "Acme" })]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [clear] });
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).resolves.toBeTruthy();
  });
});

describe("the rules at closing, loading and leaving (Council Outlay 19, C4, C5, C7, C8)", () => {
  const [a, b] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"];
  const shipment = (id: string, jobNumber: string, more: object = {}) => ({
    id, jobNumber, customer: "Acme", status: "Booked [EXP]", loadState: "booked", department: "Sea Freight", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Export", cargoDimensions: [], containers: [], pcs: "1", totalWeightTons: "1", totalVolumeCbm: "2",
    dangerous: "No", outOfGauge: "No", temperatureControlled: "No", mrn: "", customsStatus: "", customsProcedure: "", customsOffice: "", customsDeadline: "", ...more,
  });
  const line = (more: object) => ({ pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: null, stackable: "", adrUn: "", adrClass: "", adrPackingGroup: "", adrLimitedQuantity: false, ...more });
  const party = { sailingId: SAILING, shipmentId: a, jobNumber: "CZ1", status: "Booked [EXP]", customerId: ACME, customer: "Acme", shipperId: null, shipper: "", consigneeId: null, consignee: "" };
  const exportService = { id: SERVICE, name: "Export", serviceName: "ISHA", transitDays: null, hubDays: null, mode: "sea_lcl", direction: "export", inlandWeightKg: null };
  const marksOf = () => repo.setStageRecorded.mock.calls.at(-1)![5] as { loadedWords: string; screeningProof?: string };
  beforeEach(() => {
    services.get.mockResolvedValue(exportService);
    services.requireOpen.mockResolvedValue(exportService);
    repo.setLoadStates.mockResolvedValue(true);
  });

  it("closes with dangerous goods only once their UN number and class are there; a manager says why", async () => {
    repo.boxShipments.mockResolvedValue([shipment(a, "CZ1", { dangerous: "Yes", cargoDimensions: [line({ adrUn: "1263" })] })]);
    underLock(sailing({ stage: "open" }));
    await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: "A dangerous shipment has no UN number and class: only a manager sets it to Closed for cargo, with the reason." });
    await expect(service.setStage(SAILING, "closed", MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
    const seen = underLock(sailing({ stage: "open" }));
    await service.setStage(SAILING, "closed", MANAGER, { screeningReason: "MSDS on its way" });
    expect(seen.change?.newNote).toBe("Closed for cargo · 1 dangerous shipment without UN number and class, confirmed: MSDS on its way");
    repo.boxShipments.mockResolvedValue([shipment(a, "CZ1", { dangerous: "Yes", cargoDimensions: [line({ adrUn: "1263", adrClass: "3" })] })]);
    await expect(service.setStage(SAILING, "closed", USER)).resolves.toBeTruthy();
  });

  it("marks export cargo with no MRN Loaded only with a reason, kept in the record; not asked of one Loaded already, of the agent, nor on import", async () => {
    repo.boxShipments.mockResolvedValue([shipment(a, "CZ1"), shipment(b, "CZ2", { loadState: "loaded" })]);
    await expect(service.setLoadStates(SAILING, [a, b], "loaded", USER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZ1 has no export MRN: say why it is loaded all the same." });
    expect(repo.setLoadStates).not.toHaveBeenCalled();
    await service.setLoadStates(SAILING, [a, b], "loaded", USER, undefined, undefined, "customs system down");
    expect(repo.setLoadStates.mock.calls.at(-1)![8]).toBe("no export MRN on CZ1: customs system down");
    await service.setLoadStates(SAILING, [a], "in_hub", USER);
    await service.setLoadStates(SAILING, [a], "loaded", { ...USER, role: "agent" });
    services.requireOpen.mockResolvedValue({ ...exportService, direction: "import" });
    await service.setLoadStates(SAILING, [a], "loaded", USER);
    expect(repo.setLoadStates.mock.calls.slice(1).map((c) => c[8])).toEqual(["", "", ""]);
  });

  it("asks the same of the rest marked Loaded as it leaves, and keeps how each party stood then", async () => {
    repo.boxShipments.mockResolvedValue([shipment(a, "CZ1")]);
    repo.partiesOf.mockResolvedValue([party]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme s.r.o.", result: "clear", screenedAt: new Date().toISOString() }] });
    underLock(sailing(), 1);
    // A manager: the box has no VGM on record, which holds it before this is asked.
    const leave = { markLoaded: true, unmarkedSeen: 1, departureDate: "2026-11-25", screeningReason: "VGM sent by e-mail" };
    await expect(service.setStage(SAILING, "departed", MANAGER, leave)).rejects.toMatchObject({ code: "failed_precondition", message: "CZ1 has no export MRN: say why it is loaded all the same." });
    await service.setStage(SAILING, "departed", MANAGER, { ...leave, noMrnReason: "promised by the agent" });
    expect(marksOf().loadedWords).toBe("no export MRN on CZ1: promised by the agent");
    expect(marksOf().screeningProof).toMatch(/^Acme s\.r\.o\. \(Customer\): .* \d\d\.\d\d\.\d{4}$/);
  });

  it("lets a shipment with a matched party into a closed box only by a manager; an open one takes it", async () => {
    repo.shipmentsToLink.mockResolvedValue([shipment(a, "CZ1", { serviceName: "ISHA", loadType: "Consolidation" })]);
    repo.sailingsOf.mockResolvedValue([]);
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: true, shipments: [{ shipmentId: a, hits: 1, unscreened: 0, parties: [] }] } as never);
    repo.link.mockImplementation(async (_id: string, _ids: string[], _c: string, _by: unknown, judge: (now: object) => string) => (judge(sailing()), 1));
    await expect(service.linkShipments(SAILING, [a], USER, "Late")).rejects.toMatchObject({ code: "permission_denied", message: "A party on a shipment matched in sanctions screening: only managers and admins put it in a box that is closed for cargo." });
    await expect(service.linkShipments(SAILING, [a], MANAGER, "Late")).resolves.toBeTruthy();
    repo.get.mockResolvedValue(sailing({ stage: "open" }));
    repo.link.mockImplementation(async (_id: string, _ids: string[], _c: string, _by: unknown, judge: (now: object) => string) => (judge(sailing({ stage: "open" })), 1));
    await expect(service.linkShipments(SAILING, [a], USER)).resolves.toBeTruthy();
  });
});
