import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  get: vi.fn(),
  setStageRecorded: vi.fn(),
  setLoadStates: vi.fn(),
  boxShipments: vi.fn(async (): Promise<object[]> => []),
  partiesOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  comingOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  onTheWaterOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  slippedBeforeOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  waitingByKind: vi.fn(async (): Promise<object[]> => []),
  boxShipmentsOf: vi.fn(async () => new Map()),
}));
const services = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), requireOpen: vi.fn(), planningVolumePct: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn() }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: { listByMasterJobIds: vi.fn(async () => []) } }));
vi.mock("../../services/containerParts", () => ({ containerPartsOf: vi.fn(async () => []) }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: { ofSailing: vi.fn(async () => []), weDid: vi.fn(), weChanged: vi.fn(), add: vi.fn(), hearer: vi.fn() } }));
// How long a clear screening counts, the files on a shipment, and the telling of a match (Council Outlay 19, C4-C8): stand-ins.
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { documentTypesByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../services/coLoadingMatchNotice.service", () => ({ coLoadingMatchNoticeService: { nameScreened: vi.fn(async () => undefined), companyScreened: vi.fn(async () => 0) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/coLoadingBoxSeals", () => ({ needsSeals: () => false, masterJobSeals: vi.fn(async () => []), lackingOf: () => "" }));
vi.mock("~encore/clients", () => ({ fx: {}, invoicing: {}, customers }));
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

import type { TypedScreening } from "../../lib/coLoadingScreening";
// Its parties' screening is the party screening service's (its own repository): a stand-in, nothing screened.
vi.mock("../../services/coLoadingPartyScreening.service", () => ({ coLoadingPartyScreeningService: { ofShipments: vi.fn(async () => ({ read: true, shipments: [] })) } }));

import { coLoadingSailingService as service } from "../../services/coLoadingSailing.service";

// Review 2, R2-M1: a hit follows the name, a clear made after a hit counts only on the shipments it was
// recorded with - on the sailing's card, on the board and in the manager's step at Closed for cargo and
// Departed, all of which read the sailing's screening. Against stand-ins for the database (the parties
// and what each shipment's reading takes of a typed name, as the repository's typedOf hands it) and
// the Customer Database. The stage change's turn under the lock is played by the stand-in.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const WEEK48 = "22222222-2222-4222-8222-222222222248";
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const sailing = (more = {}) => ({
  id: WEEK48,
  companyId: COMPANY,
  serviceId: SERVICE,
  vessel: "WEEK 48",
  voyage: "",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  hub: "Praha (CZPRG)",
  containerType: "40' HC",
  containerCount: 1,
  cutoffDate: null as string | null,
  departureDate: "2026-12-01" as string | null,
  stage: "open",
  masterJobId: null,
  overNotified: false,
  createdById: null,
  createdByName: "Jan",
  createdAt: new Date("2026-11-20T08:00:00Z"),
  ...more,
});
const entry = (result: string, at: string, more: Partial<TypedScreening> = {}): TypedScreening => ({ nameKey: "ningbo tools co", result, lists: "EU, UN, OFAC", note: "", by: "eva@ourfuture.biz", at, ...more });
const match20 = entry("match", "2026-11-20T09:00:00.000Z", { note: "OFAC SDN", recordedOn: "CZLCL00000301" });
const clear22 = entry("clear", "2026-11-22T09:00:00.000Z", { note: "Another company of the same name, Yiwu", by: "manager@ourfuture.biz", recordedOn: "CZLCL00000315" });
const house = (jobNumber: string, typed: TypedScreening[]) => ({ sailingId: WEEK48, shipmentId: `s-${jobNumber}`, jobNumber, status: "Booked [IMP]", customerId: null, customer: "", shipperId: null, shipper: "Ningbo Tools Co", consigneeId: null, consignee: "", typed });

