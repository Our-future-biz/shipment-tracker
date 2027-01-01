import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  get: vi.fn(),
  listByService: vi.fn(),
  boxShipments: vi.fn(),
  boxShipmentsOf: vi.fn(),
  setDetailsRecorded: vi.fn(),
  setStageRecorded: vi.fn(),
  shipmentsToLink: vi.fn(),
  sailingsOf: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  move: vi.fn(),
  create: vi.fn(),
  removeJudged: vi.fn(),
  moveMany: vi.fn(),
  waitingByKind: vi.fn(),
  listOfServices: vi.fn(),
  unlinkMany: vi.fn(),
  lastOffOf: vi.fn(async (): Promise<unknown> => null), sailingOfShipment: vi.fn(),
  comingOfServices: vi.fn(),
  rememberLinked: vi.fn(),
  setOverNotified: vi.fn(),
  claimOverNotice: vi.fn(),
  dropDeletedShipment: vi.fn(),
  onTheWaterOfServices: vi.fn(async (): Promise<object[]> => []),
  peopleOf: vi.fn(),
  setLoadStates: vi.fn(),
  claimDangerousNotice: vi.fn(),
  unclaimDangerousNotice: vi.fn(),
  dangerousToldAt: vi.fn(async (..._args: unknown[]): Promise<Date | null> => null),
  partiesOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  departedBetween: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  // Review money: the sailings that left with no departure date (minor 8), the Master Jobs that are other sailings' own
  // (minor 1), and the boxes' counted shipments the trend reads before any money (minor 6).
  leftWithoutDate: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  // The sailings with no departure date never set to Departed, whose shipments carry a date in the month (CO31-2322).
  notDepartedWithDates: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  // Their record's stage changes: the day such a sailing was set to Departed (Review 2 money M3).
  stageChangesOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  // The earlier months' departures a month's list looks back into, and how many are older (Review money M3).
  departedBefore: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
  countDepartedBefore: vi.fn(async (..._args: unknown[]): Promise<number> => 0),
  masterJobsOfSailings: vi.fn(async (..._args: unknown[]): Promise<Set<string>> => new Set()),
  countedShipmentsOf: vi.fn(async (..._args: unknown[]): Promise<Map<string, number>> => new Map()),
  // The board counts the sailings that slipped longer ago than it lists (Test Council S1-09).
  slippedBeforeOfServices: vi.fn(async (..._args: unknown[]): Promise<object[]> => []),
}));
const meanwhile = vi.hoisted(() => {
  class SailingChangedMeanwhile extends Error {
    constructor(
      readonly by: string,
      readonly fields: string[] = [],
    ) {
      super("the sailing was changed meanwhile");
    }
  }
  return { SailingChangedMeanwhile };
});
const boxCosts = vi.hoisted(() => {
  class BoxCostsChangedMeanwhile extends Error {
    constructor(readonly by: string) {
      super("box costs changed meanwhile");
    }
  }
  return {
    BoxCostsChangedMeanwhile,
    // invoicesInOf / setInvoicesIn: a manager's "All invoices are in" of a box cost (Review 2 money M2).
    repo: { list: vi.fn(), listOf: vi.fn(), save: vi.fn(), changes: vi.fn(), costedContainers: vi.fn(), lapseInvoicesIn: vi.fn(async (..._args: unknown[]): Promise<void> => {}), invoicesInOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []), setInvoicesIn: vi.fn(), setChecked: vi.fn() },
  };
});
const told = vi.hoisted(() => ({ log: { departureChangesOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []), noticeLinksOf: vi.fn(async (..._args: unknown[]): Promise<object[]> => []) }, notices: { ofKind: vi.fn(async (..._args: unknown[]): Promise<object[]> => []) } }));
const chat = vi.hoisted(() => ({ users: vi.fn(async () => [] as { id: string; email: string; displayName: string }[]), usersWithRoles: vi.fn(async () => [] as { id: string; email: string; displayName: string; role: string }[]), post: vi.fn(), messages: [] as string[], history: vi.fn(async (..._args: unknown[]): Promise<object[]> => []) }));
const services = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), requireOpen: vi.fn(), planningVolumePct: vi.fn(), money: vi.fn(), minimums: vi.fn(), setInlandWeight: vi.fn(), saveSettings: vi.fn() }));
const fx = vi.hoisted(() => ({ fxRatesOn: vi.fn() }));
const invoicing = vi.hoisted(() => ({ _internalCoLoadingMoney: vi.fn(), _internalCoLoadingMasterJobLines: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn(async (..._args: unknown[]): Promise<{ parties: object[] }> => ({ parties: [] })) }));
const names = vi.hoisted(() => ({ userNameOf: vi.fn() }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: { listByMasterJobIds: vi.fn(async () => []) } }));
vi.mock("../../services/containerParts", () => ({ containerPartsOf: vi.fn(async () => []) }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: { ofSailing: vi.fn(async () => []), weDid: vi.fn(), weChanged: vi.fn(), add: vi.fn(), hearer: vi.fn() } }));
// How long a clear screening counts, the files on a shipment, and the telling of a match (Council Outlay 19, C4-C8): stand-ins.
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { documentTypesByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../services/coLoadingMatchNotice.service", () => ({ coLoadingMatchNoticeService: { nameScreened: vi.fn(async () => undefined), companyScreened: vi.fn(async () => 0) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/coLoadingBoxSeals", () => ({ needsSeals: () => false, masterJobSeals: vi.fn(async () => []), lackingOf: () => "", needsVgm: () => false, vgmOnRecord: async () => true, ownBoxLacking: () => "", ownBoxLackingOf: async () => "" }));
vi.mock("~encore/clients", () => ({ fx, invoicing, customers }));
vi.mock("../../lib/userName", () => names);
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: { waitingOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { cancelledOf: async () => [], restsSaidFor: async () => [], getKept: (...of: unknown[]) => (repo as Record<string, (...a: unknown[]) => unknown>).get!(...of), ...repo }, SailingChangedMeanwhile: meanwhile.SailingChangedMeanwhile }));
// A cargo change that takes a box over is told in the shipment's chat: the users and the chat are stand-ins.
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: chat.users, companyUsersWithRoles: chat.usersWithRoles }));
vi.mock("../../repositories/coLoadingFillerCall.repository", () => ({ coLoadingFillerCallRepository: { latestOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: told.log }));
const toPutRight = vi.hoisted(() => ({ openOf: vi.fn(async (..._args: unknown[]) => new Map<string, number>()) }));
vi.mock("../../repositories/coLoadingTodo.repository", () => ({ coLoadingTodoRepository: toPutRight }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({
  // Every kind in one read (ofKinds), from what a test says of each.
  shipmentCustomerNoticeRepository: { ofKind: told.notices.ofKind, ofKinds: async (ids: string[], kinds: string[], c: string) => (await Promise.all(kinds.map(async (kind) => (await told.notices.ofKind(ids, kind, c)).map((n) => ({ kind, ...n }))))).flat() },
}));
vi.mock("../../repositories/shipmentComment.repository", () => ({
  shipmentCommentRepository: {
    createForCompany: chat.post,
    createUnless: async (company: string, comment: { message: string }, _since: Date, said: (messages: string[]) => boolean) => {
      if (said(chat.messages)) return false;
      await chat.post(company, comment);
      return true;
    },
  },
}));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: { listByShipmentId: chat.history } }));
vi.mock("../../repositories/coLoadingBoxCost.repository", () => ({ coLoadingBoxCostRepository: boxCosts.repo, BoxCostsChangedMeanwhile: boxCosts.BoxCostsChangedMeanwhile }));
vi.mock("../../services/coLoadingToday", () => ({ inHubOf: vi.fn(async () => new Map()), checklistsOf: vi.fn(async () => null), agentWaitingOf: vi.fn(async () => null) }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
// A change no person made is written in a chat as the company's service identity.
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));

import { APIError } from "../../../../lib/tests/encoreApi.stub";
// Its parties' screening is the party screening service's (its own repository): a stand-in, nothing screened.
vi.mock("../../services/coLoadingPartyScreening.service", () => ({ coLoadingPartyScreeningService: { ofShipments: vi.fn(async () => ({ read: true, shipments: [] })) } }));

import { coLoadingSailingService as service } from "../../services/coLoadingSailing.service";
import { coLoadingPartyScreeningService } from "../../services/coLoadingPartyScreening.service";

// The promises of a sailing's Earnings (Council Review 7, K18), against stand-ins for the database
// and the other services: who is asked what, what a failed read looks like, who may change what,
// and that the list's batch gives the figures of the sailing's own page. The arithmetic itself is
// tests/coLoadingEarnings.test.ts and tests/coLoadingBoxCosts.test.ts.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const SAILING = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const MANAGER = { userID: "u-manager", companyID: COMPANY, role: "manager" };
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };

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
  departureDate: null as string | null,
  stage: "open",
  overNotified: false,
  createdById: "u-maker" as string | null,
  createdByName: "Jan",
  createdAt: new Date("2026-11-23T08:00:00Z"),
  ...more,
});
let n = 0;
const shipment = (more = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  jobNumber: `CZLCL${String(n).padStart(8, "0")}`,
  customer: "Alfa s.r.o.",
  status: "Booked [IMP]",
  dangerous: "",
  outOfGauge: "",
  temperatureControlled: "",
  pcs: "1",
  totalWeightTons: "1",
  totalVolumeCbm: "2",
  cargoDimensions: [],
  freightMode: "Sea Freight",
  loadType: "Consolidation",
  tradeDirection: "Import",
  estimatedArrival: "2026-12-20",
  estimatedDeparture: "2026-11-20",
  actualArrival: null,
  actualDeparture: null,
  department: "Sea Import",
  plannedDeliveryDate: null,
  actualDeliveryDate: null,
  masterJobId: null as string | null,
  ...more,
});
const money = (shipmentId: string, sellingCzk: number) => ({
  shipmentId,
  sellingCzk,
  invoicedCzk: 0,
  inlandCzk: 0,
  otherCzk: 0,
  ownBoxCzk: 0,
  masterJobCzk: 0,
  sellingLines: 1,
  untickedLines: 0,
  unrecognisedLines: 0,
  handRoadLines: 0,
  missingCurrencies: [],
  eurRate: 25,
});
const cost = (kind: string, amount: string | null, currency = "EUR", more = {}) => ({ sailingId: SAILING, containerNo: 1, kind, amount, currency, note: "", updatedByName: "Eva", ...more });
const rates = (more = {}) => ({ date: "2026-11-23", fixingDate: "2026-11-23", provisional: false, missing: false, roePct: 0, rates: [{ currency: "EUR", rate: 25 }, { currency: "USD", rate: 20 }], retired: [], ...more });

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockResolvedValue(sailing());
  repo.boxShipments.mockResolvedValue([]);
  boxCosts.repo.list.mockResolvedValue([]);
  boxCosts.repo.costedContainers.mockResolvedValue([]);
  services.get.mockResolvedValue({ id: SERVICE, mode: "sea_lcl", inlandWeightKg: null, serviceName: "ISHA", closedAt: null });
  services.money.mockResolvedValue({ defaultBoxCosts: null, minEarningPerWm: null });
  services.minimums.mockResolvedValue(new Map());
  services.requireOpen.mockResolvedValue({ id: SERVICE, mode: "sea_lcl", inlandWeightKg: null, serviceName: "ISHA", closedAt: null });
  services.planningVolumePct.mockResolvedValue(85);
  fx.fxRatesOn.mockResolvedValue(rates());
  names.userNameOf.mockResolvedValue("Jana Nová");
  invoicing._internalCoLoadingMoney.mockImplementation(async ({ jobs }: { jobs: { shipmentId: string }[] }) => ({ items: jobs.map((j) => money(j.shipmentId, 50000)) }));
  invoicing._internalCoLoadingMasterJobLines.mockImplementation(async ({ masterJobs }: { masterJobs: { masterJobId: string }[] }) => ({ masterJobs: masterJobs.map((m) => ({ masterJobId: m.masterJobId, lines: [] })) }));
});

describe("a sailing's earnings, read", () => {
  it("ask Invoicing once, with each shipment's dates and trade direction", async () => {
    const a = shipment();
    repo.boxShipments.mockResolvedValue([a]);
    const e = await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMoney).toHaveBeenCalledTimes(1);
    expect(invoicing._internalCoLoadingMoney).toHaveBeenCalledWith({
      jobs: [{ shipmentId: a.id, tradeDirection: "Import", estimatedArrival: "2026-12-20", estimatedDeparture: "2026-11-20", actualArrival: null, actualDeparture: null, department: "Sea Import", plannedDeliveryDate: null, actualDeliveryDate: null }],
    });
    expect(e.totals.selling).toEqual({ czk: 50000, eur: 2000 });
  });

  it("leave selling that passes a master job's cost on out of the revenue, and name it (Owl Council 2, F2)", async () => {
    const a = shipment();
    repo.boxShipments.mockResolvedValue([a]);
    invoicing._internalCoLoadingMoney.mockResolvedValue({ items: [{ ...money(a.id, 50000), masterJobCzk: 20000, passedOnCzk: 20000 }] });
    const e = await service.earnings(SAILING, COMPANY);
    expect(e.totals.selling).toEqual({ czk: 50000, eur: 2000 });
    expect(e.totals.passedOn).toEqual({ czk: 20000, eur: 800 });
    expect(e.totals.masterJob).toEqual({ czk: 20000, eur: 800 });
  });

  // Test Council S2-05: this test used to read a container as confirmed once any one of its costs was set by a person.
  // Each cost is judged by itself now: a person's change of the ocean freight leaves the other defaults unconfirmed.
  it("name each cost that is still the service's default: nobody confirmed it (Owl Council 2, F9; Test Council S2-05)", async () => {
    repo.get.mockResolvedValue(sailing({ containerCount: 2 }));
    const line = (containerNo: number, kind: string, updatedById: string | null) => ({ containerNo, kind, amount: "1000.00", currency: "CZK", note: "Service default", updatedById });
    boxCosts.repo.list.mockResolvedValue([
      line(1, "origin", null),
      line(1, "ocean", "u-manager"),
      line(1, "destination", null),
      line(2, "ocean", "u-manager"),
      // A container the sailing no longer has.
      line(3, "ocean", null),
      { ...line(2, "origin", null), amount: null },
    ]);
    const e = await service.earnings(SAILING, COMPANY);
    expect(e.unconfirmedLines).toEqual([
      { containerNo: 1, kind: "origin" },
      { containerNo: 1, kind: "destination" },
    ]);
    expect(e.unconfirmedContainers).toEqual([1]);
    expect(boxCosts.repo.costedContainers).not.toHaveBeenCalled();
    boxCosts.repo.list.mockResolvedValue([line(1, "origin", "u-1"), line(1, "ocean", "u-1"), line(1, "destination", "u-1")]);
    expect(await service.earnings(SAILING, COMPANY)).toMatchObject({ unconfirmedContainers: [], unconfirmedLines: [] });
  });

  it("read what of the box is invoiced from the sailing's Master Job's own lines, with its service's direction and mode (Test Council S2-01, S2-03)", async () => {
    const a = shipment({ masterJobId: "mj-9" });
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    repo.boxShipments.mockResolvedValue([a]);
    services.get.mockResolvedValue({ id: SERVICE, mode: "sea_lcl", direction: "import", inlandWeightKg: null, serviceName: "ISHA", closedAt: null });
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "2000.00", "EUR", { updatedById: "u-1" })]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines: [{ kind: "ocean", booked: true, currency: "EUR", amount: 2100 }] }] });
    invoicing._internalCoLoadingMoney.mockResolvedValue({ items: [{ ...money(a.id, 50000), ownBoxLines: [{ kind: "ocean", booked: false, currency: "EUR", amount: 1700 }] }] });
    const e = await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMasterJobLines).toHaveBeenCalledWith({ masterJobs: [{ masterJobId: "mj-1", direction: "import", mode: "sea_lcl" }] });
    expect(e.booked).toMatchObject({ read: true, masterJobId: "mj-1" });
    expect(e.booked!.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "EUR", amount: 2100 }], alsoOwn: [{ currency: "EUR", amount: 1700 }], variance: { czk: 2500, eur: 100 } });
  });

  it("read the Master Job all its shipments are in when the sailing has none linked, and none while they are in several", async () => {
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "mj-2" }), shipment({ masterJobId: "mj-2" }), shipment({ masterJobId: "mj-3", status: "Cancelled Shipment" })]);
    expect((await service.earnings(SAILING, COMPANY)).booked).toMatchObject({ read: true, masterJobId: "mj-2", masterJobLeftOut: null });
    // Asked whether it is another sailing's own: the counted shipments' Master Jobs only.
    expect(repo.masterJobsOfSailings).toHaveBeenCalledWith(["mj-2"], COMPANY);
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "mj-2" }), shipment({ masterJobId: "mj-3" })]);
    invoicing._internalCoLoadingMasterJobLines.mockClear();
    expect((await service.earnings(SAILING, COMPANY)).booked).toMatchObject({ read: true, masterJobId: null, masterJobLeftOut: "not_all" });
    expect(invoicing._internalCoLoadingMasterJobLines).not.toHaveBeenCalled();
  });

  it("read the box's invoices of what sails in it only: a Short-shipped shipment's own freight lines and its Master Job say nothing of it (owner, 31 Dec 2026)", async () => {
    const [a, b] = [shipment({ masterJobId: "mj-2" }), shipment({ masterJobId: "mj-3", loadState: "short_shipped" })];
    repo.boxShipments.mockResolvedValue([a, b]);
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "2000.00", "EUR", { updatedById: "u-1" })]);
    const line = (booked: boolean) => ({ kind: "ocean", booked, currency: "EUR", amount: 1900 });
    invoicing._internalCoLoadingMoney.mockResolvedValue({ items: [money(a.id, 50000), { ...money(b.id, 50000), ownBoxLines: [line(true), line(false)] }] });
    const e = await service.earnings(SAILING, COMPANY);
    // The other shipments' Master Job is the box's though the one left behind is on another.
    expect(repo.masterJobsOfSailings).toHaveBeenCalledWith(["mj-2"], COMPANY);
    expect(e.booked).toMatchObject({ read: true, masterJobId: "mj-2", masterJobLeftOut: null });
    // Not invoiced by its line, nor taken off by its estimate: the whole box cost is to accrue.
    expect(e.booked!.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "not_invoiced", booked: [], onExpected: [], toAccrue: [{ currency: "EUR", amount: 2000 }] });
    // In the box again, its invoice counts again.
    repo.boxShipments.mockResolvedValue([shipment({ id: a.id }), shipment({ id: b.id, loadState: "loaded" })]);
    expect((await service.earnings(SAILING, COMPANY)).booked!.costs.find((c) => c.kind === "ocean")).toMatchObject({ booked: [{ currency: "EUR", amount: 1900 }] });
  });

  it("still read the Master Job when every shipment was left behind: the box is invoiced all the same", async () => {
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "mj-2", loadState: "short_shipped" })]);
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "2000.00", "EUR", { updatedById: "u-1" })]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-2", lines: [{ kind: "ocean", booked: true, currency: "EUR", amount: 2000 }] }] });
    const e = await service.earnings(SAILING, COMPANY);
    expect(e.booked).toMatchObject({ read: true, masterJobId: "mj-2" });
    expect(e.booked!.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", toAccrue: [] });
  });

  it("never read another sailing's Master Job as this box's, and say so (Review money minor 1)", async () => {
    // A house rolled on from WEEK 48 still on WEEK 48's Master Job: its invoices are WEEK 48's, not this box's.
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "mj-48" })]);
    repo.masterJobsOfSailings.mockResolvedValueOnce(new Set(["mj-48"]));
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "2000.00", "EUR", { updatedById: "u-1" })]);
    const e = await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMasterJobLines).not.toHaveBeenCalled();
    expect(e.booked).toMatchObject({ read: true, masterJobId: null, masterJobLeftOut: "other_sailing" });
    expect(e.booked!.totals.toAccrue).toEqual({ czk: 50000, eur: 2000 });
    // A sailing with a Master Job of its own asks nobody whose the others are.
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    repo.masterJobsOfSailings.mockClear();
    await service.earnings(SAILING, COMPANY);
    expect(repo.masterJobsOfSailings).not.toHaveBeenCalled();
  });

  it("send each shipment's sailing's service's direction for its own box lines, beside its own trade direction for its rates (Review money minor 15)", async () => {
    const a = shipment({ tradeDirection: "" });
    repo.boxShipments.mockResolvedValue([a]);
    services.get.mockResolvedValue({ id: SERVICE, mode: "sea_lcl", direction: "import", inlandWeightKg: null, serviceName: "ISHA", closedAt: null });
    await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMoney).toHaveBeenCalledWith({
      jobs: [{ shipmentId: a.id, tradeDirection: "", estimatedArrival: "2026-12-20", estimatedDeparture: "2026-11-20", actualArrival: null, actualDeparture: null, department: "Sea Import", plannedDeliveryDate: null, actualDeliveryDate: null, boxDirection: "import" }],
    });
  });

  it("judge nothing of the box when the Master Job's lines cannot be read: never 0 as a fact", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    invoicing._internalCoLoadingMasterJobLines.mockRejectedValue(new Error("down"));
    expect((await service.earnings(SAILING, COMPANY)).booked).toMatchObject({ read: false, costs: [] });
  });

  it("ask nobody for money when no shipment is linked", async () => {
    const e = await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMoney).not.toHaveBeenCalled();
    expect(e).toMatchObject({ moneyKnown: true, rows: [] });
  });

  it("say the money is not known when Invoicing fails: never 0 as a fact", async () => {
    repo.boxShipments.mockResolvedValue([shipment()]);
    invoicing._internalCoLoadingMoney.mockRejectedValue(new Error("down"));
    const e = await service.earnings(SAILING, COMPANY);
    expect(e.moneyKnown).toBe(false);
    expect(e.complete).toBe(false);
    expect(e.rows[0]!.moneyKnown).toBe(false);
  });

  it("read 500 shipments' money at a time", async () => {
    repo.boxShipments.mockResolvedValue(Array.from({ length: 501 }, () => shipment()));
    const e = await service.earnings(SAILING, COMPANY);
    expect(invoicing._internalCoLoadingMoney.mock.calls.map((c) => c[0].jobs.length)).toEqual([500, 1]);
    expect(e.rows.every((r) => r.moneyKnown)).toBe(true);
  });

  it("mark a shipment a master job holds", async () => {
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "m1" })]);
    expect((await service.earnings(SAILING, COMPANY)).rows[0]!.inMasterJob).toBe(true);
  });

  it("ask for no rates while no box cost is set", async () => {
    boxCosts.repo.list.mockResolvedValue([cost("ocean", null)]);
    const e = await service.earnings(SAILING, COMPANY);
    expect(fx.fxRatesOn).not.toHaveBeenCalled();
    expect(e.boxCosts.set).toBe(false);
  });

  it("read the rates for an invoice in another currency too, so the box is judged as on the month-end list; for CZK alone they are not asked (CO31-2510)", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1", departureDate: "2026-11-20" }));
    const lines = (currency: string) => ({ masterJobs: [{ masterJobId: "mj-1", lines: [{ kind: "ocean", booked: true, currency, amount: 1000 }] }] });
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue(lines("USD"));
    const e = await service.earnings(SAILING, COMPANY);
    expect(fx.fxRatesOn).toHaveBeenCalledWith({ date: "2026-11-20" });
    expect(e.boxCosts.set).toBe(false);
    expect(e.booked).toMatchObject({ missingCurrencies: [], totals: { booked: { czk: 20000, eur: 800 } } });
    fx.fxRatesOn.mockClear();
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue(lines("CZK"));
    expect((await service.earnings(SAILING, COMPANY)).booked!.totals.booked.czk).toBe(1000);
    expect(fx.fxRatesOn).not.toHaveBeenCalled();
  });

  it("value the box costs at the latest rates, provisional, while the sailing has no departure date", async () => {
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "1000.00", "USD")]);
    const e = await service.earnings(SAILING, COMPANY);
    expect(fx.fxRatesOn).toHaveBeenCalledWith({});
    expect(e.boxCosts).toMatchObject({ total: { czk: 20000, eur: 800 }, departureDate: null, rateProvisional: true });
  });

  it("value them at the rates of the departure date, fixed once that day's rates are out", async () => {
    repo.get.mockResolvedValue(sailing({ departureDate: "2026-11-20" }));
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "1000.00", "USD")]);
    fx.fxRatesOn.mockResolvedValue(rates({ date: "2026-11-20", fixingDate: "2026-11-20" }));
    const e = await service.earnings(SAILING, COMPANY);
    expect(fx.fxRatesOn).toHaveBeenCalledWith({ date: "2026-11-20" });
    expect(e.boxCosts).toMatchObject({ rateDate: "2026-11-20", rateProvisional: false });
  });

  it("stay provisional while that day's rates may still change, or a fixing that should be stored is missing", async () => {
    repo.get.mockResolvedValue(sailing({ departureDate: "2026-12-20" }));
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "1000.00", "USD")]);
    fx.fxRatesOn.mockResolvedValue(rates({ provisional: true }));
    expect((await service.earnings(SAILING, COMPANY)).boxCosts.rateProvisional).toBe(true);
    fx.fxRatesOn.mockResolvedValue(rates({ missing: true }));
    expect((await service.earnings(SAILING, COMPANY)).boxCosts.rateProvisional).toBe(true);
  });

  it("value only CZK and name the other currencies when the rates cannot be read", async () => {
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "1000.00", "USD"), cost("destination", "6000.00", "CZK")]);
    fx.fxRatesOn.mockRejectedValue(new Error("down"));
    const e = await service.earnings(SAILING, COMPANY);
    expect(e.boxCosts.total).toEqual({ czk: 6000, eur: null });
    expect(e.boxCosts.missingCurrencies).toEqual(["USD"]);
    expect(e.complete).toBe(false);
  });
});

describe("the profit of a service's sailings, read together", () => {
  it("is one read of the cargo, one of the box costs, one call for the money and one for the rates of each departure date", async () => {
    const [a, b, c] = [shipment(), shipment(), shipment()];
    const third = "44444444-4444-4444-8444-444444444444";
    repo.listByService.mockResolvedValue([sailing({ departureDate: "2026-11-20" }), sailing({ id: OTHER, departureDate: "2026-11-20" }), sailing({ id: third })]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [a]], [OTHER, [b]], [third, [c]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "1000.00", "USD"), cost("ocean", "500.00", "EUR", { sailingId: OTHER })]);
    const profits = await service.profits(SERVICE, COMPANY);
    expect(repo.boxShipmentsOf).toHaveBeenCalledTimes(1);
    expect(repo.boxShipmentsOf).toHaveBeenCalledWith([SAILING, OTHER, third], COMPANY);
    expect(boxCosts.repo.listOf).toHaveBeenCalledTimes(1);
    expect(invoicing._internalCoLoadingMoney).toHaveBeenCalledTimes(1);
    // Two sailings with costs share one departure date: one read of its rates; the third has no cost set, so none.
    expect(fx.fxRatesOn).toHaveBeenCalledTimes(1);
    expect(fx.fxRatesOn).toHaveBeenCalledWith({ date: "2026-11-20" });
    expect(profits.map((p) => [p.sailingId, p.boxCostsSet, p.profit])).toEqual([
      [SAILING, true, { czk: 30000, eur: 1200 }],
      [OTHER, true, { czk: 37500, eur: 1500 }],
      [third, false, null],
    ]);
  });

  it("gives each sailing the figures of its own Earnings tab", async () => {
    const a = shipment();
    repo.listByService.mockResolvedValue([sailing({ departureDate: "2026-11-20" })]);
    repo.get.mockResolvedValue(sailing({ departureDate: "2026-11-20" }));
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [a]]]));
    repo.boxShipments.mockResolvedValue([a]);
    const stored = [cost("origin", "0.00"), cost("ocean", "1000.00", "USD"), cost("destination", "6000.00", "CZK")];
    boxCosts.repo.listOf.mockResolvedValue(stored);
    boxCosts.repo.list.mockResolvedValue(stored);
    const [fromList] = await service.profits(SERVICE, COMPANY);
    const own = await service.earnings(SAILING, COMPANY);
    expect(fromList).toMatchObject({ profit: own.totals.profit, marginPct: own.totals.marginPct, complete: own.complete, boxCostsComplete: true });
    expect(own.totals.profit).toEqual({ czk: 24000, eur: 960 });
  });

  it("says the money is not known for every sailing when Invoicing fails, and is empty for a service with no sailings", async () => {
    repo.listByService.mockResolvedValue([sailing()]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment()]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "1000.00")]);
    invoicing._internalCoLoadingMoney.mockRejectedValue(new Error("down"));
    expect(await service.profits(SERVICE, COMPANY)).toMatchObject([{ moneyKnown: false, profit: null }]);
    repo.listByService.mockResolvedValue([]);
    expect(await service.profits(SERVICE, COMPANY)).toEqual([]);
  });
});