const underLock = (now: ReturnType<typeof sailing>) =>
  repo.setStageRecorded.mockImplementation(async (_id: string, _c: string, stage: string, _by: unknown, judge: (s: string, n: number, row: object) => unknown) => {
    judge(now.stage, 0, now);
    return { ...now, stage };
  });

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockResolvedValue(sailing());
  services.get.mockResolvedValue({ id: SERVICE, name: "Import from Shanghai", transitDays: null, hubDays: null, mode: "sea_lcl", inlandWeightKg: null });
  services.requireOpen.mockResolvedValue({ id: SERVICE, serviceName: "ISHA", mode: "sea_lcl" });
  services.list.mockResolvedValue([{ id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null }]);
  customers._internalScreeningOf.mockResolvedValue({ parties: [] });
  repo.partiesOf.mockResolvedValue([]);
});

describe("a manager's clear on WEEK 49 does not clear WEEK 48's match - the review's first scenario", () => {
  // WEEK 48 carries CZLCL…301, the listed company, whose match was recorded on 20 Nov; on 22 Nov a manager cleared WEEK 49's
  // CZLCL…315, another company of the same name. WEEK 48's house reads the name's newest of each result and its own match.
  beforeEach(() => repo.partiesOf.mockResolvedValue([house("CZLCL00000301", [clear22, match20, { ...match20, own: true }])]));

  it("keeps the match on WEEK 48's card", async () => {
    expect(await service.screening(WEEK48, COMPANY)).toMatchObject({ read: true, hits: 1, parties: [{ name: "Ningbo Tools Co", state: "match", recorded: { note: "OFAC SDN" } }] });
  });

  it("keeps the red mark on the board", async () => {
    repo.comingOfServices.mockResolvedValue([sailing()]);
    const board = await service.board(COMPANY);
    expect(board.sailings.find((s) => s.id === WEEK48)?.screening).toEqual({ unscreened: 0, hits: 1 });
  });

  it("still asks for the manager's step to close WEEK 48 for cargo", async () => {
    underLock(sailing());
    await expect(service.setStage(WEEK48, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("matched in sanctions screening") });
  });

  it("lets WEEK 49's own cleared house go without the step", async () => {
    repo.partiesOf.mockResolvedValue([house("CZLCL00000315", [clear22, match20, { ...clear22, own: true }])]);
    expect(await service.screening(WEEK48, COMPANY)).toMatchObject({ hits: 0, unscreened: 0, parties: [{ state: "clear" }] });
    underLock(sailing());
    expect((await service.setStage(WEEK48, "closed", USER)).stage).toBe("closed");
  });
});

describe("a Customer Database company's match on a new house after a manager cleared another sailing's party - the review's second scenario", () => {
  // 2 Nov the listed company matched in the Customer Database; 10 Nov a manager cleared the typed name on WEEK 49 for another
  // company; WEEK 52's new house CZLCL…340 types the name for the listed company itself, with no screening of its own.
  const clear10 = entry("clear", "2026-11-10T09:00:00.000Z", { note: "Another company: Yiwu", recordedOn: "CZLCL00000315" });
  beforeEach(() => {
    repo.partiesOf.mockResolvedValue([house("CZLCL00000340", [clear10])]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [], named: [{ id: "c0000000-0000-4000-8000-00000000000c", companyName: "Ningbo Tools Co", result: "match", screenedAt: "2026-11-02T08:00:00.000Z" }] });
  });

  it("reads the company's match on the card and the board", async () => {
    expect(await service.screening(WEEK48, COMPANY)).toMatchObject({ hits: 1, parties: [{ state: "match", recorded: { company: { name: "Ningbo Tools Co" } } }] });
    repo.comingOfServices.mockResolvedValue([sailing()]);
    expect((await service.board(COMPANY)).sailings.find((s) => s.id === WEEK48)?.screening).toEqual({ unscreened: 0, hits: 1 });
  });

  it("asks for the manager's step before the box closes or leaves", async () => {
    underLock(sailing());
    await expect(service.setStage(WEEK48, "closed", USER)).rejects.toMatchObject({ code: "permission_denied" });
  });
});