describe("setting a container's box costs", () => {
  const lines = [{ kind: "ocean", amount: 1000, currency: "usd", note: " MSC " }];
  const shown = [{ kind: "ocean", amount: null, currency: "EUR", note: "" }];

  it("is allowed on a closed service: nobody asks whether it is open", async () => {
    services.get.mockResolvedValue({ id: SERVICE, mode: "sea_lcl", closedAt: new Date() });
    services.requireOpen.mockRejectedValue(new Error("closed"));
    await service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER);
    expect(services.requireOpen).not.toHaveBeenCalled();
    expect(boxCosts.repo.save).toHaveBeenCalledTimes(1);
  });

  it("hands over the checked costs, what the dialog showed and who saves", async () => {
    await service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER);
    const [sailingId, companyId, containerNo, next, expected, by] = boxCosts.repo.save.mock.calls[0]!;
    expect([sailingId, companyId, containerNo]).toEqual([SAILING, COMPANY, 1]);
    expect(next).toEqual([
      { kind: "origin", amount: null, currency: "EUR", note: "" },
      { kind: "ocean", amount: 1000, currency: "USD", note: "MSC" },
      { kind: "destination", amount: null, currency: "EUR", note: "" },
    ]);
    expect(expected).toBe(shown);
    expect(by).toEqual({ id: "u-manager", name: "Jana Nová" });
    // A plain save confirms only what it changes (Test Council S2-05).
    expect(boxCosts.repo.save.mock.calls[0]![6]).toBe(false);
  });

  it("hands \"Confirm as they are\" on, so the defaults sent unchanged are written with the person's name (Test Council S2-05)", async () => {
    await service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER, true);
    expect(boxCosts.repo.save.mock.calls[0]![6]).toBe(true);
  });

  it("asks why a figure changes once the sailing has left, judged on its stage under the lock, and hands the reason on (owner's decision, 29 Dec 2026)", async () => {
    let stage = "closed";
    const changed = [{ old: { kind: "ocean", amount: 900, currency: "USD", note: "" }, next: { kind: "ocean", amount: 1000, currency: "USD", note: "" } }];
    boxCosts.repo.save.mockImplementation(async (...args: unknown[]) => (args[8] as (stage: string, changed: object[]) => void)(stage, changed));
    await service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER);
    stage = "departed";
    await expect(service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER, false, "  ")).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has left: say why its box costs change." });
    await service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER, false, " Carrier's final invoice ");
    expect(boxCosts.repo.save.mock.calls.at(-1)![7]).toBe("Carrier's final invoice");
  });

  it("is refused, judged under the lock, when a cost with an amount is left out of what was sent (CO31-2262)", async () => {
    const changed = [{ old: { kind: "origin", amount: 100, currency: "EUR", note: "" }, next: { kind: "origin", amount: null, currency: "EUR", note: "" } }];
    boxCosts.repo.save.mockImplementation(async (...args: unknown[]) => (args[8] as (stage: string, changed: object[]) => void)("open", changed));
    await expect(service.saveBoxCosts(SAILING, 1, lines, null, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Origin Costs has an amount and was left out. Nothing was saved") });
    await service.saveBoxCosts(SAILING, 1, [...lines, { kind: "origin", amount: null, currency: "EUR", note: "" }], null, MANAGER);
  });

  it("marks a change the service's default wrote, and no other (CO31-2214)", async () => {
    const change = (more = {}) => ({ id: "c", containerNo: 1, kind: "ocean", oldAmount: null, oldCurrency: "EUR", oldNote: "", newAmount: "1000.00", newCurrency: "EUR", newNote: "", reason: "", changedById: null as string | null, changedByName: "Service default", changedAt: new Date("2026-11-25T09:00:00Z"), ...more });
    boxCosts.repo.changes.mockResolvedValueOnce([change(), change({ changedById: "u-1", changedByName: "Eva" }), change({ changedByName: "" })]);
    const list = await service.boxCostChanges(SAILING, COMPANY);
    expect(list.map((c) => c.serviceDefault)).toEqual([true, undefined, undefined]);
  });

  it("is refused for a container the sailing does not have, and for a wrong amount: nothing is written", async () => {
    await expect(service.saveBoxCosts(SAILING, 2, lines, shown, MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.saveBoxCosts(SAILING, 1, [{ kind: "ocean", amount: -1, currency: "EUR", note: "" }], shown, MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(boxCosts.repo.save).not.toHaveBeenCalled();
  });

  it("is refused, naming who, when somebody changed the costs since the dialog opened", async () => {
    boxCosts.repo.save.mockRejectedValue(new boxCosts.BoxCostsChangedMeanwhile("Eva Malá"));
    await expect(service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "These costs were changed meanwhile by Eva Malá. Nothing was saved: the dialog now shows what is stored, with your changes kept - check them and save again.",
    });
  });

  it("is not found for a sailing of another company", async () => {
    repo.get.mockResolvedValue(null);
    await expect(service.saveBoxCosts(SAILING, 1, lines, shown, MANAGER)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.get).toHaveBeenCalledWith(SAILING, COMPANY);
  });
});

// Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager's "All invoices are in" of a box cost.
describe("a manager's \"All invoices are in\" of a box cost (Review 2 money M2)", () => {
  // One container: Ocean Freight estimated at 1,850 USD, its carrier's only invoice 1,300 USD - 550 USD short.
  const record = (more = {}) => ({ id: "t1", sailingId: SAILING, costKind: "ocean", lapsedAt: null, invoiced: [{ currency: "USD", amount: 1300 }], confirmedById: "u-manager", confirmedByName: "Jana Nová", confirmedAt: new Date("2026-11-27T09:00:00Z"), ...more });
  const SEEN = [{ currency: "USD", amount: 1300 }];
  beforeEach(() => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    boxCosts.repo.list.mockResolvedValue([cost("ocean", "1850.00", "USD", { updatedById: "u-1" })]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines: [{ kind: "ocean", booked: true, currency: "USD", amount: 1300 }] }] });
    boxCosts.repo.invoicesInOf.mockResolvedValue([]);
    boxCosts.repo.setInvoicesIn.mockImplementation(async (...args: unknown[]) => {
      (args[5] as (live: unknown) => void)(null);
      return true;
    });
  });
  afterEach(() => {
    invoicing._internalCoLoadingMasterJobLines.mockImplementation(async ({ masterJobs }: { masterJobs: { masterJobId: string }[] }) => ({ masterJobs: masterJobs.map((m) => ({ masterJobId: m.masterJobId, lines: [] })) }));
    boxCosts.repo.invoicesInOf.mockResolvedValue([]);
  });

  it("is ticked with what the person saw, under the sailing's lock, and answers the cost as it is now: nothing of it accrued", async () => {
    // Before the write the cost is short; after it, the tick is there.
    boxCosts.repo.invoicesInOf.mockResolvedValueOnce([]).mockResolvedValueOnce([record()]);
    const cost = await service.setInvoicesIn(SAILING, "ocean", true, SEEN, MANAGER);
    expect(boxCosts.repo.setInvoicesIn).toHaveBeenCalledWith(SAILING, COMPANY, "ocean", SEEN, { id: "u-manager", name: "Jana Nová" }, expect.any(Function));
    expect(cost).toMatchObject({ kind: "ocean", state: "invoiced", toAccrue: [], variance: { czk: -11000, eur: -440 }, invoicesIn: { byName: "Jana Nová", lapsed: false } });
  });

  it("is refused when the cost's invoices changed since the person saw them: nothing is written", async () => {
    await expect(service.setInvoicesIn(SAILING, "ocean", true, [{ currency: "USD", amount: 1850 }], MANAGER)).rejects.toMatchObject({ code: "aborted", message: "The invoices of this cost changed meanwhile: look again" });
    expect(boxCosts.repo.setInvoicesIn).not.toHaveBeenCalled();
  });

  it("is refused where it is not offered, and for a sailing or a cost that is no such thing: nothing is written", async () => {
    // Origin Costs has no invoice; an Undo where nothing is ticked.
    await expect(service.setInvoicesIn(SAILING, "origin", true, [], MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.setInvoicesIn(SAILING, "ocean", false, SEEN, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: '"All invoices are in" is not ticked for Ocean Freight: there is nothing to take back.' });
    await expect(service.setInvoicesIn("not-an-id", "ocean", true, SEEN, MANAGER)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.setInvoicesIn(SAILING, "extra", true, SEEN, MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.setInvoicesIn(SAILING, "ocean", true, [{ currency: "USD", amount: 1.234 }], MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(boxCosts.repo.setInvoicesIn).not.toHaveBeenCalled();
  });

  it("is judged again under the lock: one another manager ticked meanwhile is refused", async () => {
    boxCosts.repo.setInvoicesIn.mockImplementationOnce(async (...args: unknown[]) => {
      (args[5] as (live: unknown) => void)(record({ confirmedByName: "Eva Malá" }));
      return true;
    });
    await expect(service.setInvoicesIn(SAILING, "ocean", true, SEEN, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: '"All invoices are in" was ticked meanwhile by Eva Malá.' });
  });

  it("is taken back by Undo: the cost is accrued again", async () => {
    boxCosts.repo.invoicesInOf.mockResolvedValueOnce([record()]).mockResolvedValueOnce([]);
    boxCosts.repo.setInvoicesIn.mockImplementationOnce(async (...args: unknown[]) => {
      (args[5] as (live: unknown) => void)(record());
      return true;
    });
    const cost = await service.setInvoicesIn(SAILING, "ocean", false, SEEN, MANAGER);
    expect(boxCosts.repo.setInvoicesIn).toHaveBeenCalledWith(SAILING, COMPANY, "ocean", null, { id: "u-manager", name: "Jana Nová" }, expect.any(Function));
    expect(cost).toMatchObject({ state: "part", shortBy: [{ currency: "USD", amount: 550 }], toAccrue: [{ currency: "USD", amount: 550 }] });
    expect(cost.invoicesIn).toBeUndefined();
  });

  it("remembers a tick whose invoices changed, so invoices back at the same amounts do not bring it back; a manager ticks it again (owner's decision, 29 Dec 2026)", async () => {
    const lines = (amount: number) => invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines: [{ kind: "ocean", booked: true, currency: "USD", amount }] }] });
    const ocean = async () => (await service.earnings(SAILING, COMPANY)).booked!.costs.find((c) => c.kind === "ocean")!;
    boxCosts.repo.invoicesInOf.mockResolvedValue([record()]);
    expect((await ocean()).invoicesIn).toMatchObject({ lapsed: false });
    expect(boxCosts.repo.lapseInvoicesIn).not.toHaveBeenCalled();
    lines(1400);
    expect((await ocean()).invoicesIn).toMatchObject({ lapsed: true });
    expect(boxCosts.repo.lapseInvoicesIn.mock.calls).toEqual([[["t1"], COMPANY]]);
    // Back at 1,300 USD: it was remembered, so the cost is still judged as short, and nothing is written twice.
    lines(1300);
    boxCosts.repo.lapseInvoicesIn.mockClear();
    boxCosts.repo.invoicesInOf.mockResolvedValue([record({ lapsedAt: new Date("2026-11-28T09:00:00Z") })]);
    expect(await ocean()).toMatchObject({ state: "part", invoicesIn: { lapsed: true } });
    expect(boxCosts.repo.lapseInvoicesIn).not.toHaveBeenCalled();
    // Ticked again over the lapsed one: not refused as "ticked meanwhile".
    boxCosts.repo.setInvoicesIn.mockImplementationOnce(async (...args: unknown[]) => {
      (args[5] as (live: unknown) => void)(record({ lapsedAt: new Date("2026-11-28T09:00:00Z") }));
      return true;
    });
    await expect(service.setInvoicesIn(SAILING, "ocean", true, SEEN, MANAGER)).resolves.toBeDefined();
  });

  it("lapses no tick over a box that could not be read, and shows the tab when the lapse could not be remembered", async () => {
    boxCosts.repo.invoicesInOf.mockResolvedValue([record()]);
    invoicing._internalCoLoadingMasterJobLines.mockRejectedValueOnce(new Error("down"));
    await service.earnings(SAILING, COMPANY);
    expect(boxCosts.repo.lapseInvoicesIn).not.toHaveBeenCalled();
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines: [] }] });
    boxCosts.repo.lapseInvoicesIn.mockRejectedValueOnce(new Error("down"));
    expect((await service.earnings(SAILING, COMPANY)).booked!.costs.find((c) => c.kind === "ocean")!.invoicesIn).toMatchObject({ lapsed: true });
  });

  it("is not found when the sailing is gone by the time it is locked", async () => {
    boxCosts.repo.setInvoicesIn.mockResolvedValueOnce(false);
    await expect(service.setInvoicesIn(SAILING, "ocean", true, SEEN, MANAGER)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("\"Edit sailing\" once a container has box costs", () => {
  const details = (more = {}) => ({ containerCount: 1, cutoffDate: null, departureDate: null, ...more });
  // The sailing and its costed containers as the transaction finds them under the lock, and what it writes.
  let locked: { row: ReturnType<typeof sailing>; costed: number[] };
  let written: { details: object; changes: unknown[]; by: unknown }[];
  beforeEach(() => {
    // Departure dates are judged against today: a fixed one, so the dates below never age.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-24T09:00:00Z"));
    locked = { row: sailing(), costed: [1] };
    written = [];
    repo.setDetailsRecorded.mockImplementation(async (_id: string, _c: string, d: object, by: unknown, judge: (now: object, costed: number[]) => { changes: unknown[] }) => {
      const { changes } = judge(locked.row, locked.costed);
      written.push({ details: d, changes, by });
      return sailing({ ...locked.row, ...d });
    });
  });
  afterEach(() => vi.useRealTimers());

  it("refuses a plain user who changes the number of containers, also together with the departure date: nothing is written", async () => {
    await expect(service.setDetails(SAILING, details({ containerCount: 2 }), USER)).rejects.toMatchObject({ code: "permission_denied", message: "This sailing has box costs: only managers and admins change its container type or its number of containers." });
    await expect(service.setDetails(SAILING, details({ containerCount: 2, departureDate: "2026-11-20" }), USER)).rejects.toMatchObject({ code: "permission_denied" });
    expect(written).toEqual([]);
  });

  it("lets a plain user move the departure date though the box has costs, and records it (Owl Council 2, L5)", async () => {
    await service.setDetails(SAILING, details({ departureDate: "2026-11-20" }), USER);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ changes: [expect.objectContaining({ kind: "departure", newNote: "2026-11-20" })], by: { id: "u-user", name: "Jana Nová" } });
  });

  it("lets a plain user change the cut-off alone, and records it", async () => {
    await service.setDetails(SAILING, details({ cutoffDate: "2026-11-18" }), USER);
    expect(written).toEqual([
      { details: details({ cutoffDate: "2026-11-18" }), changes: [{ kind: "cutoff", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-11-18" }], by: { id: "u-user", name: "Jana Nová" } },
    ]);
  });

  it("lets a manager change both, and records the old and the new with the change", async () => {
    await service.setDetails(SAILING, details({ containerCount: 2, departureDate: "2026-11-20" }), MANAGER);
    expect(written).toEqual([
      {
        details: details({ containerCount: 2, departureDate: "2026-11-20" }),
        changes: [
          { kind: "containers", oldAmount: 1, newAmount: 2, oldNote: "", newNote: "" },
          { kind: "departure", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-11-20" },
        ],
        by: { id: "u-manager", name: "Jana Nová" },
      },
    ]);
  });

  it("lets anyone change them while no container has costs, recorded all the same", async () => {
    locked.costed = [];
    await service.setDetails(SAILING, details({ containerCount: 3 }), USER);
    expect(written[0]!.changes).toEqual([{ kind: "containers", oldAmount: 1, newAmount: 3, oldNote: "", newNote: "" }]);
  });

  it("judges the costs as they are under the lock, not as they were read before it", async () => {
    // Read before the lock: no costs. Set meanwhile by a manager: container 1 has one.
    boxCosts.repo.costedContainers.mockResolvedValue([]);
    locked.costed = [1];
    await expect(service.setDetails(SAILING, details({ containerCount: 2 }), USER)).rejects.toMatchObject({ code: "permission_denied" });
    expect(written).toEqual([]);
  });

  it("refuses a manager who takes off a container that got costs after the dialog was opened, and takes it off once shown", async () => {
    locked = { row: sailing({ containerCount: 2 }), costed: [2] };
    const shown = { vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 2, cutoffDate: null, departureDate: null };
    await expect(service.setDetails(SAILING, details({ containerCount: 1 }), MANAGER, { ...shown, costedContainers: [] })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("Container 2 got box costs while this dialog was open.") });
    expect(written).toEqual([]);
    await service.setDetails(SAILING, details({ containerCount: 1 }), MANAGER, { ...shown, costedContainers: [2] });
    expect(written).toHaveLength(1);
  });

  it("looks up who edits before anything is written: a failed lookup leaves the sailing as it was", async () => {
    names.userNameOf.mockRejectedValueOnce(Object.assign(new Error("auth down"), { code: "unavailable" }));
    await expect(service.setDetails(SAILING, details({ containerCount: 2 }), MANAGER)).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.setDetailsRecorded).not.toHaveBeenCalled();
  });

  it("checks the cut-off against the stored departure date when the request leaves the date out", async () => {
    locked.row = sailing({ departureDate: "2026-12-10" });
    await expect(service.setDetails(SAILING, { containerCount: 1, cutoffDate: "2026-12-31" }, MANAGER)).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The cut-off cannot be after the departure date.",
    });
    expect(written).toEqual([]);
  });

  it("keeps a sailing that left more than two years ago editable: only a changed departure date is asked for its year", async () => {
    locked.row = sailing({ departureDate: "2024-10-01" });
    await service.setDetails(SAILING, details({ containerCount: 2, departureDate: "2024-10-01" }), MANAGER);
    expect(written[0]!.changes).toEqual([{ kind: "containers", oldAmount: 1, newAmount: 2, oldNote: "", newNote: "" }]);
    await expect(service.setDetails(SAILING, details({ departureDate: "2024-10-02" }), MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("is refused on a closed service, for a manager too", async () => {
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.setDetails(SAILING, details({ departureDate: "2026-11-20" }), MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.setDetailsRecorded).not.toHaveBeenCalled();
  });

  it("is not found when the sailing is gone by the time it is locked", async () => {
    repo.setDetailsRecorded.mockResolvedValue(null);
    await expect(service.setDetails(SAILING, details({ cutoffDate: "2026-11-18" }), MANAGER)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("\"Edit sailing\" saved over a colleague's change (Owl Council 2, T6)", () => {
  const shown = { vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };

  it("hands the sailing as the form showed it to the write under the lock, and none where the form sent none", async () => {
    repo.setDetailsRecorded.mockResolvedValue(sailing({ cutoffDate: "2026-12-01" }));
    await service.setDetails(SAILING, { containerCount: 1, cutoffDate: "2026-12-01" }, USER, shown);
    expect(repo.setDetailsRecorded).toHaveBeenLastCalledWith(SAILING, COMPANY, { containerCount: 1, cutoffDate: "2026-12-01" }, { id: "u-user", name: "Jana Nová" }, expect.any(Function), shown, expect.anything());
    await service.setDetails(SAILING, { containerCount: 1, cutoffDate: "2026-12-01" }, USER);
    expect(repo.setDetailsRecorded).toHaveBeenLastCalledWith(SAILING, COMPANY, expect.anything(), expect.anything(), expect.any(Function), null, expect.anything());
  });

  it("hands the service's default box costs, those with an amount, for a container it adds (CO31-0460)", async () => {
    repo.setDetailsRecorded.mockResolvedValue(sailing({ containerCount: 2 }));
    services.requireOpen.mockResolvedValue({ id: SERVICE, defaultBoxCosts: [{ kind: "origin", amount: null, currency: "EUR", note: "" }, { kind: "ocean", amount: 2100, currency: "USD", note: "" }] });
    await service.setDetails(SAILING, { containerCount: 2, cutoffDate: null }, USER);
    expect(repo.setDetailsRecorded.mock.lastCall![6]).toEqual({ lines: [{ kind: "ocean", amount: 2100, currency: "USD", note: "Service default" }], by: { id: null, name: "Service default" } });
  });

  it("is refused naming what was changed meanwhile and by whom: nothing was saved (Test Council S1-10)", async () => {
    // The dialog reads the sailing again on this refusal: "close it and open it again" was no way past it.
    repo.setDetailsRecorded.mockRejectedValue(new meanwhile.SailingChangedMeanwhile("Eva Malá", ["cut-off"]));
    await expect(service.setDetails(SAILING, { containerCount: 1, cutoffDate: null }, USER, shown)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This sailing's cut-off was changed meanwhile by Eva Malá. Nothing was saved: the dialog now shows the sailing as it is, with your changes kept - check them and save again.",
    });
    repo.setDetailsRecorded.mockRejectedValue(new meanwhile.SailingChangedMeanwhile(""));
    await expect(service.setDetails(SAILING, { containerCount: 1, cutoffDate: null }, USER, shown)).rejects.toMatchObject({ message: "This sailing was changed meanwhile. Nothing was saved: the dialog now shows the sailing as it is, with your changes kept - check them and save again." });
  });
});

describe("only what the box is for goes on a sailing", () => {
  it("refuses linking an air shipment or a full load to an LCL box: nothing is linked", async () => {
    const air = { id: "00000000-0000-4000-8000-00000000aaaa", jobNumber: "CZAIR00000001", serviceName: "ISHA", freightMode: "Air Freight", loadType: "" };
    repo.shipmentsToLink.mockResolvedValue([air]);
    repo.sailingsOf.mockResolvedValue([]);
    await expect(service.linkShipments(SAILING, [air.id], MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZAIR00000001 is Air Freight: only Sea LCL shipments go on this sailing." });
    expect(repo.link).not.toHaveBeenCalled();
  });

  it("refuses linking an export shipment to an import box, and marks one linked already in its earnings (COL-2565)", async () => {
    const importBox = { id: SERVICE, mode: "sea_lcl", direction: "import", inlandWeightKg: null, serviceName: "ISHA", closedAt: null };
    services.requireOpen.mockResolvedValue(importBox);
    services.get.mockResolvedValue(importBox);
    const out = { id: "00000000-0000-4000-8000-00000000cccc", jobNumber: "CZLCL00000777", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Export" };
    repo.shipmentsToLink.mockResolvedValue([out]);
    repo.sailingsOf.mockResolvedValue([]);
    await expect(service.linkShipments(SAILING, [out.id], MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZLCL00000777 is an export shipment: only import shipments go on this sailing." });
    expect(repo.link).not.toHaveBeenCalled();
    repo.boxShipments.mockResolvedValue([shipment({ tradeDirection: "Export" }), shipment()]);
    expect((await service.earnings(SAILING, COMPANY)).rows.map((r) => r.odd)).toEqual(["Export", null]);
  });

  it("refuses linking a cancelled shipment, and still moves one cancelled once it was linked (CO31-1364)", async () => {
    const cancelled = { id: "00000000-0000-4000-8000-00000000dddd", jobNumber: "CZLCL00000778", status: "Cancelled Shipment", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" };
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    repo.shipmentsToLink.mockResolvedValue([cancelled]);
    repo.sailingsOf.mockResolvedValue([]);
    await expect(service.linkShipments(SAILING, [cancelled.id], MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZLCL00000778 is cancelled: a cancelled shipment does not go on a sailing." });
    expect(repo.link).not.toHaveBeenCalled();
    repo.move.mockResolvedValue("moved");
    await service.moveShipment(SAILING, cancelled.id, OTHER, "Box full", MANAGER);
    expect(repo.move).toHaveBeenCalledTimes(1);
  });

  it("refuses moving such a shipment on to another sailing", async () => {
    const full = { id: "00000000-0000-4000-8000-00000000bbbb", jobNumber: "CZFCL00000001", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Full Load" };
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    repo.shipmentsToLink.mockResolvedValue([full]);
    await expect(service.moveShipment(SAILING, full.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.move).not.toHaveBeenCalled();
  });
});

describe("linking shipments to a sailing", () => {
  const ids = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"];
  const own = (id: string, more = {}) => ({ id, jobNumber: `CZLCL${id.slice(-8)}`, serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation", ...more });
  // The repository holds the sailing's lock and hands the judge the sailing as it is then; the note the links keep is what the judge gives.
  let locked = sailing();
  const kept: string[] = [];
  beforeEach(() => {
    locked = sailing();
    kept.length = 0;
    repo.shipmentsToLink.mockImplementation(async (asked: string[]) => asked.map((id) => own(id)));
    repo.sailingsOf.mockResolvedValue([]);
    repo.link.mockImplementation(async (_id: string, _ids: string[], _company: string, _by: unknown, judge: (now: unknown) => string) => {
      kept.push(judge(locked));
      return "linked";
    });
  });

  it("links them all, each once, as the one who links", async () => {
    expect(await service.linkShipments(SAILING, [...ids, ids[0]!], USER)).toEqual({ linked: 2 });
    expect(repo.link).toHaveBeenCalledWith(SAILING, ids, COMPANY, { id: "u-user", name: "Jana Nová" }, expect.any(Function), undefined, undefined);
    expect(kept).toEqual([""]);
  });

  it("links to a sailing closed for cargo only with a reason, kept on the link (C3)", async () => {
    repo.get.mockResolvedValue(sailing({ stage: "closed" }));
    locked = sailing({ stage: "closed" });
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toThrow(/closed for cargo: say why/);
    expect(repo.link).not.toHaveBeenCalled();
    expect(await service.linkShipments(SAILING, ids, USER, "  Carrier took it late ")).toEqual({ linked: 2 });
    expect(kept).toEqual(["Carrier took it late"]);
  });

  it("judges the stage again under the sailing's lock: one closed for cargo meanwhile asks for the reason, and keeps it", async () => {
    locked = sailing({ stage: "closed" });
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing is closed for cargo: say why the shipment still goes on it." });
    expect(kept).toEqual([]);
    await service.linkShipments(SAILING, ids, USER, "Late booking");
    expect(kept).toEqual(["Late booking"]);
  });

  it("asks one that left for the mark before the reason, read so before or only under the lock", async () => {
    locked = sailing({ stage: "departed" });
    const [before, after] = [{ stage: "departed" }, { stage: "open" }].map((more) => {
      repo.get.mockResolvedValue(sailing(more));
      return service.linkShipments(SAILING, ids, USER).catch((err: Error) => err.message);
    });
    expect(await before).toContain("This sailing has left: say whether");
    expect(await after).toBe(await before);
  });

  it("is not found when the sailing was removed by the time it is locked: nothing is linked", async () => {
    repo.link.mockResolvedValue("gone");
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    expect(repo.rememberLinked).not.toHaveBeenCalled();
  });

  it("sets the stage and records the change, and refuses a stage that is none (C3)", async () => {
    repo.setStageRecorded.mockImplementation(async (_id: string, _company: string, stage: string, _by: unknown, judge: (now: string) => unknown) => {
      judge("open");
      return sailing({ stage });
    });
    expect((await service.setStage(SAILING, "departed", USER)).stage).toBe("departed");
    expect(repo.setStageRecorded).toHaveBeenCalledWith(SAILING, COMPANY, "departed", { id: "u-user", name: "Jana Nová" }, expect.any(Function), { cancelledStatus: "Cancelled Shipment", markLoaded: expect.any(Function), departureOnLeaving: undefined, loadedWords: "", screeningProof: expect.any(String) });
    await expect(service.setStage(SAILING, "sunk", USER)).rejects.toThrow(/Pick the stage/);
  });

  describe("what really sailed (Owl Council 2, L1, C11)", () => {
    // The repository's turn under the sailing's lock: the stage it has then, and its counted shipments not marked yet.
    const under = (now: string, unmarked: number) => {
      const seen: { marks: boolean | null } = { marks: null };
      repo.setStageRecorded.mockImplementation(async (_id: string, _company: string, stage: string, _by: unknown, judge: (now: string, unmarked: number) => unknown, marks: { markLoaded: (now: string) => boolean }) => {
        judge(now, unmarked);
        seen.marks = marks.markLoaded(now);
        return sailing({ stage });
      });
      return seen;
    };

    it("does not let a sailing leave while a counted shipment is neither Loaded nor Short-shipped", async () => {
      under("closed", 3);
      await expect(service.setStage(SAILING, "departed", USER)).rejects.toMatchObject({
        code: "failed_precondition",
        message: "3 shipments are not marked Loaded or Short-shipped yet. Mark what was left behind as Short-shipped, then set the stage and confirm that the rest was loaded.",
      });
      // Straight to a later stage is leaving too.
      under("open", 1);
      await expect(service.setStage(SAILING, "arrived", USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("1 shipment is not marked") });
    });

    it("lets it leave once all are marked, or when the one who sets the stage says the rest was loaded", async () => {
      const all = under("closed", 0);
      expect((await service.setStage(SAILING, "departed", USER)).stage).toBe("departed");
      expect(all.marks).toBe(false);
      const rest = under("closed", 3);
      expect((await service.setStage(SAILING, "departed", USER, true)).stage).toBe("departed");
      expect(rest.marks).toBe(true);
    });

    it("marks nothing when the stage does not leave: closing for cargo, or a stage after it has left", async () => {
      const closing = under("open", 4);
      await service.setStage(SAILING, "closed", USER, true);
      expect(closing.marks).toBe(false);
      const later = under("departed", 2);
      await service.setStage(SAILING, "arrived", USER, true);
      expect(later.marks).toBe(false);
    });

    it("lets only a manager or an admin set a sailing that has left back to an earlier stage", async () => {
      under("departed", 0);
      await expect(service.setStage(SAILING, "closed", USER)).rejects.toMatchObject({ code: "permission_denied", message: "This sailing is set to Departed: only managers and admins set it back." });
      under("arrived", 0);
      await expect(service.setStage(SAILING, "departed", USER)).rejects.toMatchObject({ code: "permission_denied" });
      under("departed", 0);
      expect((await service.setStage(SAILING, "closed", MANAGER, { clearAtd: false })).stage).toBe("closed");
      // Before it has left, anyone sets it back.
      under("closed", 2);
      expect((await service.setStage(SAILING, "open", USER)).stage).toBe("open");
    });

    it("marks shipments Booked, In hub, Loaded or Short-shipped, all or none, as the one who does it", async () => {
      repo.setLoadStates.mockResolvedValue(true);
      expect(await service.setLoadStates(SAILING, [ids[0]!, ids[1]!, ids[0]!], "short_shipped", USER)).toEqual({ marked: 2 });
      // With the judge of the mark's rule on the stage under the sailing's lock (Review R1-m11).
      expect(repo.setLoadStates).toHaveBeenCalledWith(SAILING, [ids[0], ids[1]], COMPANY, "short_shipped", { id: "u-user", name: "Jana Nová" }, expect.any(Function), undefined, undefined, "");
      await expect(service.setLoadStates(SAILING, [ids[0]!], "sunk", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Pick the mark: Booked, In hub, Loaded, Short-shipped." });
      await expect(service.setLoadStates(SAILING, [], "loaded", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Pick the shipments to mark." });
      repo.setLoadStates.mockResolvedValue(false);
      await expect(service.setLoadStates(SAILING, [ids[0]!], "loaded", USER)).rejects.toMatchObject({ code: "not_found", message: "A shipment is no longer on this sailing: nothing was marked. Read the list again." });
      services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
      await expect(service.setLoadStates(SAILING, [ids[0]!], "loaded", USER)).rejects.toMatchObject({ code: "failed_precondition" });
    });

    it("takes a shipment off an Open sailing with no reason, and off a closed or departed one only with a reason, kept on its link", async () => {
      const kept: string[] = [];
      let now = sailing();
      repo.unlink.mockImplementation(async (_s: string, _id: string, _c: string, _by: unknown, judge: (now: object) => string) => {
        kept.push(judge(now));
        return true;
      });
      repo.unlinkMany.mockImplementation(async (_s: string, _ids: string[], _c: string, _by: unknown, judge: (now: object) => string) => {
        kept.push(judge(now));
        return true;
      });
      // Open: a reason typed is not kept either - the history of an open box stays short.
      await service.unlinkShipment(SAILING, ids[0]!, USER, "No longer needed");
      expect(kept).toEqual([""]);
      now = sailing({ stage: "closed" });
      await expect(service.unlinkShipment(SAILING, ids[0]!, USER)).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing is closed for cargo: say why the shipment is taken off it." });
      await expect(service.unlinkShipments(SAILING, ids, USER, "   ")).rejects.toMatchObject({ code: "invalid_argument" });
      await service.unlinkShipment(SAILING, ids[0]!, USER, "  Shipper cancelled ");
      now = sailing({ stage: "departed" });
      await expect(service.unlinkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "invalid_argument", message: "This sailing is departed: say why the shipment is taken off it." });
      await service.unlinkShipments(SAILING, ids, USER, "Short-shipped");
      await expect(service.unlinkShipments(SAILING, ids, USER, "x".repeat(301))).rejects.toMatchObject({ code: "invalid_argument", message: "Keep the reason to 300 characters." });
      expect(kept).toEqual(["", "Shipper cancelled", "Short-shipped"]);
    });
  });

  it("refuses a shipment of another Service Name, or one on another sailing: nothing is linked", async () => {
    repo.shipmentsToLink.mockResolvedValue([own(ids[0]!, { serviceName: "Domestic" })]);
    await expect(service.linkShipments(SAILING, [ids[0]!], USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: 'CZLCL000000a1 has the Service Name "Domestic": only ISHA shipments go on this sailing.',
    });
    repo.shipmentsToLink.mockImplementation(async (asked: string[]) => asked.map((id) => own(id)));
    repo.sailingsOf.mockResolvedValue([{ shipmentId: ids[1]!, sailingId: OTHER, vessel: "MSC Anna", voyage: "445W" }]);
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZLCL000000a2 is on MSC Anna 445W: remove it from there first." });
    expect(repo.link).not.toHaveBeenCalled();
  });

  it("does not find a shipment of another company, or an id that is no id", async () => {
    repo.shipmentsToLink.mockResolvedValue([own(ids[0]!)]);
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.linkShipments(SAILING, [ids[0]!, "CZLCL00000001"], USER)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.link).not.toHaveBeenCalled();
  });

  it("says so when one was linked meanwhile: the database undid the others", async () => {
    repo.link.mockResolvedValue("taken");
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({
      code: "already_exists",
      message: "A shipment was linked to a sailing meanwhile: nothing was linked. Try again.",
    });
  });

  it("refuses more than 200 at once instead of linking some of them", async () => {
    const many = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(service.linkShipments(SAILING, many, USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Link at most 200 shipments at once." });
    expect(repo.shipmentsToLink).not.toHaveBeenCalled();
    expect(repo.link).not.toHaveBeenCalled();
  });

  it("is refused on a closed service, and so is taking one off", async () => {
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.linkShipments(SAILING, ids, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.unlinkShipment(SAILING, ids[0]!, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.link).not.toHaveBeenCalled();
    expect(repo.unlink).not.toHaveBeenCalled();
  });

  it("takes one off as the one who does it, and does not find one that is not on the sailing", async () => {
    repo.unlink.mockResolvedValue(true);
    await service.unlinkShipment(SAILING, ids[0]!, USER);
    expect(repo.unlink).toHaveBeenCalledWith(SAILING, ids[0], COMPANY, { id: "u-user", name: "Jana Nová" }, expect.any(Function));
    repo.unlink.mockResolvedValue(false);
    await expect(service.unlinkShipment(SAILING, ids[0]!, USER)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("moving a shipment on to another sailing", () => {
  const moved = { id: "00000000-0000-4000-8000-0000000000c1", jobNumber: "CZLCL00000001", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" };
  beforeEach(() => {
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    repo.shipmentsToLink.mockResolvedValue([moved]);
  });

  // The repository holds both sailings' lock and hands the judge them as they are then.
  const judgedAs = (from: object, to: object | null) =>
    repo.move.mockImplementation(async (_from: string, _to: string, _id: string, _c: string, _by: unknown, _note: string, judge: (a: unknown, b: unknown) => string) => {
      kept.push(judge(from, to));
      return "moved";
    });
  const kept: string[] = [];
  beforeEach(() => {
    kept.length = 0;
  });

  it("moves it in one turn, with the reason trimmed and who moved it", async () => {
    judgedAs(sailing(), sailing({ id: OTHER }));
    await service.moveShipment(SAILING, moved.id, OTHER, "  Box full, rolled to next week ", MANAGER);
    expect(repo.move).toHaveBeenCalledWith(SAILING, OTHER, moved.id, COMPANY, { id: "u-manager", name: "Jana Nová" }, "Box full, rolled to next week", expect.any(Function));
    // An open sailing keeps no reason on the new link.
    expect(kept).toEqual([""]);
  });

  it("keeps the reason on the new link when the sailing it goes to is closed for cargo (C3)", async () => {
    judgedAs(sailing(), sailing({ id: OTHER, stage: "closed" }));
    await service.moveShipment(SAILING, moved.id, OTHER, "  Box full ", MANAGER);
    expect(kept).toEqual(["Box full"]);
  });

  it("goes only to a sailing still to come, read and judged again under the lock (Council Outlay 14, A1)", async () => {
    repo.get.mockImplementation(async (id: string) => sailing(id === OTHER ? { id, stage: "departed" } : { id }));
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: "The sailing to move it to is set to Departed: a shipment moves only to a sailing still to come." });
    repo.get.mockImplementation(async (id: string) => sailing(id === OTHER ? { id, departureDate: "2020-01-07" } : { id }));
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: "The sailing to move it to left on 07.01.2020: a shipment moves only to a sailing still to come." });
    expect(repo.move).not.toHaveBeenCalled();
    // Read as still to come, set to Departed or removed by the time both are locked: nothing moves.
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    judgedAs(sailing(), sailing({ id: OTHER, stage: "departed" }));
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    judgedAs(sailing(), null);
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: "The sailing to move it to was not found." });
    expect(kept).toEqual([]);
  });

  it("does not find a shipment that is not on the sailing, nor a sailing removed by the time it is locked", async () => {
    repo.move.mockResolvedValue("not_on_it");
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "not_found", message: "The shipment is not on this sailing." });
    repo.move.mockResolvedValue("gone");
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
  });

  it("is refused to a sailing of another service", async () => {
    repo.get.mockImplementation(async (id: string) => sailing({ id, serviceId: id === OTHER ? "55555555-5555-4555-8555-555555555555" : SERVICE }));
    await expect(service.moveShipment(SAILING, moved.id, OTHER, "Box full", MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.move).not.toHaveBeenCalled();
  });
});

describe("a new sailing", () => {
  const input = { vessel: "WEEK 51", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" };

  it("is refused on a closed service: nothing is made", async () => {
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.create(SERVICE, input, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("is made on an open service by the one who makes it", async () => {
    repo.create.mockImplementation(async (values: object) => sailing(values));
    await service.create(SERVICE, input, USER);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, serviceId: SERVICE, vessel: "WEEK 51", containerCount: 1, createdById: "u-user", createdByName: "Jana Nová" }), undefined);
  });
});

describe("the rates of the service's sailings", () => {
  it("are read once per departure date, at most four dates at a time", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `66666666-6666-4666-8666-${String(i).padStart(12, "0")}`);
    repo.listByService.mockResolvedValue(ids.map((id, i) => sailing({ id, departureDate: `2026-11-${String(i + 1).padStart(2, "0")}` })));
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    boxCosts.repo.listOf.mockResolvedValue(ids.map((sailingId) => cost("ocean", "100.00", "EUR", { sailingId })));
    let reading = 0;
    let most = 0;
    fx.fxRatesOn.mockImplementation(async ({ date }: { date?: string }) => {
      most = Math.max(most, ++reading);
      await new Promise((resolve) => setImmediate(resolve));
      reading--;
      return rates({ date, fixingDate: date });
    });
    const profits = await service.profits(SERVICE, COMPANY);
    expect(fx.fxRatesOn).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
    expect(profits.every((p) => p.boxCostsSet)).toBe(true);
  });
});

describe("a sailing that has left (owner's decision, 29 Dec 2026)", () => {
  it("is measured by the share and the inland weight it left with, one still to come by today's", async () => {
    services.get.mockResolvedValue({ id: SERVICE, name: "Import", direction: "import", mode: "sea_lcl", inlandWeightKg: 10000 });
    services.planningVolumePct.mockResolvedValue(50);
    repo.boxShipments.mockResolvedValue([]);
    repo.get.mockResolvedValue(sailing());
    expect((await service.utilization(SAILING, COMPANY)).capacity).toMatchObject({ planningPct: 50, inlandKg: 10000 });
    repo.get.mockResolvedValue(sailing({ stage: "departed", leftPlanningPct: 85, leftInlandWeightKg: 18000 }));
    expect((await service.utilization(SAILING, COMPANY)).capacity).toMatchObject({ planningPct: 85, inlandKg: 18000, asItLeft: true });
    // The service had no inland weight then: today's does not reach it.
    repo.get.mockResolvedValue(sailing({ stage: "arrived", leftPlanningPct: 85, leftInlandWeightKg: null }));
    expect((await service.utilization(SAILING, COMPANY)).capacity).toMatchObject({ planningPct: 85, inlandKg: null });
  });

  it("has its box costs marked as checked for the date shown, and refuses a date moved since", async () => {
    boxCosts.repo.setChecked.mockResolvedValue("done");
    await expect(service.costsChecked(SAILING, "2026-12-12", MANAGER)).resolves.toBeUndefined();
    expect(boxCosts.repo.setChecked).toHaveBeenCalledWith(SAILING, COMPANY, "2026-12-12", expect.objectContaining({ id: MANAGER.userID }));
    boxCosts.repo.setChecked.mockResolvedValue("moved");
    await expect(service.costsChecked(SAILING, "2026-12-12", MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("removing a sailing made by mistake (Council Outlay 14, D4)", () => {
  // The repository hands the judge what the sailing holds under its lock.
  const holding = (linkedShipments: number, costed: number[], masterJob: string | null = null, cancelled = 0) =>
    repo.removeJudged.mockImplementation(async (_id: string, _c: string, _by: object, judge: (linked: number, costed: number[], masterJob: string | null, cancelled: number) => void) => {
      judge(linkedShipments, costed, masterJob, cancelled);
      return true;
    });

  it("lets a manager remove an empty one", async () => {
    holding(0, []);
    await expect(service.remove(SAILING, MANAGER)).resolves.toBeUndefined();
    expect(repo.removeJudged).toHaveBeenCalledWith(SAILING, COMPANY, expect.objectContaining({ id: MANAGER.userID }), expect.any(Function));
  });

  it("refuses a plain user", async () => {
    holding(0, []);
    await expect(service.remove(SAILING, USER)).rejects.toMatchObject({ code: "permission_denied", message: "Only managers and admins remove a sailing." });
  });

  it("refuses while it holds a shipment or a box cost", async () => {
    holding(2, []);
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has 2 shipments linked: move or remove them first." });
    holding(0, [1]);
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has box costs: clear them first." });
  });

  it("says that what still holds it is a cancelled shipment", async () => {
    holding(1, [], null, 1);
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing still has 1 cancelled shipment linked: move or remove it on Linked shipments first." });
  });

  it("refuses while it has a Master Job", async () => {
    holding(0, [], "MCZCONSOL00000030");
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has the Master Job MCZCONSOL00000030: unlink it on Linked shipments first." });
  });

  it("is refused on a closed service, and not found when the sailing is gone", async () => {
    repo.removeJudged.mockResolvedValue(false);
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "not_found" });
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.remove(SAILING, MANAGER)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("a shipment's place in Co-Loading (Council Outlay 14, A1)", () => {
  const JOB = "00000000-0000-4000-8000-0000000000aa";
  const lcl = { id: JOB, jobNumber: "CZLCL00000062", serviceName: " isha ", freightMode: "Sea Freight", loadType: "Consolidation" };
  const open = (more = {}) => ({ id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", mode: "sea_lcl", inlandWeightKg: null, closedAt: null, ...more });
  beforeEach(() => {
    repo.shipmentsToLink.mockResolvedValue([lcl]);
    repo.sailingOfShipment.mockResolvedValue(null);
    repo.comingOfServices.mockResolvedValue([]);
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    services.list.mockResolvedValue([open()]);
    services.planningVolumePct.mockResolvedValue(85);
  });

  it("is not found for a shipment the company does not have", async () => {
    repo.shipmentsToLink.mockResolvedValue([]);
    await expect(service.ofShipment(JOB, COMPANY)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.ofShipment("not-an-id", COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });

  it("offers the coming sailings of the open services that stand for its Service Name, read as users see them", async () => {
    repo.comingOfServices.mockResolvedValue([sailing({ id: OTHER, vessel: "WEEK 52", cutoffDate: "2026-12-10" })]);
    const place = await service.ofShipment(JOB, COMPANY);
    expect(services.list).toHaveBeenCalledWith(COMPANY, "user");
    expect(repo.comingOfServices).toHaveBeenCalledWith([SERVICE], COMPANY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(place.on).toBeNull();
    expect(place.services).toEqual([{ id: SERVICE, name: "Import from Shanghai" }]);
    expect(place.coming).toMatchObject([{ id: OTHER, vessel: "WEEK 52", serviceLabel: "Import from Shanghai", cutoffDate: "2026-12-10", fill: { shipments: 0 } }]);
  });

  it("offers nothing to a shipment Co-Loading is not for: another Service Name, none, or another kind of shipment", async () => {
    for (const other of [{ ...lcl, serviceName: "Domestic" }, { ...lcl, serviceName: "" }, { ...lcl, loadType: "Full Load" }, { ...lcl, freightMode: "Air Freight" }]) {
      repo.shipmentsToLink.mockResolvedValue([other]);
      const place = await service.ofShipment(JOB, COMPANY);
      expect(place.services).toEqual([]);
      expect(repo.comingOfServices).toHaveBeenLastCalledWith([], COMPANY, expect.any(String));
    }
  });

  it("gives the sailing it is on with how full its box is, and no money", async () => {
    repo.sailingOfShipment.mockResolvedValue(sailing());
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ id: JOB, totalVolumeCbm: "9.08", totalWeightTons: "1.95" })]]]));
    const place = await service.ofShipment(JOB, COMPANY);
    expect(place.on).toMatchObject({ id: SAILING, vessel: "WEEK 51", serviceLabel: "Import from Shanghai", serviceClosed: false, fill: { shipments: 1, volume: { pct: 13 }, weight: { pct: 7 } } });
    expect(JSON.stringify(place)).not.toMatch(/profit|cost/i);
  });

  // Test Council S2-Q2: the mark beside the sailing chip came from a second request of the page.
  it("carries its parties' sanctions screening where Co-Loading is for it, and none where it is not", async () => {
    const party = { customerId: null, name: "Alfa", roles: ["customer"], jobNumbers: ["CZLCL00000062"], state: "match", screenedAt: "2026-11-20T10:00:00.000Z" };
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: true, shipments: [{ shipmentId: JOB, parties: [party] as never, unscreened: 0, hits: 1 }] });
    expect((await service.ofShipment(JOB, COMPANY)).screening).toEqual({ read: true, parties: [party], unscreened: 0, hits: 1 });
    expect(coLoadingPartyScreeningService.ofShipments).toHaveBeenCalledWith([JOB], COMPANY);
    // The Customer Database not answering is said, not shown as all clear.
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: false, shipments: [] });
    expect((await service.ofShipment(JOB, COMPANY)).screening).toEqual({ read: false, parties: [], unscreened: 0, hits: 0 });
    // Co-Loading is not for it: nothing is asked, nothing carried.
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockClear();
    repo.shipmentsToLink.mockResolvedValue([{ ...lcl, serviceName: "Domestic" }]);
    expect(await service.ofShipment(JOB, COMPANY)).not.toHaveProperty("screening");
    expect(coLoadingPartyScreeningService.ofShipments).not.toHaveBeenCalled();
  });

  it("offers the other sailings of the service it is on, also once its Service Name says another", async () => {
    repo.shipmentsToLink.mockResolvedValue([{ ...lcl, serviceName: "Domestic" }]);
    services.get.mockResolvedValue(open());
    repo.sailingOfShipment.mockResolvedValue(sailing());
    repo.comingOfServices.mockResolvedValue([sailing({ id: OTHER, vessel: "WEEK 52" })]);
    const place = await service.ofShipment(JOB, COMPANY);
    expect(repo.comingOfServices).toHaveBeenLastCalledWith([SERVICE], COMPANY, expect.any(String));
    expect(place.services).toEqual([]);
    expect(place.coming).toMatchObject([{ id: OTHER, serviceId: SERVICE, serviceLabel: "Import from Shanghai" }]);
  });

  it("still shows the sailing of a closed service, and says it is closed", async () => {
    services.list.mockResolvedValue([]);
    services.get.mockResolvedValue(open({ closedAt: "2026-11-20T10:00:00.000Z" }));
    repo.sailingOfShipment.mockResolvedValue(sailing());
    const place = await service.ofShipment(JOB, COMPANY);
    expect(place.on).toMatchObject({ id: SAILING, serviceClosed: true });
    expect(place.services).toEqual([]);
    expect(place.coming).toEqual([]);
  });
});

describe("moving or removing several shipments at once (Council Outlay 14, A9)", () => {
  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const own = (id: string, more = {}) => ({ id, jobNumber: `CZLCL${id.slice(-8)}`, serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation", ...more });
  beforeEach(() => {
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    repo.shipmentsToLink.mockImplementation(async (asked: string[]) => asked.map((id) => own(id)));
    repo.moveMany.mockResolvedValue("moved");
    repo.unlinkMany.mockResolvedValue(true);
  });

  it("moves them all with the one reason, each once, as the one who moves", async () => {
    await expect(service.moveShipments(SAILING, [A, B, A], OTHER, "  Box full  ", USER)).resolves.toEqual({ moved: 2 });
    expect(repo.moveMany).toHaveBeenCalledWith(SAILING, OTHER, [A, B], COMPANY, { id: "u-user", name: "Jana Nová" }, "Box full", expect.any(Function), undefined);
  });

  it("keeps the reason on the new links when the sailing they go to is closed for cargo, as it is under the lock (C3)", async () => {
    const kept: string[] = [];
    repo.moveMany.mockImplementation(async (_f: string, _t: string, _ids: string[], _c: string, _by: unknown, _note: string, judge: (a: unknown, b: unknown) => string) => {
      kept.push(judge(sailing(), sailing({ id: OTHER, stage: "closed" })));
      return "moved";
    });
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: true, shipments: [] });
    await service.moveShipments(SAILING, [A, B], OTHER, " Box full ", USER);
    expect(kept).toEqual(["Box full"]);
    // Closed between the click and the lock, with a party that matched: still a manager's.
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: true, shipments: [{ shipmentId: A, parties: [], unscreened: 0, hits: 1 }] });
    await expect(service.moveShipments(SAILING, [A, B], OTHER, "Box full", USER)).rejects.toMatchObject({ code: "permission_denied" });
    vi.mocked(coLoadingPartyScreeningService.ofShipments).mockResolvedValue({ read: true, shipments: [] });
  });

  it("holds each to the rules of a single move: a reason, another sailing of the service, the box's own kind", async () => {
    await expect(service.moveShipments(SAILING, [A], OTHER, " ", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Say why the shipment is moved." });
    await expect(service.moveShipments(SAILING, [A], SAILING, "why", USER)).rejects.toMatchObject({ code: "invalid_argument" });
    repo.shipmentsToLink.mockResolvedValue([own(A), own(B, { loadType: "Full Load" })]);
    await expect(service.moveShipments(SAILING, [A, B], OTHER, "why", USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Nothing was moved.") });
    expect(repo.moveMany).not.toHaveBeenCalled();
  });

  it("moves none when one is no longer on the sailing, and says so", async () => {
    repo.moveMany.mockResolvedValue("not_on_it");
    await expect(service.moveShipments(SAILING, [A, B], OTHER, "why", USER)).rejects.toMatchObject({ code: "not_found", message: "A shipment is no longer on this sailing: nothing was moved. Read the list again." });
  });

  it("asks for at least one shipment and takes at most 200", async () => {
    await expect(service.moveShipments(SAILING, [], OTHER, "why", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Pick the shipments to move." });
    const many = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(service.unlinkShipments(SAILING, many, USER)).rejects.toMatchObject({ code: "invalid_argument", message: "At most 200 shipments at once." });
  });

  it("removes them all, or none when one is no longer there; nothing on a closed service", async () => {
    await expect(service.unlinkShipments(SAILING, [A, B], USER)).resolves.toEqual({ removed: 2 });
    expect(repo.unlinkMany).toHaveBeenCalledWith(SAILING, [A, B], COMPANY, { id: "u-user", name: "Jana Nová" }, expect.any(Function), "removed");
    repo.unlinkMany.mockResolvedValue(false);
    await expect(service.unlinkShipments(SAILING, [A], USER)).rejects.toMatchObject({ code: "not_found" });
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.unlinkShipments(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.moveShipments(SAILING, [A], OTHER, "why", USER)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("the board of all services (Council Outlay 14, A6)", () => {
  const svc = (more = {}) => ({ id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null, closedAt: null, direction: "import", coordinatorIds: [], origin: "Shanghai (CNSHA)", destination: "Praha (CZPRG)", note: "", ...more });
  beforeEach(() => {
    services.list.mockResolvedValue([svc()]);
    services.planningVolumePct.mockResolvedValue(85);
    repo.comingOfServices.mockResolvedValue([sailing({ cutoffDate: "2026-12-03" })]);
    repo.waitingByKind.mockResolvedValue([]);
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    repo.listOfServices.mockResolvedValue([sailing()]);
  });

  it("gives each coming sailing with its service, its fill, the room left and what to watch - and no money", async () => {
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ totalVolumeCbm: "9.08", totalWeightTons: "1.95", dangerous: "Yes" }), shipment({ status: "Cancelled Shipment" })]]]));
    const board = await service.board(COMPANY);
    expect(services.list).toHaveBeenCalledWith(COMPANY, "user");
    expect(board.sailings).toMatchObject([{ id: SAILING, serviceLabel: "Import from Shanghai", cutoffDate: "2026-12-03", fill: { shipments: 1, volume: { pct: 13 } }, free: { cbm: 55.82, kg: 24250 }, cancelled: 1, dangerous: 1 }]);
    expect(JSON.stringify(board)).not.toMatch(/profit|cost/i);
  });

  it("counts a service's waiting shipments: its Service Name, of the kind its box is for", async () => {
    repo.waitingByKind.mockResolvedValue([
      { serviceName: "isha", freightMode: "Sea Freight", loadType: "Consolidation", shipments: 3, volumeCbm: 12.404, weightKg: 3400.4 },
      { serviceName: "isha", freightMode: "Sea Freight", loadType: "Full Load", shipments: 2, volumeCbm: 50, weightKg: 9000 },
      { serviceName: "isha", freightMode: "Air Freight", loadType: "", shipments: 1 },
      { serviceName: "domestic", freightMode: "Sea Freight", loadType: "Consolidation", shipments: 9 },
    ]);
    expect((await service.board(COMPANY)).services).toEqual([{ id: SERVICE, name: "Import from Shanghai", frequency: "weekly", waiting: 3, waitingCbm: 12.4, waitingKg: 3400, direction: "import", coordinatorIds: [] }]);
  });

  it("marks how many customers are still to tell, and lists the boxes on the water with what is left on them (Owl Council 2, S2, L6)", async () => {
    const WATER = "99999999-9999-4999-8999-999999999999";
    const [rolledAway, loaded, behind] = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000b3"];
    repo.comingOfServices.mockResolvedValue([sailing()]);
    repo.onTheWaterOfServices.mockResolvedValue([sailing({ id: WATER, vessel: "WEEK 50", stage: "departed", departureDate: "2026-11-12" })]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[WATER, [shipment({ id: loaded, loadState: "loaded" }), shipment({ id: behind, loadState: "short_shipped" })]]]));
    const link = (sailingId: string, shipmentId: string, more = {}) => ({ sailingId, shipmentId, jobNumber: "CZLCL1", customer: "Alfa", status: "Booked [IMP]", linkedAt: new Date("2026-11-10T08:00:00Z"), removedAt: null, removedReason: "", removedNote: "", loadState: "booked", ...more });
    told.log.noticeLinksOf.mockResolvedValue([
      // Rolled on from the coming sailing, its customer not told yet.
      link(SAILING, rolledAway, { removedAt: new Date("2026-11-20T08:00:00Z"), removedReason: "moved" }),
      // On the water: one sailed and its customer was told, one was left behind (never on "sailed") and its customer was not (Council Outlay 19, S1).
      link(WATER, loaded, { loadState: "loaded" }),
      link(WATER, behind, { loadState: "short_shipped" }),
    ]);
    told.notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "sailed" ? [{ shipmentId: loaded, createdAt: new Date("2026-11-13T08:00:00Z"), channel: "email" }] : []));
    const board = await service.board(COMPANY);
    expect(repo.onTheWaterOfServices).toHaveBeenCalledWith([SERVICE], COMPANY);
    expect(board.sailings).toMatchObject([{ id: SAILING, notTold: 1, shortShipped: 0 }]);
    expect(board.onTheWater).toMatchObject([{ id: WATER, serviceLabel: "Import from Shanghai", stage: "departed", notTold: 1, shortShipped: 1 }]);
    expect(told.log.noticeLinksOf).toHaveBeenCalledWith([SAILING, WATER], COMPANY);
    // The count could not be read: no mark at all, never a 0.
    told.log.noticeLinksOf.mockRejectedValue(new Error("db down"));
    expect((await service.board(COMPANY)).sailings[0]).not.toHaveProperty("notTold");
    // As the other tests find them.
    repo.onTheWaterOfServices.mockResolvedValue([]);
    told.log.noticeLinksOf.mockResolvedValue([]);
    told.notices.ofKind.mockResolvedValue([]);
  });

  it("gives a sailing's own page the board's own counts of customers to tell and short-shipped cargo - a cancelled shipment's left out - and its service's direction", async () => {
    const [sailedOn, behind, cancelled, rolledAway, cancelledRolled] = ["00000000-0000-4000-8000-0000000000c1", "00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3", "00000000-0000-4000-8000-0000000000c4", "00000000-0000-4000-8000-0000000000c5"];
    const left = sailing({ stage: "departed", departureDate: "2026-11-12" });
    // In the box: one that sailed, one left behind, and a cancelled one marked Short-shipped - listed, not counted.
    const cargo = [shipment({ id: sailedOn, loadState: "loaded" }), shipment({ id: behind, loadState: "short_shipped" }), shipment({ id: cancelled, loadState: "short_shipped", status: "Cancelled Shipment" })];
    repo.comingOfServices.mockResolvedValue([]);
    repo.onTheWaterOfServices.mockResolvedValue([left]);
    repo.get.mockResolvedValue(left);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, cargo]]));
    repo.boxShipments.mockResolvedValue(cargo);
    services.list.mockResolvedValue([svc({ direction: "import" })]);
    services.get.mockResolvedValue(svc({ direction: "import" }));
    const link = (shipmentId: string, more = {}) => ({ sailingId: SAILING, shipmentId, jobNumber: "CZLCL1", customer: "Alfa", status: "Booked [IMP]", linkedAt: new Date("2026-11-10T08:00:00Z"), removedAt: null, removedReason: "", removedNote: "", loadState: "loaded", ...more });
    const moved = { removedAt: new Date("2026-11-11T08:00:00Z"), removedReason: "moved" };
    told.log.noticeLinksOf.mockResolvedValue([
      // Sailed and rolled on, and left behind, their customers not told yet.
      link(sailedOn),
      link(behind, { loadState: "short_shipped" }),
      link(rolledAway, moved),
      // Cancelled: no customer to tell, sailed or rolled.
      link(cancelled, { status: "Cancelled Shipment" }),
      link(cancelledRolled, { ...moved, status: "Cancelled Shipment" }),
    ]);
    told.notices.ofKind.mockResolvedValue([]);
    const [onBoard] = (await service.board(COMPANY)).onTheWater;
    expect(onBoard).toMatchObject({ id: SAILING, notTold: 3, shortShipped: 1 });
    expect(await service.page(SAILING, COMPANY)).toMatchObject({ id: SAILING, notTold: onBoard!.notTold, shortShipped: onBoard!.shortShipped, direction: "import", costedContainers: [] });
    // The service could not be read: no short-shipped mark and no direction, never a 0 - the customers to tell are counted all the same.
    services.get.mockRejectedValue(new Error("db down"));
    const serviceUnread = await service.page(SAILING, COMPANY);
    expect(serviceUnread.notTold).toBe(3);
    expect(serviceUnread).not.toHaveProperty("shortShipped");
    expect(serviceUnread).not.toHaveProperty("direction");
    // The customers to tell could not be counted: no such mark, as on the board.
    services.get.mockResolvedValue(svc({ direction: "import" }));
    told.log.noticeLinksOf.mockRejectedValue(new Error("db down"));
    expect(await service.page(SAILING, COMPANY)).not.toHaveProperty("notTold");
    // As the other tests find them.
    repo.onTheWaterOfServices.mockResolvedValue([]);
    told.log.noticeLinksOf.mockResolvedValue([]);
    told.notices.ofKind.mockResolvedValue([]);
  });

  it("gives a sailing what is to be put right by hand on it, and no mark when that cannot be counted (Council Outlay 19, T2)", async () => {
    repo.get.mockResolvedValue(sailing());
    repo.boxShipments.mockResolvedValue([]);
    toPutRight.openOf.mockResolvedValue(new Map([[SAILING, 2]]));
    expect(await service.page(SAILING, COMPANY)).toMatchObject({ toPutRight: 2 });
    toPutRight.openOf.mockRejectedValue(new Error("db down"));
    expect(await service.page(SAILING, COMPANY)).not.toHaveProperty("toPutRight");
    toPutRight.openOf.mockResolvedValue(new Map());
    expect(await service.page(SAILING, COMPANY)).toMatchObject({ toPutRight: 0 });
  });

  it("gives managers the profit of the coming sailings only", async () => {
    repo.listByService.mockResolvedValue([sailing(), sailing({ id: OTHER, departureDate: "2026-10-01" })]);
    boxCosts.repo.listOf.mockResolvedValue([]);
    const profits = await service.boardProfits(COMPANY);
    expect(profits.map((p) => p.sailingId)).toEqual([SAILING]);
  });

  // Council Outlay 19, F6: beside the profit in the list of sailings and on the board, by the rule of the Earnings tab.
  it("says how many shipments of a sailing earn less than its service's minimum, in the list and on the board", async () => {
    repo.listByService.mockResolvedValue([sailing()]);
    boxCosts.repo.listOf.mockResolvedValue([]);
    const low = shipment();
    repo.boxShipments.mockResolvedValue([low]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [low]]]));
    expect((await service.boardProfits(COMPANY))[0]).not.toHaveProperty("belowFloor");
    services.minimums.mockResolvedValue(new Map([[SERVICE, 1_000_000]]));
    services.money.mockResolvedValue({ defaultBoxCosts: null, minEarningPerWm: 1_000_000 });
    const tab = (await service.earnings(SAILING, COMPANY)).belowFloor;
    expect(tab).toBe(1);
    expect((await service.boardProfits(COMPANY))[0]).toMatchObject({ belowFloor: tab });
    expect((await service.profits(SERVICE, COMPANY))[0]).toMatchObject({ belowFloor: tab });
  });

  it("finds services and sailings by every word typed, as the asker sees the services", async () => {
    expect((await service.searchMain(COMPANY, "user", "shanghai import", 5)).items.map((i) => [i.kind, i.title])).toEqual([["service", "Import from Shanghai"], ["sailing", "WEEK 51"]]);
    expect(services.list).toHaveBeenLastCalledWith(COMPANY, "user");
    expect((await service.searchMain(COMPANY, "manager", "week 51", 5)).items).toMatchObject([{ kind: "sailing", id: SAILING, serviceId: SERVICE, serviceLabel: "Import from Shanghai", pol: "Shanghai (CNSHA)" }]);
    expect(await service.searchMain(COMPANY, "user", "rotterdam", 5)).toEqual({ items: [], total: 0 });
    expect(await service.searchMain(COMPANY, "user", "shanghai", 1)).toMatchObject({ total: 2, items: [{ kind: "service" }] });
  });
});

describe("cargo changed since linked (Council Outlay 14, C4)", () => {
  const A = "00000000-0000-4000-8000-0000000000c1";
  // A 40' HC is planned to about 65 cbm: 70 cbm is over.
  const big = () => shipment({ id: A, jobNumber: "CZLCL1", totalVolumeCbm: "70", linkedWeightKg: "1000.0", linkedVolumeCbm: "60.000" });
  beforeEach(() => {
    repo.sailingsOf.mockResolvedValue([{ shipmentId: A, sailingId: SAILING, serviceId: SERVICE, vessel: "WEEK 51", voyage: "" }]);
    repo.peopleOf.mockResolvedValue({ jobNumber: "CZLCL1", personInCharge: "pic@x.cz", holidayCover: "" });
    chat.users.mockResolvedValue([
      { id: "u-pic", email: "pic@x.cz", displayName: "Jana" },
      { id: "u-maker", email: "maker@x.cz", displayName: "Petr" },
    ]);
  });

  it("remembers what a linked shipment counts on the day it is linked", async () => {
    repo.shipmentsToLink.mockImplementation(async (asked: string[]) => asked.map((id) => ({ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" })));
    repo.sailingsOf.mockResolvedValue([]);
    repo.link.mockResolvedValue("linked");
    repo.boxShipments.mockResolvedValue([shipment({ id: A, totalWeightTons: "1", totalVolumeCbm: "2" })]);
    await service.linkShipments(SAILING, [A], USER);
    expect(repo.rememberLinked).toHaveBeenCalledWith(SAILING, COMPANY, [expect.objectContaining({ shipmentId: A, weightKg: 1000, volumeCbm: 2 })]);
    // Within its limits and nobody told: the mark is left alone.
    expect(repo.setOverNotified).not.toHaveBeenCalled();
  });

  const OTHER_USER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";

  describe("a Short-shipped shipment and the box's limit (owner's decision, 31 Dec 2026)", () => {
    const [big, other] = ["00000000-0000-4000-8000-0000000000d1", "00000000-0000-4000-8000-0000000000d2"];
    const cargo = (id: string, cbm: string, more = {}) => shipment({ id, jobNumber: id.slice(-2), totalWeightTons: "5", totalVolumeCbm: cbm, ...more });

    it("frees its room: the box marked as told it is over is within its limits again", async () => {
      repo.get.mockResolvedValue(sailing({ overNotified: true }));
      repo.setLoadStates.mockResolvedValue(true);
      repo.boxShipments.mockResolvedValue([cargo(big, "60", { loadState: "short_shipped" }), cargo(other, "20")]);
      await service.setLoadStates(SAILING, [big], "short_shipped", USER);
      expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
    });

    it("is never what took the box over: a change of its cargo tells nobody", async () => {
      repo.get.mockResolvedValue(sailing());
      repo.boxShipments.mockResolvedValue([cargo(big, "90"), cargo(other, "20", { loadState: "short_shipped" })]);
      await service.cargoChanged(other, COMPANY, OTHER_USER);
      expect(repo.claimOverNotice).not.toHaveBeenCalled();
      expect(chat.post).not.toHaveBeenCalled();
    });
  });

  describe("dangerous goods declared after linking (Owl Council 2, C10)", () => {
    const dg = (more = {}) => shipment({ id: A, jobNumber: "CZLCL00000042", dangerous: "Yes", dangerousAtLink: false, cargoDimensions: [{ pieces: "2", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "100", volumePerPcM3: null, stackable: "", adrUn: "1263", adrClass: "3" }], ...more });

    it("remembers on the link whether the shipment was dangerous goods on the day it was linked", async () => {
      repo.shipmentsToLink.mockImplementation(async (asked: string[]) => asked.map((id) => ({ id, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" })));
      repo.sailingsOf.mockResolvedValue([]);
      repo.link.mockResolvedValue("linked");
      repo.boxShipments.mockResolvedValue([shipment({ id: A })]);
      await service.linkShipments(SAILING, [A], USER);
      expect(repo.rememberLinked).toHaveBeenLastCalledWith(SAILING, COMPANY, [expect.objectContaining({ shipmentId: A, dangerous: false })]);
    });

    it("tells the Person in Charge and the sailing's maker once, naming the goods, when it turns dangerous afterwards", async () => {
      repo.boxShipments.mockResolvedValue([dg()]);
      repo.claimDangerousNotice.mockResolvedValue(true);
      await service.cargoChanged(A, COMPANY, OTHER_USER);
      expect(repo.claimDangerousNotice).toHaveBeenCalledWith(SAILING, A, COMPANY);
      expect(chat.post).toHaveBeenCalledTimes(1);
      const [, posted] = chat.post.mock.calls[0] as unknown as [string, { message: string; mentionedUserIds: string[]; authorId: string }];
      expect(posted.message).toContain("CZLCL1 is now dangerous goods (UN 1263 · class 3). It was not when it was linked to Co-Loading sailing WEEK 51.");
      expect(posted.mentionedUserIds).toContain("u-maker");
      expect(posted.authorId).toBe(OTHER_USER);
      // Told already: the claim is not given, and nothing more is written.
      repo.claimDangerousNotice.mockResolvedValue(false);
      await service.cargoChanged(A, COMPANY, OTHER_USER);
      expect(chat.post).toHaveBeenCalledTimes(1);
    });

    it("tells the admins as well as the managers once the box has sailed, and no other user (CO31-1919)", async () => {
      repo.get.mockResolvedValue(sailing({ stage: "departed" }));
      repo.boxShipments.mockResolvedValue([dg()]);
      repo.claimDangerousNotice.mockResolvedValue(true);
      const user = (id: string, role: string) => ({ id, email: `${id}@x.cz`, displayName: id, role });
      chat.usersWithRoles.mockResolvedValueOnce([user("u-manager", "manager"), user("u-admin", "admin"), user("u-plain", "user"), user("u-floor", "warehouse")]);
      await service.cargoChanged(A, COMPANY, OTHER_USER);
      const [, posted] = chat.post.mock.calls[0] as unknown as [string, { mentionedUserIds: string[] }];
      expect(posted.mentionedUserIds).toEqual(expect.arrayContaining(["u-manager", "u-admin"]));
      expect(posted.mentionedUserIds).not.toContain("u-plain");
      expect(posted.mentionedUserIds).not.toContain("u-floor");
    });

    it("tells it once a shipment that turned dangerous while Short-shipped is marked back into the box, and not when it is taken out", async () => {
      repo.setLoadStates.mockResolvedValue(true);
      repo.claimDangerousNotice.mockResolvedValue(true);
      // Out of the box, its change told nobody.
      repo.boxShipments.mockResolvedValue([dg({ loadState: "short_shipped" })]);
      await service.cargoChanged(A, COMPANY, OTHER_USER);
      await service.setLoadStates(SAILING, [A], "short_shipped", { userID: OTHER_USER, companyID: COMPANY, role: "manager" });
      expect(chat.post).not.toHaveBeenCalled();
      // Back in it, with another dangerous one of the box nobody marked now.
      repo.boxShipments.mockResolvedValue([dg({ loadState: "in_hub" }), dg({ id: "00000000-0000-4000-8000-0000000000b7", loadState: "in_hub" })]);
      expect(await service.setLoadStates(SAILING, [A], "in_hub", { userID: OTHER_USER, companyID: COMPANY, role: "manager" })).toEqual({ marked: 1 });
      expect(repo.claimDangerousNotice.mock.calls).toEqual([[SAILING, A, COMPANY]]);
      expect(chat.post).toHaveBeenCalledTimes(1);
      expect((chat.post.mock.calls[0] as unknown as [string, { message: string }])[1].message).toContain("is now dangerous goods (UN 1263 · class 3)");
      // The mark stands when the box cannot be read for it.
      repo.boxShipments.mockRejectedValueOnce(new Error("down"));
      expect(await service.setLoadStates(SAILING, [A], "loaded", { userID: OTHER_USER, companyID: COMPANY, role: "manager" })).toEqual({ marked: 1 });
    });

    it("tells it when a handling agent marks it back, whose account may not read our users", async () => {
      repo.setLoadStates.mockResolvedValue(true);
      repo.claimDangerousNotice.mockResolvedValue(true);
      repo.boxShipments.mockResolvedValue([dg({ loadState: "booked" })]);
      await service.setLoadStates(SAILING, [A], "booked", { userID: OTHER_USER, companyID: COMPANY, role: "agent" });
      expect(chat.users).toHaveBeenLastCalledWith({ userID: "u-system", companyID: COMPANY, role: "user" });
      expect(chat.post).toHaveBeenCalledTimes(1);
    });

    it("tells nothing for one dangerous when it was linked, one whose link remembers nothing, or a cancelled one", async () => {
      for (const quiet of [dg({ dangerousAtLink: true }), dg({ dangerousAtLink: null }), dg({ status: "Cancelled Shipment" }), shipment({ id: A, dangerousAtLink: false })]) {
        repo.boxShipments.mockResolvedValue([quiet]);
        await service.cargoChanged(A, COMPANY, OTHER_USER);
      }
      expect(repo.claimDangerousNotice).not.toHaveBeenCalled();
      expect(chat.post).not.toHaveBeenCalled();
    });

    it("tells once more, with the full details, by the save that completes a half-filled line after the first message (CO31-3177)", async () => {
      const cargoLine = (adrUn: string | null, adrClass: string | null) => ({ pieces: "2", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", packageType: "", stackable: "", adrUn, adrClass });
      const save = { before: [cargoLine("1263", null)], after: [cargoLine("1263", "3")] };
      const first = "CZLCL1 is now dangerous goods (UN 1263). It was not when it was linked to Co-Loading sailing WEEK 51.";
      repo.boxShipments.mockResolvedValue([dg()]);
      repo.claimDangerousNotice.mockResolvedValue(false);
      repo.dangerousToldAt.mockResolvedValue(new Date("2026-11-20T10:00:00Z"));
      try {
        chat.messages = [first];
        await service.cargoChanged(A, COMPANY, OTHER_USER, false, save);
        expect(chat.post).toHaveBeenCalledTimes(1);
        const second = (chat.post.mock.calls[0] as unknown as [string, { message: string }])[1].message;
        expect(second).toContain("CZLCL1: the details of its dangerous goods (UN 1263 · class 3) are filled in now. It is on Co-Loading sailing WEEK 51.");
        // Said already: the same save delivered again says nothing more.
        chat.messages = [first, second];
        await service.cargoChanged(A, COMPANY, OTHER_USER, false, save);
        // Nor does a first message that named it in full.
        chat.messages = ["CZLCL1 is now dangerous goods (UN 1263 · class 3). It was not when it was linked to Co-Loading sailing WEEK 51."];
        await service.cargoChanged(A, COMPANY, OTHER_USER, false, save);
        // Nor a line that was complete before, cleared and filled again.
        chat.messages = [first];
        chat.history.mockResolvedValueOnce([
          { oldValue: JSON.stringify(save.before), newValue: JSON.stringify(save.after), changedAt: new Date("2026-11-20T12:00:00Z") },
          { oldValue: JSON.stringify([cargoLine("1263", "8")]), newValue: JSON.stringify(save.before), changedAt: new Date("2026-11-20T11:00:00Z") },
        ]);
        await service.cargoChanged(A, COMPANY, OTHER_USER, false, save);
        expect(chat.post).toHaveBeenCalledTimes(1);
      } finally {
        chat.messages = [];
      }
    });

    it("gives the claim back when the line cannot be written, and never fails the shipment's save", async () => {
      repo.boxShipments.mockResolvedValue([dg()]);
      repo.claimDangerousNotice.mockResolvedValue(true);
      chat.post.mockRejectedValueOnce(new Error("chat down"));
      await expect(service.cargoChanged(A, COMPANY, OTHER_USER)).resolves.toBeUndefined();
      expect(repo.unclaimDangerousNotice).toHaveBeenCalledWith(SAILING, A, COMPANY);
    });
  });

  it("tells the Person in Charge and the sailing's maker when a change takes the box over, once", async () => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.claimOverNotice.mockResolvedValue(true);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(repo.claimOverNotice).toHaveBeenCalledWith(SAILING, COMPANY);
    expect(repo.setOverNotified).not.toHaveBeenCalled();
    expect(chat.post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ shipmentId: A, authorId: OTHER_USER, mentionedUserIds: ["u-pic", "u-maker"] }));
    expect(chat.post.mock.calls[0]![1].message).toContain("Co-Loading sailing WEEK 51 is now over its limit: volume 70 of");
    expect(chat.post.mock.calls[0]![1].message).toContain("+10 cbm since linked");
    // Already told: a later change of the still-over box says nothing more.
    vi.clearAllMocks();
    repo.get.mockResolvedValue(sailing({ overNotified: true }));
    repo.boxShipments.mockResolvedValue([big()]);
    repo.sailingsOf.mockResolvedValue([{ shipmentId: A, sailingId: SAILING, serviceId: SERVICE, vessel: "WEEK 51", voyage: "" }]);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(chat.post).not.toHaveBeenCalled();
    expect(repo.claimOverNotice).not.toHaveBeenCalled();
    expect(repo.setOverNotified).not.toHaveBeenCalled();
  });

  it("a move into a box it overfills sets no mark, so the next change of its cargo is told", async () => {
    const at70 = (more = {}) => shipment({ id: A, jobNumber: "CZLCL1", totalWeightTons: "1", totalVolumeCbm: "70", linkedWeightKg: "1000.0", linkedVolumeCbm: "70.000", ...more });
    repo.get.mockImplementation(async (id: string) => sailing({ id }));
    repo.shipmentsToLink.mockResolvedValue([{ id: A, jobNumber: "CZLCL1", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" }]);
    repo.moveMany.mockResolvedValue("moved");
    repo.boxShipments.mockResolvedValue([at70()]);
    repo.claimOverNotice.mockResolvedValue(true);
    await service.moveShipments(SAILING, [A], OTHER, "Box full", USER);
    expect(repo.setOverNotified).not.toHaveBeenCalled();
    // Saved with the same cargo - its status, say: nothing is said.
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(chat.post).not.toHaveBeenCalled();
    // Brought back from cancelled, or its cargo grew: told.
    await service.cargoChanged(A, COMPANY, OTHER_USER, true);
    expect(chat.post).toHaveBeenCalledTimes(1);
    repo.boxShipments.mockResolvedValue([at70({ totalVolumeCbm: "72" })]);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(chat.post).toHaveBeenCalledTimes(2);
  });

  it("tells once of two saves at one moment: the one that does not claim the telling posts nothing", async () => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.claimOverNotice.mockResolvedValue(false);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(chat.post).not.toHaveBeenCalled();
    expect(repo.setOverNotified).not.toHaveBeenCalled();
  });

  it("gives the claim back when the line cannot be written, so the next change tells", async () => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.claimOverNotice.mockResolvedValue(true);
    chat.post.mockRejectedValueOnce(new Error("insert failed"));
    await expect(service.cargoChanged(A, COMPANY, OTHER_USER)).resolves.toBeUndefined();
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
  });

  it("claims nothing when the people to tell cannot be read: nobody was told, so the mark stays unset", async () => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.claimOverNotice.mockResolvedValue(true);
    chat.users.mockRejectedValueOnce(new Error("auth down"));
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(repo.claimOverNotice).not.toHaveBeenCalled();
    expect(chat.post).not.toHaveBeenCalled();
  });

  it("writes a change no person made as the company's service identity, tagging everyone it concerns", async () => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.claimOverNotice.mockResolvedValue(true);
    await service.cargoChanged(A, COMPANY, "");
    expect(chat.post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ authorId: "u-system", mentionedUserIds: ["u-pic", "u-maker"] }));
  });

  it("clears the mark once the box is back within its limits, and says nothing for a shipment on no sailing", async () => {
    repo.get.mockResolvedValue(sailing({ overNotified: true }));
    repo.boxShipments.mockResolvedValue([shipment({ id: A, totalVolumeCbm: "10" })]);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
    expect(chat.post).not.toHaveBeenCalled();
    vi.clearAllMocks();
    repo.sailingsOf.mockResolvedValue([]);
    await service.cargoChanged(A, COMPANY, OTHER_USER);
    expect(repo.get).not.toHaveBeenCalled();
  });

  it("never fails the shipment's save when the box cannot be read", async () => {
    repo.boxShipments.mockRejectedValue(new Error("db down"));
    await expect(service.cargoChanged(A, COMPANY, OTHER_USER)).resolves.toBeUndefined();
  });
});

describe("a service's money settings on its sailings (Council Outlay 14, B4)", () => {
  it("gives a new sailing the service's default box costs on each of its containers", async () => {
    const defaults = [
      { kind: "origin", amount: null, currency: "EUR", note: "" },
      { kind: "ocean", amount: 2100, currency: "USD", note: "" },
      { kind: "destination", amount: 300, currency: "EUR", note: "terminal" },
    ];
    // Whatever an earlier test left this stand-in doing is taken off first.
    boxCosts.repo.save.mockReset();
    boxCosts.repo.save.mockResolvedValue(undefined);
    services.requireOpen.mockResolvedValue({ id: SERVICE, defaultBoxCosts: defaults, minEarningPerWm: null });
    repo.create.mockResolvedValue(sailing({ containerCount: 2 }));
    await service.create(SERVICE, { vessel: "WEEK 2", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 2 }, USER);
    expect(boxCosts.repo.save).toHaveBeenCalledTimes(2);
    // Set by nobody: the service gave them, so they lock neither Edit sailing nor a removal (coLoadingBoxCost.repository costedContainers).
    expect(boxCosts.repo.save).toHaveBeenCalledWith(SAILING, COMPANY, 1, expect.arrayContaining([expect.objectContaining({ kind: "ocean", amount: 2100, currency: "USD", note: "Service default" }), expect.objectContaining({ kind: "destination", note: "terminal" })]), null, { id: null, name: "Service default" });
    // A cost the service has no amount for is not called its default.
    expect(boxCosts.repo.save.mock.calls[0]![3]).toContainEqual({ kind: "origin", amount: null, currency: "EUR", note: "" });
    expect(boxCosts.repo.save).toHaveBeenCalledWith(SAILING, COMPANY, 2, expect.anything(), null, expect.anything());
  });

  it("makes the sailing all the same when it has no defaults, or when they cannot be written", async () => {
    boxCosts.repo.save.mockReset();
    services.requireOpen.mockResolvedValue({ id: SERVICE });
    repo.create.mockResolvedValue(sailing());
    const input = { vessel: "WEEK 2", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" };
    expect((await service.create(SERVICE, input, USER)).id).toBe(SAILING);
    expect(boxCosts.repo.save).not.toHaveBeenCalled();
    services.requireOpen.mockResolvedValue({ id: SERVICE, defaultBoxCosts: [{ kind: "ocean", amount: 1, currency: "EUR", note: "" }] });
    boxCosts.repo.save.mockRejectedValue(new Error("db down"));
    expect((await service.create(SERVICE, input, USER)).id).toBe(SAILING);
  });

  it("marks the rows below the service's minimum on the sailing's earnings, and none it cannot judge", async () => {
    const [rich, poor, unpriced, unrated] = [shipment(), shipment(), shipment(), shipment()];
    repo.boxShipments.mockResolvedValue([rich, poor, unpriced, unrated]);
    // 2 W/M each (2 cbm): 50,000 CZK at 25 is 1,000 EUR per W/M; 5,000 CZK is 100.
    invoicing._internalCoLoadingMoney.mockResolvedValue({
      items: [
        money(rich.id, 50000),
        money(poor.id, 5000),
        { ...money(unpriced.id, 0), sellingLines: 0 },
        { ...money(unrated.id, 5000), missingCurrencies: ["USD"] },
      ],
    });
    services.money.mockResolvedValue({ defaultBoxCosts: null, minEarningPerWm: 500 });
    const earnings = await service.earnings(SAILING, COMPANY);
    expect(earnings).toMatchObject({ minEarningPerWm: 500, belowFloor: 1 });
    expect(earnings.rows.filter((r) => r.belowFloor).map((r) => r.shipmentId)).toEqual([poor.id]);
  });
});

describe("the box's \"told that it is over\" mark follows every change of the box (Council Outlay 14, C4)", () => {
  const A = "00000000-0000-4000-8000-0000000000d1";
  // A 40' HC is planned to about 65 cbm: 70 cbm is over in one container, within in two.
  const big = () => shipment({ id: A, totalVolumeCbm: "70" });
  const svc = { id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null, closedAt: null };
  beforeEach(() => {
    repo.boxShipments.mockResolvedValue([big()]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [big()]]]));
  });

  it("is cleared, quietly, when Edit sailing gives the box room enough, and set when it takes the box over", async () => {
    const edited = sailing({ containerCount: 2, overNotified: true });
    repo.setDetailsRecorded.mockResolvedValue(edited);
    repo.get.mockResolvedValue(edited);
    await service.setDetails(SAILING, { containerCount: 2, cutoffDate: null }, MANAGER);
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
    const smaller = sailing({ containerCount: 1, overNotified: false });
    repo.setDetailsRecorded.mockResolvedValue(smaller);
    repo.get.mockResolvedValue(smaller);
    await service.setDetails(SAILING, { containerCount: 1, cutoffDate: null }, MANAGER);
    expect(repo.setOverNotified).toHaveBeenLastCalledWith(SAILING, COMPANY, true);
    expect(chat.post).not.toHaveBeenCalled();
  });

  it("is cleared when a shipment taken off, or deleted, brings the box back within its limits", async () => {
    repo.get.mockResolvedValue(sailing({ overNotified: true }));
    repo.boxShipments.mockResolvedValue([shipment({ totalVolumeCbm: "10" })]);
    repo.unlink.mockResolvedValue(true);
    await service.unlinkShipment(SAILING, A, USER);
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
    vi.clearAllMocks();
    repo.dropDeletedShipment.mockResolvedValue(SAILING);
    await service.shipmentDeleted(A, COMPANY, "u-user");
    expect(repo.dropDeletedShipment).toHaveBeenCalledWith(A, COMPANY, { id: "u-user", name: "Jana Nová" });
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
    // The name of who deleted it cannot be read: the link is dropped all the same, without it.
    names.userNameOf.mockRejectedValueOnce(new Error("auth is down"));
    await service.shipmentDeleted(A, COMPANY, "u-user");
    expect(repo.dropDeletedShipment).toHaveBeenLastCalledWith(A, COMPANY, { id: "u-user", name: "" });
    // A shipment on no sailing leaves no box.
    vi.clearAllMocks();
    repo.dropDeletedShipment.mockResolvedValue(null);
    await service.shipmentDeleted(A, COMPANY);
    expect(repo.get).not.toHaveBeenCalled();
  });

  it("follows a service's new inland weight on its sailings still to come", async () => {
    services.setInlandWeight.mockResolvedValue({ ...svc, inlandWeightKg: 1000 });
    repo.comingOfServices.mockResolvedValue([sailing()]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ totalWeightTons: "1.5" })]]]));
    expect(await service.setInlandWeight(SERVICE, 1000, COMPANY)).toMatchObject({ inlandWeightKg: 1000 });
    expect(services.setInlandWeight).toHaveBeenCalledWith(SERVICE, 1000, COMPANY, undefined, undefined);
    expect(repo.comingOfServices).toHaveBeenCalledWith([SERVICE], COMPANY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, true);
    expect(chat.post).not.toHaveBeenCalled();
  });

  it("follows the company's new planning share on the open services' sailings still to come", async () => {
    services.saveSettings.mockResolvedValue({ planningVolumePct: 100 });
    services.list.mockResolvedValue([svc]);
    services.planningVolumePct.mockResolvedValue(100);
    repo.comingOfServices.mockResolvedValue([sailing({ overNotified: true })]);
    // With the share the dialog showed.
    expect(await service.savePlanningPct(100, MANAGER, 85)).toMatchObject({ planningVolumePct: 100 });
    expect(services.saveSettings).toHaveBeenCalledWith(100, MANAGER, 85);
    expect(services.list).toHaveBeenCalledWith(COMPANY, "user");
    // At 100% a 40' HC takes about 76 cbm: 70 is within.
    expect(repo.setOverNotified).toHaveBeenCalledWith(SAILING, COMPANY, false);
  });

  it("never fails the save when the boxes cannot be read", async () => {
    services.setInlandWeight.mockResolvedValue(svc);
    repo.comingOfServices.mockResolvedValue([sailing()]);
    repo.boxShipmentsOf.mockRejectedValue(new Error("db down"));
    await expect(service.setInlandWeight(SERVICE, null, COMPANY)).resolves.toMatchObject({ id: SERVICE });
  });
});

describe("the trend, the board's profits, the box for the planner and a plan's reference: what is read", () => {
  const svc = { id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null, closedAt: null, origin: "", destination: "", note: "" };
  beforeEach(() => {
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    boxCosts.repo.listOf.mockResolvedValue([]);
  });

  it("works out the trend from the last eight sailings that left only, the oldest first (B5)", async () => {
    // Set Departed: a box past its date with nothing counted in it and never Departed most likely never sailed and is left out of the trend (Test Council S2-07).
    const left = Array.from({ length: 10 }, (_, i) => sailing({ id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`, vessel: `WEEK ${i + 1}`, departureDate: `2025-0${Math.floor(i / 3) + 1}-1${i % 3}`, stage: "departed" }));
    repo.listByService.mockResolvedValue([sailing({ id: OTHER, vessel: "WEEK 60", departureDate: "2099-01-01" }), ...left]);
    const trend = await service.trend(SERVICE, COMPANY);
    expect(trend.sailings.map((s) => s.name)).toEqual(["WEEK 3", "WEEK 4", "WEEK 5", "WEEK 6", "WEEK 7", "WEEK 8", "WEEK 9", "WEEK 10"]);
    const read = repo.boxShipmentsOf.mock.calls[0]![0] as string[];
    expect(read).toHaveLength(8);
    expect(read).not.toContain(OTHER);
    expect(boxCosts.repo.listOf).toHaveBeenCalledWith(read, COMPANY);
    // Every one of them was set to Departed: none can be a box that never sailed, so none is counted first.
    expect(repo.countedShipmentsOf).not.toHaveBeenCalled();
  });

  it("leaves a box that never sailed out before it picks the eight, so eight show when eight sailed (Review money minor 6)", async () => {
    // Ten sailings left by their date and never set to Departed, and one set to Departed; WEEK 9's box holds nothing.
    const left = Array.from({ length: 10 }, (_, i) => sailing({ id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`, vessel: `WEEK ${i + 1}`, departureDate: `2025-0${Math.floor(i / 3) + 1}-1${i % 3}` }));
    const departed = sailing({ id: OTHER, vessel: "WEEK 11", departureDate: "2025-05-01", stage: "departed" });
    repo.listByService.mockResolvedValue([departed, ...left]);
    repo.countedShipmentsOf.mockResolvedValueOnce(new Map(left.filter((_, i) => i !== 8).map((s) => [s.id, 2])));
    repo.boxShipmentsOf.mockResolvedValue(new Map([departed, ...left].map((s) => [s.id, [shipment(), shipment()]])));
    const trend = await service.trend(SERVICE, COMPANY);
    // Counted first, and only for the sailings left by their date: one set to Departed sailed whatever it holds.
    expect(repo.countedShipmentsOf).toHaveBeenCalledWith(left.map((s) => s.id), COMPANY, "Cancelled Shipment");
    expect(trend.sailings.map((s) => s.name)).toEqual(["WEEK 3", "WEEK 4", "WEEK 5", "WEEK 6", "WEEK 7", "WEEK 8", "WEEK 10", "WEEK 11"]);
    expect(trend.notSailed).toBe(1);
    // The money of the eight only.
    expect(repo.boxShipmentsOf.mock.calls[0]![0]).toHaveLength(8);
    expect(repo.boxShipmentsOf.mock.calls[0]![0]).not.toContain(left[8]!.id);
  });

  it("works out the board's profits for the sailings still to come only, together", async () => {
    services.list.mockResolvedValue([svc]);
    repo.comingOfServices.mockResolvedValue([sailing()]);
    const profits = await service.boardProfits(COMPANY);
    expect(profits.map((p) => p.sailingId)).toEqual([SAILING]);
    expect(repo.listByService).not.toHaveBeenCalled();
    expect(repo.boxShipmentsOf).toHaveBeenCalledWith([SAILING], COMPANY);
    expect(boxCosts.repo.listOf).toHaveBeenCalledWith([SAILING], COMPANY);
  });

  it("gives the planner the box's shipments under their job numbers, the cancelled and Short-shipped left out (C1)", async () => {
    services.get.mockResolvedValue(svc);
    repo.boxShipments.mockResolvedValue([shipment({ jobNumber: "CZLCL2", pcs: "4", totalWeightTons: "2" }), shipment({ jobNumber: "CZLCL1", status: "Cancelled Shipment" }), shipment({ jobNumber: "CZLCL3", loadState: "short_shipped" })]);
    const cargo = await service.planCargo(SAILING, COMPANY);
    expect(repo.boxShipments).toHaveBeenCalledWith(SAILING, COMPANY);
    expect(cargo).toMatchObject({ sailingId: SAILING, serviceId: SERVICE, reference: "WEEK 51 · Import from Shanghai", containerType: "40' HC", containerCount: 1 });
    expect(cargo.shipments).toMatchObject([{ jobNumber: "CZLCL2", totalsOnly: true, lines: [{ pieces: 4, weightPerPcKg: 500 }] }]);
    repo.get.mockResolvedValue(null);
    await expect(service.planCargo(SAILING, COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });

  it("names a plan's sailing without its service when the service is not found, and fails when the service cannot be read", async () => {
    services.get.mockRejectedValue(APIError.notFound("Service not found"));
    expect(await service.referenceOf(SAILING, COMPANY)).toBe("WEEK 51");
    services.get.mockRejectedValue(new Error("db down"));
    await expect(service.referenceOf(SAILING, COMPANY)).rejects.toThrow("db down");
    repo.get.mockResolvedValue(null);
    expect(await service.referenceOf(SAILING, COMPANY)).toBeNull();
  });
});

describe("the month view, the accrual list and the screening mark: what is read (Owl Council 2, M4, F10, C9)", () => {
  const svc = { id: SERVICE, name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", mode: "sea_lcl", inlandWeightKg: null, closedAt: null, origin: "", destination: "", note: "" };
  const ACME = "a0000000-0000-4000-8000-000000000001";
  const NINGBO = "b0000000-0000-4000-8000-000000000002";
  const party = (sailingId: string, more = {}) => ({ sailingId, shipmentId: "s1", jobNumber: "CZLCL1", status: "Booked [IMP]", customerId: ACME, customer: "Acme", shipperId: null, shipper: "Typed Shipper", consigneeId: NINGBO, consignee: "Ningbo", ...more });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T10:00:00Z"));
    services.list.mockResolvedValue([svc]);
    services.get.mockResolvedValue(svc);
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    repo.comingOfServices.mockResolvedValue([sailing()]);
    repo.waitingByKind.mockResolvedValue([]);
    boxCosts.repo.listOf.mockResolvedValue([]);
    customers._internalScreeningOf.mockResolvedValue({
      parties: [
        { id: ACME, companyName: "Acme s.r.o.", result: "match", screenedAt: "2026-11-01T08:00:00Z" },
        { id: NINGBO, companyName: "Ningbo Tools", result: "clear", screenedAt: "2026-06-01T08:00:00Z" },
      ],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    repo.partiesOf.mockResolvedValue([]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [] });
  });

  it("marks the board's sailings with the parties not screened and those that matched, asking the Customer Database once", async () => {
    repo.partiesOf.mockResolvedValue([party(SAILING)]);
    const board = await service.board(COMPANY);
    expect(repo.partiesOf).toHaveBeenCalledWith([SAILING], COMPANY);
    expect(customers._internalScreeningOf).toHaveBeenCalledTimes(1);
    // The names typed by hand go with the ids (Review money M2): a company of the same name that matched is a match of the name.
    expect(customers._internalScreeningOf).toHaveBeenCalledWith({ customerIds: [ACME, NINGBO], nameKeys: ["typed shipper"], withDeleted: true });
    // Acme matched; the shipper typed by hand has no screening recorded yet.
    expect(board.sailings[0]!.screening).toEqual({ unscreened: 1, hits: 1 });
    // The Customer Database did not answer (Test Council S2-15): the board says it could not be read - it no
    // longer leaves the mark out, which read as "no marks" and hid a match - and nothing is counted as 0 for sure.
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    expect((await service.board(COMPANY)).sailings[0]!.screening).toEqual({ unscreened: 0, hits: 0, read: false });
    // A match recorded for a party typed by hand is known all the same: it stays on the board.
    repo.partiesOf.mockResolvedValue([party(SAILING, { typed: [{ nameKey: "typed shipper", result: "match", lists: "OFAC", note: "SDN entry", by: "petra@ourfuture.biz", at: "2026-11-20T08:00:00Z" }] })]);
    expect((await service.board(COMPANY)).sailings[0]!.screening).toEqual({ unscreened: 0, hits: 1, read: false });
  });

  it("counts a screening recorded for a party typed by hand like a company's (Test Council S2-Q3)", async () => {
    repo.partiesOf.mockResolvedValue([party(SAILING, { typed: [{ nameKey: "typed shipper", result: "clear", lists: "EU, UN, OFAC", note: "", by: "petra@ourfuture.biz", at: "2026-11-20T08:00:00Z" }] })]);
    // Only Acme's match is left: the typed shipper is screened and clear.
    expect((await service.board(COMPANY)).sailings[0]!.screening).toEqual({ unscreened: 0, hits: 1 });
    const typed = (await service.screening(SAILING, COMPANY)).parties.find((p) => p.name === "Typed Shipper");
    expect(typed).toMatchObject({ customerId: null, state: "clear", recorded: { result: "clear", by: "petra@ourfuture.biz", at: "2026-11-20T08:00:00Z" } });
  });

  it("counts a typed name that reads as a Customer Database company that matched as a match, on the board, the card and the stage check's read (Review money M2)", async () => {
    repo.partiesOf.mockResolvedValue([party(SAILING)]);
    // The Customer Database's answer with the companies that matched by the names typed by hand.
    const answer = {
      parties: [
        { id: ACME, companyName: "Acme s.r.o.", result: "clear", screenedAt: "2026-11-01T08:00:00Z" },
        { id: NINGBO, companyName: "Ningbo Tools", result: "clear", screenedAt: "2026-06-01T08:00:00Z" },
      ],
      named: [{ id: "c0000000-0000-4000-8000-00000000000c", companyName: "TYPED  shipper", result: "match", screenedAt: "2026-11-02T08:00:00Z" }],
    };
    customers._internalScreeningOf.mockResolvedValue(answer);
    expect((await service.board(COMPANY)).sailings[0]!.screening).toEqual({ unscreened: 0, hits: 1 });
    const screening = await service.screening(SAILING, COMPANY);
    expect(screening).toMatchObject({ read: true, hits: 1, unscreened: 0 });
    expect(screening.parties.find((p) => p.name === "Typed Shipper")).toMatchObject({ customerId: null, state: "match", recorded: { company: { name: "TYPED  shipper" } } });
  });

  it("lists a sailing's parties with how each stands, and says when they could not be read", async () => {
    repo.partiesOf.mockResolvedValue([party(SAILING)]);
    const screening = await service.screening(SAILING, COMPANY);
    expect(screening.parties.map((p) => [p.name, p.roles, p.state])).toEqual([
      ["Acme s.r.o.", ["Customer"], "match"],
      ["Typed Shipper", ["Shipper"], "none"],
      ["Ningbo Tools", ["Consignee"], "clear"],
    ]);
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    expect(await service.screening(SAILING, COMPANY)).toEqual({ read: false, parties: [], unscreened: 0, hits: 0 });
  });

  // Test Council S2-Q1: this test used to read the month's departures only. A box is in the month of its tax date
  // now: the departures around the month are read, and each box's day is worked out from its shipments' dates.
  it("reads the accruals of the boxes whose tax date is in the month, of every service, a closed one's too, and refuses a month to come", async () => {
    const arrived = sailing({ departureDate: "2026-09-25", stage: "arrived" });
    const later = sailing({ id: OTHER, departureDate: "2026-10-23", stage: "departed" });
    repo.departedBetween.mockResolvedValue([arrived, later]);
    // The first left in September and arrived in October; the second left in October and arrives in December.
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-21" })]], [OTHER, [shipment({ estimatedArrival: "2026-12-04" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([{ sailingId: SAILING, containerNo: 1, kind: "ocean", amount: "2000", currency: "EUR", note: "" }]);
    const list = await service.accruals("2026-10", COMPANY);
    expect(repo.departedBetween).toHaveBeenCalledWith(COMPANY, "2026-06-03", "2026-12-15");
    expect(services.list).toHaveBeenCalledWith(COMPANY, "manager");
    // Only the box of the month is read for its money.
    expect(boxCosts.repo.listOf).toHaveBeenCalledWith([SAILING], COMPANY);
    expect(invoicing._internalCoLoadingMoney.mock.calls[0]![0].jobs).toHaveLength(1);
    // Its shipments' Costs carry nothing for the box: the estimate is to accrue.
    expect(list).toMatchObject({ month: "2026-10", monthOpen: false, sailings: 1, bookedInFull: 0 });
    expect(list.rows).toMatchObject([{ sailingId: SAILING, serviceName: "Import from Shanghai", name: "WEEK 51", group: "nothing_booked", accrualDate: "2026-10-21", accrualBasis: "arrival", booked: { czk: 0 } }]);
    expect(list.rows[0]!.toAccrue).toEqual(list.rows[0]!.estimate);
    await expect(service.accruals("2026-12", COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.accruals("October", COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("puts a box in the month its own cargo arrived, whatever dates the Short-shipped shipments have", async () => {
    repo.departedBetween.mockResolvedValue([sailing({ departureDate: "2026-09-25", stage: "arrived" })]);
    const behind = () => shipment({ actualArrival: "2026-11-20", loadState: "short_shipped" });
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-21" }), behind(), behind()]]]));
    boxCosts.repo.listOf.mockResolvedValue([{ sailingId: SAILING, containerNo: 1, kind: "ocean", amount: "2000", currency: "EUR", note: "" }]);
    expect((await service.accruals("2026-10", COMPANY)).rows).toMatchObject([{ sailingId: SAILING, accrualDate: "2026-10-21", accrualBasis: "arrival" }]);
  });

  it("reads each box's Master Job's lines in one call, with its service's direction and mode, and lists a box as not read when they cannot be read (Test Council S2-01)", async () => {
    const svcs = [{ ...svc, direction: "import" }, { ...svc, id: OTHER, name: "Export to New York", direction: "export", transitDays: 10, hubDays: 2 }];
    services.list.mockResolvedValue(svcs);
    const imported = sailing({ departureDate: "2026-10-02", stage: "arrived", masterJobId: "mj-1" });
    const exported = sailing({ id: "44444444-4444-4444-8444-444444444445", serviceId: OTHER, departureDate: "2026-10-30", stage: "departed", masterJobId: "mj-2" });
    repo.departedBetween.mockResolvedValue([imported, exported]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-28" })]], [exported.id, [shipment({ tradeDirection: "Export", actualDeparture: "2026-10-30" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([
      { sailingId: SAILING, containerNo: 1, kind: "ocean", amount: "1850", currency: "USD", note: "" },
      { sailingId: exported.id, containerNo: 1, kind: "ocean", amount: "900", currency: "EUR", note: "" },
    ]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines: [{ kind: "ocean", booked: true, currency: "USD", amount: 1850 }] }, { masterJobId: "mj-2", lines: [] }] });
    const list = await service.accruals("2026-10", COMPANY);
    expect(invoicing._internalCoLoadingMasterJobLines).toHaveBeenCalledTimes(1);
    expect(invoicing._internalCoLoadingMasterJobLines).toHaveBeenCalledWith({
      masterJobs: [
        { masterJobId: "mj-1", direction: "import", mode: "sea_lcl" },
        { masterJobId: "mj-2", direction: "export", mode: "sea_lcl" },
      ],
    });
    // The import's invoice is in (its other costs not set: incomplete); the export's ocean freight is to accrue, by its ATD.
    expect(list.rows.map((r) => [r.name, r.group, r.accrualBasis, r.direction])).toEqual([
      ["WEEK 51", "nothing_booked", "atd", "export"],
      ["WEEK 51", "incomplete", "arrival", "import"],
    ]);
    expect(list.rows[0]!.amounts).toEqual([{ currency: "EUR", estimate: 900, booked: 0, onExpected: 0, toAccrue: 900 }]);
    // Each shipment's own box lines are sorted by its sailing's service's direction (Review money minor 15).
    expect(invoicing._internalCoLoadingMoney.mock.calls[0]![0].jobs.map((j: { boxDirection?: string }) => j.boxDirection)).toEqual(["import", "export"]);
    invoicing._internalCoLoadingMasterJobLines.mockRejectedValue(new Error("down"));
    expect((await service.accruals("2026-10", COMPANY)).rows.map((r) => r.group)).toEqual(["not_read", "not_read"]);
  });

  // Mock test sheet of system-31, fault 1: the whole box was accrued here and, by its Master Job's lines, on Accounts Payable's Expected.
  it("accrues of a box only what its Master Job's lines without an invoice do not: those are on Accounts Payable's Expected list", async () => {
    repo.departedBetween.mockResolvedValue([sailing({ departureDate: "2026-10-02", stage: "arrived", masterJobId: "mj-1" })]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-28", masterJobId: "mj-1" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("origin", "0", "CZK"), cost("ocean", "1850", "USD"), cost("destination", "9000", "CZK")]);
    const answer = (lines: object[]) => invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-1", lines }] });
    // Ocean freight and 300 EUR of demurrage are typed on the Master Job; destination on the sailing only.
    answer([{ kind: "ocean", booked: false, currency: "USD", amount: 1850 }, { kind: "extra", booked: false, currency: "EUR", amount: 300 }]);
    const list = await service.accruals("2026-10", COMPANY);
    expect(list.rows).toMatchObject([{ group: "part_booked", extrasNotInvoiced: [{ currency: "EUR", amount: 300 }] }]);
    expect(list.rows[0]!.amounts).toEqual([
      { currency: "CZK", estimate: 9000, booked: 0, onExpected: 0, toAccrue: 9000 },
      { currency: "USD", estimate: 1850, booked: 0, onExpected: 1850, toAccrue: 0 },
    ]);
    expect(list).toMatchObject({ bookedInFull: 0, toAccrueCzk: 9000, toAccrueByCurrency: [{ currency: "CZK", amount: 9000 }] });
    // Both typed on the Master Job: nothing is left to accrue here, and the box still waits for its invoices.
    answer([{ kind: "ocean", booked: false, currency: "USD", amount: 1850 }, { kind: "destination", booked: false, currency: "CZK", amount: 9000 }]);
    expect(await service.accruals("2026-10", COMPANY)).toMatchObject({ bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [], rows: [{ group: "part_booked" }] });
  });

  it("reads no box from another sailing's Master Job: the box with none of its own is accrued in full, said so, and the invoices count once (Review money minor 1)", async () => {
    // WEEK 48 has its Master Job; WEEK 49 has none yet, and its one house was rolled on still on WEEK 48's Master Job.
    const week48 = sailing({ vessel: "WEEK 48", departureDate: "2026-10-02", stage: "arrived", masterJobId: "mj-48" });
    const week49 = sailing({ id: OTHER, vessel: "WEEK 49", departureDate: "2026-10-09", stage: "arrived" });
    repo.departedBetween.mockResolvedValue([week48, week49]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-28", masterJobId: "mj-48" })]], [OTHER, [shipment({ actualArrival: "2026-10-30", masterJobId: "mj-48" })]]]));
    repo.masterJobsOfSailings.mockResolvedValueOnce(new Set(["mj-48"]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "1850", "USD"), cost("ocean", "1850", "USD", { sailingId: OTHER })]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValue({ masterJobs: [{ masterJobId: "mj-48", lines: [{ kind: "ocean", booked: true, currency: "USD", amount: 1850 }] }] });
    const list = await service.accruals("2026-10", COMPANY);
    // Asked only about the Master Job WEEK 49's house is on; its lines are read once, for WEEK 48.
    expect(repo.masterJobsOfSailings).toHaveBeenCalledWith(["mj-48"], COMPANY);
    expect(invoicing._internalCoLoadingMasterJobLines).toHaveBeenCalledWith({ masterJobs: [{ masterJobId: "mj-48", direction: "", mode: "sea_lcl" }] });
    const row49 = list.rows.find((r) => r.sailingId === OTHER)!;
    expect(row49).toMatchObject({ group: "nothing_booked", masterJobLeftOut: "other_sailing", toAccrue: { czk: 37000, eur: 1480 } });
    expect(list.rows.find((r) => r.sailingId === SAILING)).toMatchObject({ masterJobLeftOut: null });
  });

  it("lists a sailing that left with no departure date by its shipments' dates, else in the running month - never on no month's list (Review money minor 8)", async () => {
    // Today is 26 November (the clock above). Both were set to Departed before "Departed" asked for the day.
    repo.departedBetween.mockResolvedValue([]);
    const blank = sailing({ departureDate: null, stage: "departed" });
    const eta = sailing({ id: OTHER, departureDate: null, stage: "arrived" });
    repo.leftWithoutDate.mockResolvedValueOnce([blank, eta]).mockResolvedValueOnce([blank, eta]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ estimatedArrival: null })]], [OTHER, [shipment({ estimatedArrival: "2026-10-20" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "2000.00"), cost("ocean", "1000.00", "EUR", { sailingId: OTHER })]);
    // Nothing dates the first: it is in the running month, said so; the second goes by its shipments' arrival.
    const november = await service.accruals("2026-11", COMPANY);
    expect(repo.leftWithoutDate).toHaveBeenCalledWith(COMPANY);
    // Review money M3 (the owner's "yes"): the second, October's and still not invoiced, stays on November's list too.
    expect(november.rows.map((r) => [r.sailingId, r.accrualBasis, r.accrualDate, r.departureDate, r.group, r.fromMonth])).toEqual([
      [SAILING, "none", "2026-11-26", null, "nothing_booked", undefined],
      [OTHER, "eta", "2026-10-20", null, "nothing_booked", "2026-10"],
    ]);
    expect(november.rows[0]!.toAccrue).toEqual({ czk: 50000, eur: 2000 });
    expect(november).toMatchObject({ sailings: 1, toAccrueCzk: 50000, earlier: { boxes: 1, toAccrueCzk: 25000 }, totalToAccrueCzk: 75000 });
    const october = await service.accruals("2026-10", COMPANY);
    expect(october.rows.map((r) => [r.sailingId, r.accrualBasis, r.accrualDate])).toEqual([[OTHER, "eta", "2026-10-20"]]);
  });

  it("tells a sailing with no departure date, never set to Departed, in the month its shipments' dates give, nothing accrued, its unconfirmed defaults named (CO31-2322, CO31-0458)", async () => {
    repo.departedBetween.mockResolvedValue([]);
    const forgotten = sailing({ departureDate: null, stage: "open" });
    const elsewhere = sailing({ id: OTHER, departureDate: null, stage: "closed" });
    repo.notDepartedWithDates.mockResolvedValueOnce([forgotten, elsewhere]);
    // The other's shipments mostly arrive in November: it is November's.
    const november = () => shipment({ estimatedArrival: "2026-11-05" });
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-20" })]], [OTHER, [shipment({ estimatedArrival: "2026-10-30" }), november(), november()]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "2000.00", "EUR", { updatedById: null }), cost("origin", "0.00", "EUR", { updatedById: "u-1" })]);
    const october = await service.accruals("2026-10", COMPANY);
    expect(repo.notDepartedWithDates).toHaveBeenCalledWith(COMPANY, "2026-10-01", "2026-10-31", "Cancelled Shipment");
    expect(october.rows).toMatchObject([{ sailingId: SAILING, group: "not_departed", accrualBasis: "arrival", accrualDate: "2026-10-20", toAccrue: null, unconfirmed: [{ containerNo: 1, kind: "ocean" }] }]);
    expect(october).toMatchObject({ sailings: 1, toAccrueCzk: 0, totalToAccrueCzk: 0 });
  });

  it("reads each box's \"All invoices are in\" in one go and holds it to its own sailing only (Review 2 money M2)", async () => {
    // Two boxes alike: Ocean Freight 1,850 USD estimated, 1,300 USD invoiced. A manager ticked the first one's.
    const first = sailing({ vessel: "WEEK 48", departureDate: "2026-10-02", stage: "arrived", masterJobId: "mj-1" });
    const second = sailing({ id: OTHER, vessel: "WEEK 49", departureDate: "2026-10-09", stage: "arrived", masterJobId: "mj-2" });
    repo.departedBetween.mockResolvedValue([first, second]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-28" })]], [OTHER, [shipment({ actualArrival: "2026-10-30" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "1850", "USD"), cost("ocean", "1850", "USD", { sailingId: OTHER })]);
    const invoiced = [{ kind: "ocean", booked: true, currency: "USD", amount: 1300 }];
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValueOnce({ masterJobs: [{ masterJobId: "mj-1", lines: invoiced }, { masterJobId: "mj-2", lines: invoiced }] });
    boxCosts.repo.invoicesInOf.mockResolvedValueOnce([{ id: "t1", lapsedAt: null, sailingId: SAILING, costKind: "ocean", invoiced: [{ currency: "USD", amount: 1300 }], confirmedByName: "Jana Nová", confirmedAt: new Date("2026-11-27T09:00:00Z") }]);
    const list = await service.accruals("2026-10", COMPANY);
    expect(boxCosts.repo.invoicesInOf).toHaveBeenCalledWith([SAILING, OTHER], COMPANY);
    const ocean = (sailingId: string) => list.rows.find((r) => r.sailingId === sailingId)!.costs.find((c) => c.kind === "ocean")!;
    expect(ocean(SAILING)).toMatchObject({ state: "invoiced", invoicesIn: { byName: "Jana Nová", lapsed: false } });
    // The other box's cost is still short: what it is short by is accrued.
    expect(ocean(OTHER)).toMatchObject({ state: "part", shortBy: [{ currency: "USD", amount: 550 }] });
    expect(ocean(OTHER).invoicesIn).toBeUndefined();
  });

  it("dates a box nothing else dates by the day it was set to Departed, else its cut-off, so the month being closed lists it (Review 2 money M3)", async () => {
    // 3 December, closing November. WEEK 44 (an export) was set to Departed on 20 Nov in the live app, which did not ask
    // for the day; WEEK 45 has no such change on record, only its cut-off. Their houses carry no ATD.
    vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
    services.list.mockResolvedValue([{ ...svc, direction: "export" }]);
    repo.departedBetween.mockResolvedValue([]);
    const week44 = sailing({ vessel: "WEEK 44", departureDate: null, stage: "departed", cutoffDate: "2026-11-13" });
    const week45 = sailing({ id: OTHER, vessel: "WEEK 45", departureDate: null, stage: "departed", cutoffDate: "2026-11-14" });
    repo.leftWithoutDate.mockResolvedValueOnce([week44, week45]).mockResolvedValueOnce([week44, week45]);
    const changes = [
      { sailingId: SAILING, kind: "stage", oldNote: "Open", newNote: "Closed for cargo", changedAt: new Date("2026-11-13T15:00:00Z") },
      { sailingId: SAILING, kind: "stage", oldNote: "Closed for cargo", newNote: "Departed", changedAt: new Date("2026-11-20T09:00:00Z") },
    ];
    repo.stageChangesOf.mockResolvedValueOnce(changes).mockResolvedValueOnce(changes);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ tradeDirection: "Export", estimatedArrival: null })]], [OTHER, [shipment({ tradeDirection: "Export", estimatedArrival: null })]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "2000.00"), cost("ocean", "1000.00", "EUR", { sailingId: OTHER })]);
    const november = await service.accruals("2026-11", COMPANY);
    // The record of changes is read for the sailings with no departure date only.
    expect(repo.stageChangesOf).toHaveBeenCalledWith([SAILING, OTHER], COMPANY);
    expect(november.rows.map((r) => [r.name, r.accrualBasis, r.accrualDate, r.departureDate])).toEqual([
      ["WEEK 45", "cutoff", "2026-11-14", null],
      ["WEEK 44", "stage", "2026-11-20", null],
    ]);
    // December's list, the running month's, has none of its own: they are November's. Still not invoiced, they stay on it
    // among the earlier months' (Review money M3, the owner's "yes"; this test said "not on it" before).
    const december = await service.accruals("2026-12", COMPANY);
    expect(december).toMatchObject({ sailings: 0, toAccrueCzk: 0, earlier: { boxes: 2 } });
    expect(december.rows.map((r) => [r.name, r.group, r.fromMonth])).toEqual([
      ["WEEK 45", "nothing_booked", "2026-11"],
      ["WEEK 44", "nothing_booked", "2026-11"],
    ]);
  });

  it("keeps a box of an earlier month still open on a later month's list, judged today with the month's in one batch, looking back 24 months (Review money M3)", async () => {
    // 26 November, closing October. WEEK 40 is October's. WEEK 25 arrived in June: nothing of it is invoiced yet. WEEK 14
    // arrived in April, its Ocean Freight invoiced in full at its estimate, nothing else to it: only its revenue is still to invoice.
    const week40 = sailing({ vessel: "WEEK 40", departureDate: "2026-10-02", stage: "arrived" });
    const week25 = sailing({ id: OTHER, vessel: "WEEK 25", departureDate: "2026-05-04", stage: "arrived" });
    const THIRD = "44444444-4444-4444-8444-444444444446";
    const week14 = sailing({ id: THIRD, vessel: "WEEK 14", departureDate: "2026-03-02", stage: "arrived", masterJobId: "mj-14" });
    repo.departedBetween.mockResolvedValue([week40]);
    repo.departedBefore.mockResolvedValueOnce([week25, week14]);
    repo.countDepartedBefore.mockResolvedValueOnce(3);
    repo.boxShipmentsOf.mockResolvedValue(
      new Map([
        [SAILING, [shipment({ actualArrival: "2026-10-28" })]],
        [OTHER, [shipment({ actualArrival: "2026-06-20" })]],
        [THIRD, [shipment({ actualArrival: "2026-04-10" })]],
      ]),
    );
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "2000.00"), cost("ocean", "1000.00", "EUR", { sailingId: OTHER }), cost("ocean", "1850", "USD", { sailingId: THIRD }), cost("origin", "0", "EUR", { sailingId: THIRD }), cost("destination", "0", "EUR", { sailingId: THIRD })]);
    invoicing._internalCoLoadingMasterJobLines.mockResolvedValueOnce({ masterJobs: [{ masterJobId: "mj-14", lines: [{ kind: "ocean", booked: true, currency: "USD", amount: 1850 }] }] });
    const list = await service.accruals("2026-10", COMPANY);
    // Back to October 2024, the departures before the month's own window, the newest first, at most 2,000; the older counted.
    expect(repo.departedBefore).toHaveBeenCalledWith(COMPANY, "2024-10-01", "2026-06-03", 2000);
    expect(repo.countDepartedBefore).toHaveBeenCalledWith(COMPANY, "2024-10-01");
    // Every box's money in one batch, the month's and the earlier ones' together.
    expect(boxCosts.repo.listOf).toHaveBeenCalledTimes(1);
    expect(boxCosts.repo.listOf.mock.calls[0]![0]).toEqual(expect.arrayContaining([SAILING, OTHER, THIRD]));
    expect(invoicing._internalCoLoadingMasterJobLines).toHaveBeenCalledTimes(1);
    expect(invoicing._internalCoLoadingMoney).toHaveBeenCalledTimes(1);
    expect(list.rows.map((r) => [r.name, r.group, r.accrualDate, r.fromMonth])).toEqual([
      ["WEEK 40", "nothing_booked", "2026-10-28", undefined],
      // Its costs are in, its shipment is not invoiced to the customer yet (Council Outlay 19, F3).
      ["WEEK 14", "revenue_open", "2026-04-10", "2026-04"],
      ["WEEK 25", "nothing_booked", "2026-06-20", "2026-06"],
    ]);
    // The month's own figures leave the earlier box out; the sum holds both.
    expect(list).toMatchObject({
      sailings: 1,
      bookedInFull: 0,
      toAccrueCzk: 50000,
      toAccrueByCurrency: [{ currency: "EUR", amount: 2000 }],
      earlier: { from: "2024-10-01", boxes: 2, toAccrueCzk: 25000, toAccrueByCurrency: [{ currency: "EUR", amount: 1000 }], notJudged: 0, olderNotLookedAt: 3 },
      totalToAccrueCzk: 75000,
      totalToAccrueByCurrency: [{ currency: "EUR", amount: 3000 }],
    });
  });

  it("says when one of the month's reads was cut at its limit, and nothing when all were read (CO31-2420)", async () => {
    repo.departedBetween.mockResolvedValue([]);
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    expect(await service.accruals("2026-10", COMPANY)).not.toHaveProperty("notAllRead");
    const full = Array.from({ length: 2000 }, (_, i) => sailing({ id: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`, vessel: `W${i}`, departureDate: "2026-12-10" }));
    repo.departedBetween.mockResolvedValue(full);
    expect((await service.accruals("2026-10", COMPANY)).notAllRead).toBe(true);
    repo.departedBetween.mockResolvedValue([]);
    repo.leftWithoutDate.mockResolvedValueOnce(full.map((s) => ({ ...s, departureDate: null, stage: "departed" })));
    expect((await service.accruals("2026-10", COMPANY)).notAllRead).toBe(true);
  });

  it("looks back only as far as a full read of earlier departures reaches, never a part of a day, and counts the older ones (Review money M3)", async () => {
    repo.departedBetween.mockResolvedValue([]);
    // 2,000 departures read, the oldest on 10 January 2025: that day's are left with the older ones, counted.
    const full = Array.from({ length: 2000 }, (_, i) =>
      sailing({ id: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`, vessel: `W${i}`, departureDate: i < 1990 ? "2026-05-01" : "2025-01-10", stage: "arrived" }),
    );
    repo.departedBefore.mockResolvedValueOnce(full);
    repo.countDepartedBefore.mockResolvedValueOnce(14);
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    const list = await service.accruals("2026-10", COMPANY);
    expect(repo.countDepartedBefore).toHaveBeenCalledWith(COMPANY, "2025-01-11");
    expect(list.earlier).toMatchObject({ from: "2025-01-11", olderNotLookedAt: 14 });
    // The boxes read have nothing on them and never left: none is carried.
    expect(list.rows).toEqual([]);
  });

  // The read of which Master Jobs are other sailings' own (Review money minor 1) failed the whole list with it.
  it("judges no box whose Master Job could not be told when that read fails, says so, and still lists the others", async () => {
    const own = sailing({ vessel: "WEEK 50", departureDate: "2026-10-02", stage: "arrived", masterJobId: "mj-50" });
    const borrowed = sailing({ id: OTHER, vessel: "WEEK 51", departureDate: "2026-10-09", stage: "arrived" });
    repo.departedBetween.mockResolvedValue([own, borrowed]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([[SAILING, [shipment({ actualArrival: "2026-10-28", masterJobId: "mj-50" })]], [OTHER, [shipment({ actualArrival: "2026-10-30", masterJobId: "mj-x" })]]]));
    boxCosts.repo.listOf.mockResolvedValue([cost("ocean", "2000.00"), cost("ocean", "1000.00", "EUR", { sailingId: OTHER })]);
    repo.masterJobsOfSailings.mockRejectedValueOnce(new Error("connection lost"));
    const list = await service.accruals("2026-10", COMPANY);
    expect(list.rows.find((r) => r.sailingId === OTHER)).toMatchObject({ group: "not_read", masterJobLeftOut: "not_read", toAccrue: null });
    // The box with a Master Job of its own needs no such read: it is judged.
    expect(list.rows.find((r) => r.sailingId === SAILING)).toMatchObject({ group: "nothing_booked", masterJobLeftOut: null });
    // A sailing's own Earnings tab says the same, and does not fail.
    repo.get.mockResolvedValue(borrowed);
    repo.boxShipments.mockResolvedValue([shipment({ masterJobId: "mj-x" })]);
    repo.masterJobsOfSailings.mockRejectedValueOnce(new Error("connection lost"));
    expect((await service.earnings(OTHER, COMPANY)).booked).toMatchObject({ read: false, masterJobLeftOut: "not_read" });
  });

  it("works out the months from the sailings that left in the last twelve months only", async () => {
    repo.listByService.mockResolvedValue([
      sailing({ id: "44444444-4444-4444-8444-000000000001", departureDate: "2026-11-06", stage: "departed" }),
      sailing({ id: "44444444-4444-4444-8444-000000000002", departureDate: "2025-10-30", stage: "departed" }),
      sailing({ id: OTHER, departureDate: "2026-12-04" }),
    ]);
    const view = await service.months(SERVICE, COMPANY);
    expect(repo.boxShipmentsOf.mock.calls[0]![0]).toEqual(["44444444-4444-4444-8444-000000000001"]);
    expect(view).toMatchObject({ sailingsLeft: 2, enough: false, noDate: 0 });
    expect(view.months.map((m) => [m.month, m.sailings, m.boxes])).toEqual([["2026-11", 1, 1]]);
  });
});
