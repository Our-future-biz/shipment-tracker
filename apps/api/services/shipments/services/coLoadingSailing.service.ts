import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, fx, invoicing } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { hasEveryWord } from "../../../lib/mainSearch";
import { capacityOf, containerCapacity } from "../../../lib/containerCapacity";
import type { BoxCostChange, BoxUtilization, BoxWaitingBooking, CoLoadingBoard, CoLoadingSailingItem, CoLoadingServiceItem, CoLoadingSettings, SailingEarnings, SailingProfit, SailingPlanCargo, SailingRemovedShipment, SearchCoLoadingItem, ServiceTrend, ShipmentPartiesScreening, ShipmentSailing } from "../interfaces/interfaces";
import { boxCostLeftOutRefusal, boxCostReasonRefusal, boxCostsOf, checkBoxCosts, serviceDefaultCosts, type BoxCostLineInput, type BoxCostStored, type BoxRates } from "../lib/coLoadingBoxCosts";
import { changedMeanwhileWords } from "../lib/coLoadingMeanwhile";
import { canManageServices } from "../lib/coLoadingService";
import { BoxCostsChangedMeanwhile, coLoadingBoxCostRepository as boxCostRepo } from "../repositories/coLoadingBoxCost.repository";
import { sailingEarnings, sailingProfit, type ShipmentMoney } from "../lib/coLoadingEarnings";
// What of a box is invoiced, and which month it is accrued in (Test Council S2-01, S2-03, S2-05, S2-Q1): the money methods' own imports.
import { boxBooked, masterJobOfSailing, ownLinesOf, sameAmounts, type InvoicesInTick, type MasterJobLeftOut } from "../lib/coLoadingBooked";
import { accrualDayIn, accrualWindow, dayAfter, daySetToLeave, EARLIER_READ_LIMIT, lookBackFrom, MONTH_READ_LIMIT, notDepartedDayIn, type AccrualSailing } from "../lib/coLoadingAccruals";
// A manager's "All invoices are in" of a box cost (Review 2 money M2): the money methods' own imports too.
import { invoicedSent, invoicesInRefusal, isBoxCostKind } from "../lib/coLoadingInvoicesIn";
import type { CoLoadingInvoicesInRecord } from "../schemas/coLoadingInvoicesIn.schema";
import { unconfirmedCosts } from "../lib/coLoadingBoxCosts";
import type { BoxBooked, BoxBookingLine, BoxCostBooking, BoxCostKind } from "../interfaces/interfaces";
import { boxFillOf, boxUtilization, dangerousAboard, declaredRows } from "../lib/boxUtilization";
import { planCargoOf, sailingReference } from "../lib/coLoadingPlanCargo";
import { boxOverNotice, dangerousSinceLinkedNotice } from "../lib/coLoadingBoxOverNotice";
import { aboard, goesAhead, isLeaving, isLoadState, linkMarkRefusal, LOAD_STATE_LABEL, loadedWithMatchRefusal, loadMarkRefusal, marksLoadedOnLeaving, removalReasonRefusal, SCREENING_UNREAD_NOTE, goAheadHolds, goAheadNote, stageMoveRefusal } from "../lib/coLoadingLoadState";
import { moneyOfRow, serviceTrend, trendSailings, withFloor } from "../lib/coLoadingServiceMoney";
import { boxIsOver, overByHand, overStep } from "../lib/coLoadingCargoChange";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { sailingLate, stageHasLeft } from "../lib/coLoadingSailing";
import { checkSailingInput, isSailingStage, LINK_AT_ONCE_MAX, SAILING_STAGE_LABEL, linkReasonRefusal, linkRefusal, moveRefusal, stageChange, oddInBox, sailingEdit, sailingRemovalRefusal, stageOfferOf, type SailingDetails, type SailingInput } from "../lib/coLoadingSailing";
import { userNameOf } from "../lib/userName";
import { companyUsers, companyUsersWithRoles } from "../../../lib/companyUsers";
import { detailsTold, earlierSaves, goodsCompleted, isDangerousNotice, type CargoLinesSave } from "../lib/coLoadingDangerousDetails";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { coLoadingSailingRepository as repo, SailingChangedMeanwhile, type LinkedCargo, type MoveJudge, type RemovalJudge, type SaidOfMark, type SailingShown, type WithinBox } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingServiceService } from "./coLoadingService.service";
import { hasContainers, departWithoutBoxRefusal } from "../lib/coLoadingAgentBox";
import { lackingOf, masterJobSeals, needsVgm, ownBoxLacking, vgmOnRecord } from "./coLoadingBoxSeals";
import { arrivalOf, hubDayOf } from "../lib/coLoadingSettings";
import { serviceFillers, type NamedCompany, type ServiceFillers } from "../lib/coLoadingFillers";
import { screeningNameKey } from "../../../lib/screening";
import { coLoadingTodoRepository } from "../repositories/coLoadingTodo.repository";
import { coLoadingLogRepository } from "../repositories/coLoadingLog.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { customerLists, NOTICE_KINDS_READ, notToldCount, rolledRows, sailedRows } from "../lib/coLoadingNotices";
import { fillerSailings, leftAsked, pageSailings } from "../lib/coLoadingServicePage";
import { monthSailings, serviceMonths, type ServiceMonths } from "../lib/coLoadingMonths";
import { accrualDays, monthAccruals, type MonthAccruals } from "../lib/coLoadingAccruals";
import { sailingScreening, type SailingScreening, type ShipmentParties } from "../lib/coLoadingScreening";
import { lastScreeningsOf, type PartiesScreening } from "./coLoadingScreeningRead";
import { readAs } from "./coLoadingReadAs";
import { datesChangedWords, stageWords } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { boxStripped, warehouseStatesOf } from "./coLoadingWarehouseFacts";
import { agentWaitingOf, checklistsOf, inHubOf } from "./coLoadingToday";
import { cameIn, unmarkedCargo } from "../lib/coLoadingToday";
import { waitingInBoxes, waitingOn } from "./coLoadingWaiting";
import { coLoadingPartyScreeningService } from "./coLoadingPartyScreening.service";

/** The service's transit days, as a sailing's arrival is worked out from them (Owl Council 2, S7). */
type Transit = { transitDays: number | null; hubDays: number | null } | null | undefined;

export const toItem = (r: CoLoadingSailingRecord, transit?: Transit): CoLoadingSailingItem => ({
  id: r.id,
  serviceId: r.serviceId,
  vessel: r.vessel,
  voyage: r.voyage,
  pol: r.pol,
  pod: r.pod,
  hub: r.hub,
  containerType: r.containerType,
  containerCount: r.containerCount,
  cutoffDate: r.cutoffDate,
  departureDate: r.departureDate,
  stage: isSailingStage(r.stage) ? r.stage : "open",
  createdByName: r.createdByName,
  createdAt: r.createdAt.toISOString(),
  // An ETA at the port and "available at hub", from the departure and the service's transit days.
  ...arrivalOf(r.departureDate, transit),
});

/**
 * The arrival these sailings' Master Jobs hold, by sailing (Test Council S2-12, as the sailing's own page shows it): the
 * carrier's ETA, the ATA and the hub day worked out from them. One read, and none when no sailing has a Master Job.
 */
export async function masterJobArrivalsOf(rows: readonly CoLoadingSailingRecord[], transitOf: (r: CoLoadingSailingRecord) => Transit, companyId: string): Promise<Map<string, Pick<CoLoadingSailingItem, "masterJobArrival">>> {
  const ids = [...new Set(rows.flatMap((r) => (r.masterJobId ? [r.masterJobId] : [])))];
  if (ids.length === 0) return new Map();
  const arrivals = await repo.masterJobArrivals(ids, companyId);
  return new Map(
    rows.flatMap((r) => {
      const held = r.masterJobId ? arrivals.get(r.masterJobId) : undefined;
      if (!held) return [];
      const day = held.actualArrival ?? held.estimatedArrival;
      const hubDays = transitOf(r)?.hubDays;
      return [[r.id, { masterJobArrival: { ...held, availableAtHub: day && typeof hubDays === "number" ? hubDayOf(day, hubDays) : null } }] as const];
    }),
  );
}

/** How many things are to be put right by hand on each of these sailings (Council Outlay 19, T2); null when it could not be counted: no mark is shown then, never a 0. */
async function toPutRightOf(rows: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, number> | null> {
  try {
    return await coLoadingTodoRepository.openOf(rows.map((r) => r.id), companyId);
  } catch (err) {
    log.warn(err, "Co-Loading: what is to be put right by hand could not be counted; no such mark is shown", { sailings: rows.length });
    return null;
  }
}

/** How many shipments' money Invoicing answers in one call. */
const MONEY_AT_ONCE = 500;

/** How many customers' names the Customer Database is asked for in one call. */
const NAMES_AT_ONCE = 2000;

/** How many Master Jobs' cost lines Invoicing answers in one call. */
const MASTER_JOBS_AT_ONCE = 500;

/** How many days' rates the list of sailings reads at once: the rates service's connections are shared by every page. */
const RATE_DAYS_AT_ONCE = 4;

/** Today in Prague, YYYY-MM-DD: the day a departure date is judged against. */
const today = () => businessDay(new Date());

/** Who wrote a service's default box costs on a new sailing, or on a container added to one (Council Outlay 14, B4): nobody - the service gave them. */
const SERVICE_DEFAULT = { id: null, name: "Service default" };

/** A list in words: "cut-off", "vessel and cut-off", "vessel, voyage and cut-off". */
const listWords = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** What a stage change may carry with it. */
export interface StageOptions {
  /** On leaving: the shipments not yet marked Loaded or Short-shipped are marked Loaded in the same turn (Owl Council 2, L1). */
  markLoaded?: boolean;
  /** How many unmarked shipments the dialog showed when the rest was confirmed as loaded: a different count is refused (Test Council S1-12). */
  unmarkedSeen?: number;
  /** On leaving: the day it left, which becomes its departure date (Test Council S1-Q2 (b)). Refused with a change that does not make it leave. */
  departureDate?: string;
  /** A manager's reason to go ahead with a screening match aboard, kept in the sailing's record (Test Council S2-Q2 (b)). */
  screeningReason?: string;
  /**
   * The Actual Departure is cleared with this change (Test Council S1-08): only a set-back of a sailing that has left.
   * Such a set-back must say true or false: left out, it is refused, as the caller did not know the sailing had left.
   */
  clearAtd?: boolean;
}

/** Those of a sailing's counted shipments that sail in its box: the box's invoices are read of them alone, never of a Short-shipped one (owner's decision, 31 Dec 2026). */
const inBoxOf = <T extends { loadState?: string | null }>(counted: readonly T[]): T[] => counted.filter((s) => aboard({ counted: true, loadState: s.loadState ?? undefined }));

/** The shipments that tell the box's Master Job and its dates: those in it, else - with every one of them left behind - all the counted: the box sailed and is invoiced all the same. */
const tellingOfBox = <T extends { loadState?: string | null }>(counted: readonly T[]): readonly T[] => {
  const inBox = inBoxOf(counted);
  return inBox.length > 0 ? inBox : counted;
};

/** The shipments a master job shares costs into. */
const mastersOf = (linked: readonly LinkedCargo[]) => new Set(linked.filter((s) => s.masterJobId).map((s) => s.id));

/**
 * The money of these shipments by id, from Invoicing, 500 at a time; null when it could not be
 * read - then nothing is known, and nothing is shown as 0. `boxDirection` gives each shipment its
 * sailing's service's direction: it sorts the shipment's own lines of the box's kinds into the box's
 * costs, as the Master Job's are (Review money minor 15) - its own trade direction still chooses its
 * rates.
 */
async function moneyOf(linked: readonly LinkedCargo[], boxDirection: (s: LinkedCargo) => string | undefined): Promise<Map<string, ShipmentMoney> | null> {
  const money = new Map<string, ShipmentMoney>();
  try {
    for (let i = 0; i < linked.length; i += MONEY_AT_ONCE) {
      const { items } = await invoicing._internalCoLoadingMoney({
        jobs: linked.slice(i, i + MONEY_AT_ONCE).map((s) => ({
          shipmentId: s.id,
          tradeDirection: s.tradeDirection,
          estimatedArrival: s.estimatedArrival,
          estimatedDeparture: s.estimatedDeparture,
          actualArrival: s.actualArrival,
          actualDeparture: s.actualDeparture,
          department: s.department,
          plannedDeliveryDate: s.plannedDeliveryDate,
          actualDeliveryDate: s.actualDeliveryDate,
          boxDirection: boxDirection(s),
        })),
      });
      for (const m of items) money.set(m.shipmentId, m);
    }
    return money;
  } catch (err) {
    log.warn(err, "Co-Loading earnings: the shipments' money could not be read", { shipments: linked.length });
    return null;
  }
}

/**
 * Of the Master Jobs these sailings' counted shipments are on, those that are a live sailing's own
 * (Review money minor 1): a box with no Master Job of its own never reads another sailing's as its
 * own (lib/coLoadingBooked masterJobOfSailing). One read, only for the sailings that have none. Null
 * when it could not be read: then only the boxes that needed it are not judged, each said so - the
 * list and the Earnings tab still answer.
 */
async function masterJobsOfSailingsFor(
  rows: readonly { masterJobId: string | null; counted: readonly { masterJobId: string | null }[] }[],
  companyId: string,
): Promise<Set<string> | null> {
  const ids = [...new Set(rows.filter((r) => !r.masterJobId).flatMap((r) => r.counted.flatMap((s) => (s.masterJobId ? [s.masterJobId] : []))))];
  if (ids.length === 0) return new Set();
  try {
    return await repo.masterJobsOfSailings(ids, companyId);
  } catch (err) {
    log.warn(err, "Co-Loading: whose Master Jobs the boxes' shipments are on could not be read", { masterJobs: ids.length });
    return null;
  }
}

/**
 * The cost lines of these sailings' Master Jobs, by sailing (Test Council S2-01): what each box's
 * invoices are read from (lib/coLoadingBooked), with why one its shipments are on is not read
 * (`leftOut`, Review money minor 1). A sailing with no Master Job has none. Null when Invoicing could
 * not be read - then nothing of the boxes is judged, and nothing is shown as 0.
 */
async function masterJobLinesOf(
  sailings: readonly { sailingId: string; masterJobId: string | null; leftOut?: MasterJobLeftOut | null; direction: string; mode: string }[],
): Promise<Map<string, { id: string | null; lines: BoxBookingLine[]; leftOut: MasterJobLeftOut | null }> | null> {
  const asked = new Map<string, { masterJobId: string; direction: string; mode: string }>();
  for (const s of sailings) if (s.masterJobId) asked.set(s.masterJobId, { masterJobId: s.masterJobId, direction: s.direction, mode: s.mode });
  const lines = new Map<string, BoxBookingLine[]>();
  try {
    const all = [...asked.values()];
    for (let i = 0; i < all.length; i += MASTER_JOBS_AT_ONCE) {
      const { masterJobs } = await invoicing._internalCoLoadingMasterJobLines({ masterJobs: all.slice(i, i + MASTER_JOBS_AT_ONCE) });
      for (const m of masterJobs) lines.set(m.masterJobId, m.lines);
    }
  } catch (err) {
    log.warn(err, "Co-Loading: the sailings' Master Job costs could not be read", { masterJobs: asked.size });
    return null;
  }
  return new Map(sailings.map((s) => [s.sailingId, { id: s.masterJobId, lines: s.masterJobId ? (lines.get(s.masterJobId) ?? []) : [], leftOut: s.leftOut ?? null }]));
}

/**
 * The ČNB rates that value box costs: those of the departure date (D10), the latest ones while the
 * sailing has none. null when they could not be read - then only CZK amounts are valued and the
 * other currencies are named as left out.
 */
async function ratesOn(departureDate: string | null): Promise<BoxRates | null> {
  try {
    const on = await fx.fxRatesOn(departureDate ? { date: departureDate } : {});
    // A fixing that should be stored and is not (the import failed) is no rate to trust yet.
    return { rates: new Map(on.rates.map((r) => [r.currency, r.rate])), fixingDate: on.fixingDate, provisional: on.provisional || on.missing };
  } catch (err) {
    log.warn(err, "Co-Loading earnings: the rates for the box costs could not be read", { departureDate });
    return null;
  }
}

/** The rates of these departure dates ("" = no date: the latest rates), read RATE_DAYS_AT_ONCE at a time. */
async function ratesOfDays(days: readonly string[]): Promise<Map<string, BoxRates | null>> {
  const out = new Map<string, BoxRates | null>();
  const left = [...days];
  const reader = async () => {
    for (let day = left.shift(); day !== undefined; day = left.shift()) out.set(day, await ratesOn(day || null));
  };
  await Promise.all(Array.from({ length: Math.min(RATE_DAYS_AT_ONCE, left.length) }, reader));
  return out;
}

/** The live "All invoices are in" ticks of a sailing as the box's booking reads them (Review 2 money M2). */
const ticksOf = (records: readonly CoLoadingInvoicesInRecord[], sailingId: string): InvoicesInTick[] =>
  records
    .filter((r) => r.sailingId === sailingId && isBoxCostKind(r.costKind))
    .map((r) => ({ kind: r.costKind as BoxCostKind, invoiced: r.invoiced, byName: r.confirmedByName, at: r.confirmedAt.toISOString(), lapsed: r.lapsedAt !== null }));

/**
 * Remembers the ticks these bookings found lapsed, so invoices that come back to the same amounts do not bring one back
 * (owner's decision, 29 Dec 2026). Only of a box that was read. Best effort: not written, the next reading finds it again.
 */
async function rememberLapsed(records: readonly CoLoadingInvoicesInRecord[], read: readonly { sailingId: string; booked: BoxBooked }[], companyId: string): Promise<void> {
  const lapsed = new Set(read.flatMap(({ sailingId, booked }) => (booked.read ? booked.costs.filter((c) => c.invoicesIn?.lapsed).map((c) => `${sailingId} ${c.kind}`) : [])));
  const ids = records.filter((r) => r.lapsedAt === null && lapsed.has(`${r.sailingId} ${r.costKind}`)).map((r) => r.id);
  if (ids.length === 0) return;
  try {
    await boxCostRepo.lapseInvoicesIn(ids, companyId);
  } catch (err) {
    log.warn(err, "Co-Loading: a lapsed \"All invoices are in\" could not be remembered", { ticks: ids.length });
  }
}

/** A stored box cost as the rules read it. */
const storedCost = (r: { containerNo: number; kind: string; amount: string | null; currency: string; note: string }): BoxCostStored => ({
  containerNo: r.containerNo,
  kind: r.kind,
  amount: r.amount === null ? null : Number(r.amount),
  currency: r.currency,
  note: r.note,
});

/**
 * The fill of a sailing's containers together, on this service, holding these shipments, planned to the company's share of their volume. A cancelled
 * one is listed, not counted; one of another kind than the box is for is counted and remarked on. A sailing that has
 * left is measured by the share and the inland weight it left with, whatever they are today (owner's decision, 29 Dec 2026).
 * `waiting`: agents' bookings that take room in it (waitingInBoxes), given where the room left is shown - not for its
 * money, nor for telling that cargo took it over.
 */
export const fillOf = (
  sailing: Pick<CoLoadingSailingRecord, "containerType" | "containerCount" | "leftPlanningPct" | "leftInlandWeightKg">,
  service: { mode: string; direction: string; inlandWeightKg: number | null },
  sharePct: number,
  shipments: LinkedCargo[],
  waiting: readonly BoxWaitingBooking[] = [],
) => {
  const left = sailing.leftPlanningPct ?? null;
  const planningPct = left ?? sharePct;
  const inlandWeightKg = left === null ? service.inlandWeightKg : sailing.leftInlandWeightKg;
  const one = containerCapacity(sailing.containerType, planningPct / 100);
  return boxUtilization(
    sailing.containerType,
    one && capacityOf(sailing.containerCount, one),
    shipments.map((s) => ({ ...s, cancelled: s.status === CANCELLED_STATUS, odd: oddInBox(service.mode, s, service.direction) })),
    { planningPct, inlandWeightKg, containers: sailing.containerCount, ...(left === null ? {} : { asItLeft: true }) },
    waiting,
  );
};

/**
 * The marks the board gives a sailing from its box and its customers still to tell (Owl Council 2,
 * S2, L6): how many customers are not told yet - left out when that could not be counted - and its
 * counted shipments marked Short-shipped that are still on it - and what is to be put right by hand on it (Council Outlay 19, T2). The sailing's own page carries the
 * same (page), worked out here for both, so its header never says other than the board.
 */
const boardMarks = (sailingId: string, box: { rows: readonly { counted: boolean; loadState?: string | null }[] } | null, notTold: ReadonlyMap<string, number> | null, toPutRight: ReadonlyMap<string, number> | null) => ({
  ...(toPutRight ? { toPutRight: toPutRight.get(sailingId) ?? 0 } : {}),
  ...(notTold ? { notTold: notTold.get(sailingId) ?? 0 } : {}),
  ...(box ? { shortShipped: box.rows.filter((r) => r.counted && r.loadState === "short_shipped").length } : {}),
});

/** What the morning view adds to them (Council Outlay 19, K6, K11), on the board and on the sailing's own page; each left out where it is not known. */
const todayMarks = (sailingId: string, inHub: ReadonlyMap<string, { missing: number; of: number }> | null, checklists: ReadonlyMap<string, { done: number; of: number }> | null) => {
  const [hub, checklist] = [inHub?.get(sailingId), checklists?.get(sailingId)];
  return { ...(hub ? { inHub: hub } : {}), ...(checklist ? { checklist } : {}) };
};

// A Co-Loading service's sailings: listed on its page, made with "Create new sailing" by anyone
// in the company - not while the service is closed (requireOpen).
class CoLoadingSailingService {
  /**
   * The service's sailings its page shows (Council Outlay 19, T1; lib/coLoadingServicePage), the last one made first - the
   * page orders them by departure; a closed service's too (it stays in the app). `left`: how many of those that are done.
   */
  async list(serviceId: string, companyId: string, left?: number): Promise<{ data: CoLoadingSailingItem[]; older: number }> {
    const { service, rows, older, waiting, toPutRight } = await this.ofPage(serviceId, companyId, left);
    // Each sailing with how full its box is, so every open box is seen on the one list.
    const [cargo, planningPct, arrivals] = await Promise.all([repo.boxShipmentsOf(rows.map((r) => r.id), companyId), coLoadingServiceService.planningVolumePct(companyId), masterJobArrivalsOf(rows, () => service, companyId)]);
    const data = rows.map((r) => {
      const box = fillOf(r, service, planningPct, cargo.get(r.id) ?? [], waiting.get(r.id)?.inBox);
      const agentBookings = waiting.get(r.id)?.toAnswer ?? 0;
      // Its short-shipped cargo as the board counts it (COL-1022); who is still to be told is not read for the list.
      return { ...toItem(r, service), direction: service.direction, ...arrivals.get(r.id), ...boardMarks(r.id, box, null, toPutRight), ...(agentBookings > 0 ? { agentBookings } : {}), fill: boxFillOf(box) };
    });
    return { data, older };
  }

  /** The sailings a service's page shows, chosen before their cargo or money is read, with what waits on each. */
  private async ofPage(serviceId: string, companyId: string, left?: number) {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const all = await repo.listByService(serviceId, companyId);
    const [waiting, toPutRight] = await Promise.all([waitingOn(all, companyId), toPutRightOf(all, companyId)]);
    const { shown, older } = pageSailings(all, service.direction, leftAsked(left), (id) => (waiting.get(id)?.toAnswer ?? 0) > 0 || (toPutRight?.get(id) ?? 0) > 0);
    return { service, rows: shown, older, waiting, toPutRight };
  }

  /** One sailing, for its own page (Box utilization, Linked shipments, Earnings). */
  async get(id: string, companyId: string): Promise<CoLoadingSailingItem> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Sailing not found");
    return toItem(row, await this.serviceOrNone(row.serviceId, companyId));
  }

  /**
   * How full the sailing's box is: the cargo of its linked shipments against what its container type
   * takes (lib/boxUtilization). Read by everyone, a closed service's sailing too. With it, where each
   * linked shipment's cargo stands in our own warehouse (Owl Council 2, T14), for the Warehouse column of
   * Linked shipments - read with the box, not by a second request of the page; left out when the
   * warehouse does not answer.
   */
  async utilization(id: string, companyId: string): Promise<BoxUtilization> {
    const sailing = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const [planningPct, linked, waiting] = await Promise.all([coLoadingServiceService.planningVolumePct(companyId), repo.boxShipments(sailing.id, companyId), waitingInBoxes([sailing], companyId)]);
    const box = fillOf(sailing, service, planningPct, linked, waiting.get(sailing.id));
    const warehouse = await warehouseStatesOf(box.rows.map((r) => r.shipmentId));
    const stateOf = new Map(warehouse.states.map((w) => [w.shipmentId, w]));
    return {
      ...box,
      warehouseShown: warehouse.shown,
      tolerancePct: warehouse.tolerancePct,
      rows: box.rows.map((r) => {
        // Our own warehouse is where an export box is packed: an import one is packed abroad, so only the marks tell (Council Outlay 19, K6).
        const missing = unmarkedCargo(r) && (service.direction !== "export" || (warehouse.shown && !cameIn(stateOf.get(r.shipmentId)?.state)));
        return { ...r, ...(warehouse.shown ? { warehouse: stateOf.get(r.shipmentId) ?? null } : {}), ...(missing ? { notInHub: true as const } : {}) };
      }),
    };
  }

  /**
   * The sailing's earnings: its shipments' selling, inland delivery and other costs from their Costs
   * Breakdown (Invoicing), beside each shipment's W/M (lib/coLoadingEarnings). For managers: the
   * controller lets only them ask. Money that cannot be read is said to be not known.
   */
  async earnings(id: string, companyId: string): Promise<SailingEarnings> {
    // The stored sailing: its Master Job is read with it (Test Council S2-01).
    const sailing = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const linked = await repo.boxShipments(sailing.id, companyId);
    const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), linked);
    // The managers' "All invoices are in" are read before the invoices, so a tick is never judged by older ones than it was ticked with.
    const [records, ticks] = await Promise.all([boxCostRepo.list(sailing.id, companyId), boxCostRepo.invoicesInOf([sailing.id], companyId)]);
    const stored = records.map(storedCost);
    const counted = linked.filter((s) => s.status !== CANCELLED_STATUS);
    const telling = tellingOfBox(counted);
    // The Master Job its box is read from: never another sailing's, nor one some of its shipments are not on (Review money minor 1).
    const boxMasterJob = masterJobOfSailing(sailing, telling, await masterJobsOfSailingsFor([{ masterJobId: sailing.masterJobId, counted: telling }], companyId));
    const [money, masterJobs] = await Promise.all([
      // Its shipments' own box lines sorted by the service's direction, as the Master Job's are (Review money minor 15).
      moneyOf(linked, () => service.direction),
      masterJobLinesOf([{ sailingId: sailing.id, masterJobId: boxMasterJob.id, leftOut: boxMasterJob.leftOut, direction: service.direction, mode: service.mode }]),
    ]);
    const own = ownLinesOf(inBoxOf(counted), money);
    const masterJob = masterJobs ? (masterJobs.get(sailing.id) ?? null) : null;
    // The rates are asked for only once a cost is set, or a line of the box is in another currency: that is then valued
    // and judged here as on the month-end list (CO31-2510).
    const foreign = [...(masterJob?.lines ?? []), ...(own ?? [])].some((l) => l.currency !== "CZK");
    const day = foreign || stored.some((s) => s.amount !== null) ? await ratesOn(sailing.departureDate) : null;
    const boxCosts = boxCostsOf(sailing.containerCount, stored, day, sailing.departureDate);
    const earnings = sailingEarnings(declaredRows(box), money, mastersOf(linked), boxCosts, box.fullPct);
    // What of the box is invoiced beside its estimate, by the rule of the month-end list (Test Council S2-03).
    const booked = boxBooked(boxCosts, masterJob, own, day, ticksOf(ticks, sailing.id));
    await rememberLapsed(ticks, [{ sailingId: sailing.id, booked }], companyId);
    // The costs that are the service's defaults still (Owl Council 2, F9), each by itself (Test Council S2-05).
    const unconfirmedLines = unconfirmedCosts(records, sailing.containerCount);
    const unconfirmedContainers = [...new Set(unconfirmedLines.map((l) => l.containerNo))];
    // The service's minimum earning per W/M marks the rows below it (Council Outlay 14, B4).
    return { ...withFloor(earnings, (await coLoadingServiceService.money(sailing.serviceId, companyId)).minEarningPerWm), unconfirmedContainers, unconfirmedLines, booked };
  }

  /**
   * The profit of each of a service's sailings, for the list of sailings (D19). For managers: the
   * controller lets only them ask. Worked out as each sailing's Earnings tab does, but read
   * together (Council Review 7, K16): the cargo and the box costs of all sailings in one read each,
   * the shipments' money in one call per 500 shipments, and the rates once per departure date among
   * the sailings with a box cost, four dates at a time. The rates reads grow with those dates, about
   * one per sailing that has costs: the four at a time keep them from taking every connection of
   * the rates service.
   */
  async profits(serviceId: string, companyId: string, left?: number): Promise<SailingProfit[]> {
    const { service, rows } = await this.ofPage(serviceId, companyId, left);
    return (await this.earningsOf(rows, [service], companyId)).map(({ row, earnings }) => sailingProfit(row.id, earnings));
  }

  /**
   * Who fills the service's box, and who is missing (Owl Council 2, S12): its customers by W/M over
   * its last eight sailings that left - a box that most likely never sailed takes no place among them -
   * and those not seen for four weeks who have nothing on a sailing still to come either. No money: for everyone.
   */
  async fillers(serviceId: string, companyId: string): Promise<ServiceFillers> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    // Those still to come too: a customer booked on one is not missing.
    const all = await repo.listByService(serviceId, companyId);
    const counted = await this.maybeBlank(all, companyId);
    const rows = fillerSailings(all, today(), (r) => counted.get(r.id) ?? 0);
    const [cargo, planningPct] = await Promise.all([repo.boxShipmentsOf(rows.map((r) => r.id), companyId), coLoadingServiceService.planningVolumePct(companyId)]);
    const shipments = [...cargo.values()].flat();
    const customerOf = new Map(shipments.map((s) => [s.id, s.customerId]));
    const { names, companies } = await this.namesNow([...customerOf.values()], shipments.flatMap((s) => (s.customerId ? [] : [s.customer])), companyId);
    return serviceFillers(
      rows.map((r) => ({ departureDate: r.departureDate, cutoffDate: r.cutoffDate, createdAt: r.createdAt, stage: r.stage, rows: declaredRows(fillOf(r, service, planningPct, cargo.get(r.id) ?? [])).map((row) => ({ ...row, customerId: customerOf.get(row.shipmentId) ?? null })) })),
      today(),
      names,
      companies,
    );
  }

  /**
   * The names these companies have now, by id, and the companies whose name, now or before a rename, reads as one of these
   * names typed by hand; none while the Customer Database cannot be read (logged) - the shipments' own names stand then.
   */
  private async namesNow(customerIds: readonly (string | null)[], typedNames: readonly string[], companyId: string): Promise<{ names: Map<string, string>; companies: NamedCompany[] }> {
    const ids = [...new Set(customerIds.filter((id): id is string => !!id))];
    const keys = [...new Set(typedNames.map(screeningNameKey))].filter((key) => key !== "");
    const names = new Map<string, string>();
    const companies: NamedCompany[] = [];
    try {
      for (let i = 0; i < Math.max(ids.length, keys.length); i += NAMES_AT_ONCE) {
        const nameKeys = keys.slice(i, i + NAMES_AT_ONCE);
        const found = await customers._internalCustomerRefs({ customerIds: ids.slice(i, i + NAMES_AT_ONCE), ...(nameKeys.length > 0 ? { nameKeys } : {}) });
        for (const c of found.customers) names.set(c.id, c.companyName);
        companies.push(...(found.named ?? []));
      }
    } catch (err) {
      log.warn(err, "Co-Loading: the customers' names now could not be read", { companyId, customers: ids.length });
    }
    return { names, companies };
  }

  /** The counted shipments of the sailings that may never have sailed: left by their date, not by their stage. A count, no money. */
  private async maybeBlank(all: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, number>> {
    const day = today();
    const ids = all.filter((r) => !stageHasLeft(r.stage) && r.departureDate !== null && r.departureDate < day).map((r) => r.id);
    return ids.length > 0 ? repo.countedShipmentsOf(ids, companyId, CANCELLED_STATUS) : new Map<string, number>();
  }

  /**
   * The service's trend (Council Outlay 14, B5): its last sailings that have left, with how full
   * each was, what it made and whether it covered its box. Live figures, worked out as the list of
   * sailings works out its profits - for those sailings only, chosen first (lib/coLoadingServiceMoney
   * trendSailings). For managers: the controller lets only them ask.
   */
  async trend(serviceId: string, companyId: string): Promise<ServiceTrend> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const day = today();
    const all = await repo.listByService(serviceId, companyId);
    // Review money minor 6: a box that most likely never sailed is left out BEFORE the last eight are picked, so eight
    // show when eight sailed. Only a sailing left by its date and not by its stage can be one: its counted shipments
    // are counted first - a count, no money.
    const counted = await this.maybeBlank(all, companyId);
    const picked = trendSailings(all, day, (r) => counted.get(r.id) ?? 0);
    const chosen = await this.earningsOf(picked.chosen, [service], companyId);
    return serviceTrend(
      chosen.map(({ row, fullPct, earnings }) => ({ sailingId: row.id, name: [row.vessel, row.voyage].filter(Boolean).join(" "), departureDate: row.departureDate, cutoffDate: row.cutoffDate, stage: row.stage, createdAt: row.createdAt, fullPct, earnings })),
      day,
      picked.notSailed,
    );
  }

  /**
   * The service month by month (Owl Council 2, M4): boxes sailed, average fill, profit per box,
   * shipments rolled, customers told - over the last twelve months, for the sailings that have left.
   * Live figures, worked out as the trend works them out, for those sailings only (chosen first). For
   * managers: the controller lets only them ask.
   */
  async months(serviceId: string, companyId: string): Promise<ServiceMonths> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const day = today();
    const all = await repo.listByService(serviceId, companyId);
    const chosen = monthSailings(all, day);
    // Whether "eight have left" is judged on every sailing, so a box that most likely never sailed is left out of that
    // count wherever it lies, as it is out of the months shown: only a sailing left by its date and not by its stage can
    // be one, and its counted shipments are counted - a count, no money (as the trend does).
    const maybeBlank = new Set(all.filter((r) => !stageHasLeft(r.stage) && r.departureDate !== null && r.departureDate < day).map((r) => r.id));
    const [withMoney, told, counted] = await Promise.all([
      this.earningsOf(chosen, [service], companyId),
      this.toldOf(chosen, companyId),
      maybeBlank.size > 0 ? repo.countedShipmentsOf([...maybeBlank], companyId, CANCELLED_STATUS) : Promise.resolve(new Map<string, number>()),
    ]);
    return serviceMonths(
      withMoney.map(({ row, fullPct, earnings }) => ({
        sailingId: row.id,
        departureDate: row.departureDate,
        stage: row.stage,
        containers: row.containerCount,
        fullPct,
        earnings,
        ...(told.get(row.id) ?? { sailed: 0, sailedTold: 0, rolled: 0, rolledTold: 0 }),
      })),
      all.map((r) => ({ stage: r.stage, departureDate: r.departureDate, ...(maybeBlank.has(r.id) ? { countedShipments: counted.get(r.id) ?? 0 } : {}) })),
      day,
    );
  }

  /** Of each of these sailings: its shipments that sailed and those rolled on from it, and how many of their customers were told - as its "Customers to tell" reads it. */
  private async toldOf(sailings: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, { sailed: number; sailedTold: number; rolled: number; rolledTold: number }>> {
    const out = new Map<string, { sailed: number; sailedTold: number; rolled: number; rolledTold: number }>();
    if (sailings.length === 0) return out;
    const links = await coLoadingLogRepository.noticeLinksOf(sailings.map((s) => s.id), companyId);
    const ids = [...new Set(links.map((l) => l.shipmentId))];
    const told = async (kind: string) => (await shipmentCustomerNoticeRepository.ofKind(ids, kind, companyId)).map((n) => ({ shipmentId: n.shipmentId, toldAt: n.createdAt, toldByName: "", channel: n.channel }));
    const [sailedNotices, rolledNotices] = await Promise.all([told("sailed"), told("rolled")]);
    for (const s of sailings) {
      const own = links.filter((l) => l.sailingId === s.id).map((l) => ({ ...l, movedTo: "" }));
      // Nobody is told a sailing has sailed before it is set to Departed: its "sailed" list opens with that stage, as its own list does.
      const sailed = stageHasLeft(s.stage) ? sailedRows(own, sailedNotices, CANCELLED_STATUS) : [];
      const rolled = rolledRows(own, rolledNotices, CANCELLED_STATUS);
      out.set(s.id, { sailed: sailed.length, sailedTold: sailed.filter((r) => r.told).length, rolled: rolled.length, rolledTold: rolled.filter((r) => r.told).length });
    }
    return out;
  }

  /**
   * The month-end accrual list (Owl Council 2, F10): the company's sailings of every service - a
   * closed one's too - whose box's tax date is in the month (Test Council S2-Q1: an import box by its
   * arrival, an export box by its departure), with what of each box is still to accrue, cost by cost
   * and in each currency (lib/coLoadingAccruals). The departures around the month are read, and each
   * box's day is worked out from its shipments' dates and its service's transit days before any money
   * is read; so are the sailings that left with no departure date (Review money minor 8), dated by the
   * day they were set to Departed or their cut-off where their shipments carry no date, and listed in
   * the running month only where nothing dates them (Review 2 money M3). The running month is read to
   * today. Besides (Review money M3, the owner's "yes"): the boxes of earlier months still open, as
   * they stand today, looked back LOOK_BACK_MONTHS - their departures read newest first, at most
   * EARLIER_READ_LIMIT, the older ones counted - and their money read with the month's in one batch.
   * And, only to be looked at in the month asked for (CO31-2322): the sailings with box costs that have
   * no departure date and were never set to Departed, whose shipments carry a date in it.
   * For managers: the controller lets only them ask.
   */
  async accruals(month: string, companyId: string): Promise<MonthAccruals> {
    const day = today();
    const days = accrualDays(month, day);
    if ("error" in days) throw APIError.invalidArgument(days.error);
    const window = accrualWindow(days);
    // Review money minor 8: the sailings that left with no departure date too - set to Departed before "Departed" asked
    // for the day - which no window of departures holds: by their shipments' dates, else the day they were set to Departed
    // (their record of changes) or their cut-off (Review 2 money M3), and only with none of these in the running month.
    // Review money M3: the earlier departures a box still open may be among, back to the look-back day, the newest first.
    const back = lookBackFrom(month);
    const [dated, undated, notDeparted, services, before] = await Promise.all([
      repo.departedBetween(companyId, window.from, window.to),
      repo.leftWithoutDate(companyId),
      repo.notDepartedWithDates(companyId, days.from, days.to, CANCELLED_STATUS),
      coLoadingServiceService.list(companyId, "manager"),
      window.from > back ? repo.departedBefore(companyId, back, window.from, EARLIER_READ_LIMIT) : Promise.resolve([]),
    ]);
    // A read cut at its limit looks back only to its oldest departure: those of that day are left with the older ones,
    // counted - never a part of a day.
    const cut = before.length >= EARLIER_READ_LIMIT ? before[before.length - 1]!.departureDate! : null;
    const earlierRead = cut ? before.filter((r) => r.departureDate !== cut) : before;
    const lookedBackTo = cut ? dayAfter(cut) : back;
    const candidates = [...dated, ...earlierRead, ...undated, ...notDeparted];
    const [cargo, stageChanges] = await Promise.all([repo.boxShipmentsOf(candidates.map((r) => r.id), companyId), repo.stageChangesOf(undated.map((r) => r.id), companyId)]);
    const setToLeave = (sailingId: string) => daySetToLeave(stageChanges.filter((c) => c.sailingId === sailingId));
    // Each box dated once: in the month, or before it and on or after the day looked back to (Review money M3). One read
    // here but dated before that day - a sailing with no departure date, an export whose shipments left before it - is
    // counted with the older ones.
    let olderRead = 0;
    const chosen = new Map(
      candidates.flatMap((row) => {
        const service = services.find((s) => s.id === row.serviceId);
        if (!service) return [];
        // A Short-shipped shipment has its own dates: they never move the box to another month.
        const counted = tellingOfBox((cargo.get(row.id) ?? []).filter((s) => s.status !== CANCELLED_STATUS));
        // Not said to have left: on the list of the month its shipments' dates give only, never carried to a later one.
        if (!row.departureDate && !stageHasLeft(row.stage)) {
          const look = notDepartedDayIn(days, service.direction, counted, day);
          return look ? [[row.id, { row, on: look, service, earlier: false }] as const] : [];
        }
        const on = accrualDayIn(month, { from: "0000-01-01", to: days.to }, service.direction, row, counted, arrivalOf(row.departureDate, service).etaPort, day, row.departureDate ? null : setToLeave(row.id));
        if (!on) return [];
        if (on.date < lookedBackTo) {
          olderRead++;
          return [];
        }
        return [[row.id, { row, on, service, earlier: on.date < days.from }] as const];
      }),
    );
    const [withMoney, olderDated] = await Promise.all([
      this.earningsOf([...chosen.values()].map((c) => c.row), services, companyId, { booked: true, cargo }),
      repo.countDepartedBefore(companyId, lookedBackTo),
    ]);
    const sailingsOf = (earlier: boolean): AccrualSailing[] =>
      withMoney.flatMap(({ row, earnings }) => {
        const { on, service, earlier: isEarlier } = chosen.get(row.id)!;
        if (isEarlier !== earlier) return [];
        return [{
          sailingId: row.id,
          serviceId: row.serviceId,
          serviceName: service.name,
          name: [row.vessel, row.voyage].filter(Boolean).join(" "),
          departureDate: row.departureDate,
          stage: row.stage,
          containers: row.containerCount,
          direction: service.direction,
          day: on,
          earnings,
        }];
      });
    const list = monthAccruals(month, days, sailingsOf(false), { from: lookedBackTo, sailings: sailingsOf(true), olderNotLookedAt: olderDated + olderRead });
    // A read cut at its limit is said on the list, as boxes may be missing from it (CO31-2420).
    return [dated, undated, notDeparted].some((read) => read.length >= MONTH_READ_LIMIT) ? { ...list, notAllRead: true } : list;
  }

  /**
   * The parties the sailing carries and how each stands in sanctions screening (Owl Council 2, C9):
   * each counted shipment's Customer, Shipper and Consignee, a name typed by hand with the screening
   * the desk recorded for it (Test Council S2-Q3). For everyone: no money. When the Customer Database
   * does not answer, its companies are not judged - `read` says so - and only the matches recorded
   * for typed names are known (S2-15).
   */
  async screening(id: string, companyId: string): Promise<SailingScreening> {
    const sailing = await this.get(id, companyId);
    const parties = await repo.partiesOf([sailing.id], companyId);
    // The service's handling agent is a party of every box of it (Council Outlay 19, C2).
    const agentId = (await this.serviceOrNone(sailing.serviceId, companyId))?.handlingAgentId ?? null;
    const known = await this.lastScreenings(parties, companyId, agentId ? [agentId] : []);
    // A typed name that reads as a Customer Database company that matched is a match too (Review money M2); a
    // clear after a hit counts only on the shipments it was recorded with (Review 2, R2-M1).
    return sailingScreening(parties, known?.byId ?? null, today(), CANCELLED_STATUS, known?.matchedByName, agentId ? { id: agentId, name: "The service's handling agent" } : null);
  }

  /**
   * The screening marks of these sailings for the board, by sailing: how many parties are not
   * screened and how many matched, the screenings recorded for typed names counted as a company's
   * (Test Council S2-Q3). When the Customer Database could not be read, every sailing is marked
   * `read: false` - not "no marks" - with the matches known all the same, so a match is never
   * silently left off (Test Council S2-15). `read` is left out when it was read.
   */
  private async screeningMarksOf(sailings: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, { unscreened: number; hits: number; read?: false }>> {
    if (sailings.length === 0) return new Map();
    const parties = await repo.partiesOf(sailings.map((s) => s.id), companyId);
    // Each service's handling agent, a party of its boxes (Council Outlay 19, C2): one read a service.
    const agentOf = new Map<string, string | null>();
    for (const serviceId of new Set(sailings.map((s) => s.serviceId))) agentOf.set(serviceId, (await this.serviceOrNone(serviceId, companyId))?.handlingAgentId ?? null);
    const known = await this.lastScreenings(parties, companyId, [...agentOf.values()].filter((id): id is string => !!id));
    const last = known?.byId ?? null;
    const day = today();
    return new Map(
      sailings.map((s) => {
        const agentId = agentOf.get(s.serviceId) ?? null;
        const own = sailingScreening(parties.filter((p) => p.sailingId === s.id), last, day, CANCELLED_STATUS, known?.matchedByName, agentId ? { id: agentId, name: "The service's handling agent" } : null);
        return [s.id, own.read ? { unscreened: own.unscreened, hits: own.hits } : { unscreened: 0, hits: own.hits, read: false as const }];
      }),
    );
  }

  /**
   * The last screening of every Customer Database company these shipments name, by id, and its
   * companies that matched whose name a party typed by hand on them reads as (Review money M2); null
   * when the Customer Database could not be read.
   */
  private async lastScreenings(parties: readonly ShipmentParties[], companyId: string, also: readonly string[] = []): Promise<PartiesScreening | null> {
    // One read for the sailings and for the shipments Link shipments offers alike (Test Council S2-Q2).
    return lastScreeningsOf(parties, companyId, also);
  }

  /**
   * These sailings with their earnings, read together (see `profits`); `services` holds the service of
   * each. With `booked` (the month-end list, Test Council S2-01), what of each box is invoiced too: its
   * Master Job's lines in one more call, and the rates of every departure day - an invoice in another
   * currency is valued at them though no box cost is set. `cargo`: the boxes' shipments, read already.
   */
  private async earningsOf(
    rows: readonly CoLoadingSailingRecord[],
    services: readonly { id: string; mode: string; inlandWeightKg: number | null; direction: string }[],
    companyId: string,
    more: { booked?: boolean; cargo?: ReadonlyMap<string, LinkedCargo[]> } = {},
  ): Promise<{ row: CoLoadingSailingRecord; fullPct: number | null; earnings: SailingEarnings }[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [cargo, planningPct, costs] = await Promise.all([more.cargo ?? repo.boxShipmentsOf(ids, companyId), coLoadingServiceService.planningVolumePct(companyId), boxCostRepo.listOf(ids, companyId)]);
    const costsOf = new Map<string, BoxCostStored[]>();
    for (const c of costs) costsOf.set(c.sailingId, [...(costsOf.get(c.sailingId) ?? []), storedCost(c)]);
    const serviceOf = (r: CoLoadingSailingRecord) => services.find((s) => s.id === r.serviceId);
    const linkedOf = (r: CoLoadingSailingRecord) => cargo.get(r.id) ?? [];
    const countedOf = (r: CoLoadingSailingRecord) => linkedOf(r).filter((s) => s.status !== CANCELLED_STATUS);
    // Each shipment's own box lines sorted by its sailing's service's direction, as the Master Job's are (Review money minor 15).
    const boxDirections = new Map(rows.flatMap((r) => linkedOf(r).map((s) => [s.id, serviceOf(r)?.direction] as const)));
    // The Master Job each box is read from: never another sailing's, nor one some of its shipments are not on (Review money minor 1).
    const ofSailings = more.booked ? await masterJobsOfSailingsFor(rows.map((r) => ({ masterJobId: r.masterJobId, counted: tellingOfBox(countedOf(r)) })), companyId) : new Set<string>();
    // The managers' "All invoices are in" of the boxes' costs, in one read (Review 2 money M2) - before their invoices are.
    const ticks = more.booked ? await boxCostRepo.invoicesInOf(ids, companyId) : [];
    const [money, masterJobs] = await Promise.all([
      moneyOf(rows.flatMap(linkedOf), (s) => boxDirections.get(s.id)),
      more.booked
        ? masterJobLinesOf(
            rows.map((r) => {
              const boxMasterJob = masterJobOfSailing(r, tellingOfBox(countedOf(r)), ofSailings);
              return { sailingId: r.id, masterJobId: boxMasterJob.id, leftOut: boxMasterJob.leftOut, direction: serviceOf(r)?.direction ?? "", mode: serviceOf(r)?.mode ?? "" };
            }),
          )
        : Promise.resolve(null),
    ]);
    // One read of the rates per departure date among the sailings that have a cost set ("" = no date: the latest rates).
    const days = await ratesOfDays([...new Set(rows.filter((r) => more.booked || costsOf.get(r.id)?.some((c) => c.amount !== null)).map((r) => r.departureDate ?? ""))]);
    const read = rows.flatMap((r) => {
      const service = serviceOf(r);
      if (!service) return [];
      const linked = linkedOf(r);
      const box = fillOf(r, service, planningPct, linked);
      const day = days.get(r.departureDate ?? "") ?? null;
      const boxCosts = boxCostsOf(r.containerCount, costsOf.get(r.id) ?? [], day, r.departureDate);
      const earnings = sailingEarnings(declaredRows(box), money, mastersOf(linked), boxCosts, box.fullPct);
      if (!more.booked) return [{ row: r, fullPct: box.fullPct, earnings }];
      const booked = boxBooked(boxCosts, masterJobs ? (masterJobs.get(r.id) ?? null) : null, ownLinesOf(inBoxOf(countedOf(r)), money), day, ticksOf(ticks, r.id));
      // Its costs nobody confirmed on the sailing, which the month-end list says as Earnings does (CO31-0458).
      const unconfirmedLines = unconfirmedCosts(costs.filter((c) => c.sailingId === r.id), r.containerCount);
      return [{ row: r, fullPct: box.fullPct, earnings: { ...earnings, unconfirmedLines, booked } }];
    });
    await rememberLapsed(ticks, read.flatMap((s) => ("booked" in s.earnings && s.earnings.booked ? [{ sailingId: s.row.id, booked: s.earnings.booked }] : [])), companyId);
    return read;
  }

  /**
   * Sets one container's Origin Costs, Ocean Freight and Destination Costs. For managers and admins
   * (the controller); allowed on a closed service too, to correct them (D17). Every changed line is
   * recorded with who changed it and the old and new figure (D16). With `confirm` ("Confirm as they
   * are", Test Council S2-05), a service's default sent unchanged is confirmed: written with the
   * person's name, and recorded as confirmed. Once the sailing has left, a figure is changed only with
   * a `reason`, kept in the record - judged on its stage under the lock (owner's decision, 29 Dec 2026).
   */
  async saveBoxCosts(id: string, containerNo: number, lines: BoxCostLineInput[], expected: BoxCostLineInput[] | null, actor: { userID: string; companyID: string }, confirm = false, reason = ""): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    const checked = checkBoxCosts(containerNo, sailing.containerCount, lines);
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    try {
      await boxCostRepo.save(sailing.id, actor.companyID, containerNo, checked.lines, expected, { id: actor.userID, name: await userNameOf(actor.userID) }, confirm, reason.trim(), (stage, changed) => {
        const refusal = boxCostLeftOutRefusal(lines, changed) ?? boxCostReasonRefusal(stageHasLeft(stage), changed, reason.trim());
        if (refusal) throw APIError.failedPrecondition(refusal);
      });
    } catch (err) {
      // Somebody else saved this container's costs since the dialog read them (K12): nothing is overwritten unseen.
      if (err instanceof BoxCostsChangedMeanwhile)
        throw APIError.failedPrecondition(changedMeanwhileWords("These costs were", err.by));
      throw err;
    }
  }

  /**
   * A manager ticks "All invoices are in" of one box cost of the sailing (`confirmed`), or takes it back
   * (Review 2 money M2, the owner's answer "Yes, add the tick"). For managers (the controller). The cost
   * is read as Earnings reads it - before the sailing's lock, as no other service is asked under a lock -
   * and `invoiced`, what its invoices came to as the person saw them, must be what they come to now:
   * else nothing is written and the person is asked to look again. The tick is offered only on a cost
   * with an invoice and something still to accrue, and taken back only where it is ticked
   * (lib/coLoadingInvoicesIn). Written under the sailing's lock with its record of changes. The cost's
   * new state is answered.
   */
  async setInvoicesIn(id: string, kind: string, confirmed: boolean, invoiced: { currency: string; amount: number }[], actor: { userID: string; companyID: string }): Promise<BoxCostBooking> {
    if (!isUuid(id)) throw APIError.notFound("Sailing not found");
    if (!isBoxCostKind(kind)) throw APIError.invalidArgument("Pick the box cost: Origin Costs, Ocean Freight or Destination Costs.");
    const sent = invoicedSent(invoiced);
    if ("error" in sent) throw APIError.invalidArgument(sent.error);
    const now = (await this.earnings(id, actor.companyID)).booked;
    const cost = now?.read ? now.costs.find((c) => c.kind === kind) : undefined;
    if (!cost) throw APIError.unavailable("What is invoiced for this box could not be read just now, so nothing was ticked. Try again in a moment.");
    if (!sameAmounts(cost.booked, sent.amounts)) throw APIError.aborted("The invoices of this cost changed meanwhile: look again");
    const refusal = invoicesInRefusal(cost, confirmed);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const written = await boxCostRepo.setInvoicesIn(id, actor.companyID, kind, confirmed ? sent.amounts : null, by, (live) => {
      // Under the lock: another manager may have ticked it, or taken it back, since it was read.
      if (!confirmed && !live) throw APIError.failedPrecondition(invoicesInRefusal({ ...cost, invoicesIn: undefined }, false)!);
      if (confirmed && live && live.lapsedAt === null && sameAmounts(live.invoiced, sent.amounts)) throw APIError.failedPrecondition(`"All invoices are in" was ticked meanwhile by ${live.confirmedByName || "someone else"}.`);
    });
    if (!written) throw APIError.notFound("Sailing not found");
    const after = (await this.earnings(id, actor.companyID)).booked;
    return after?.costs.find((c) => c.kind === kind) ?? cost;
  }

  /** The sailing's service, with its transit days; none when it cannot be read (the sailing shows no arrival then, and the read is logged). */
  private async serviceOrNone(serviceId: string, companyId: string): Promise<CoLoadingServiceItem | null> {
    try {
      return await coLoadingServiceService.get(serviceId, companyId);
    } catch (err) {
      log.warn(err, "Co-Loading: the service's transit days could not be read; the sailing is answered with no arrival", { serviceId });
      return null;
    }
  }

  /**
   * One sailing for its page: with the containers that have box costs a person set, which decide who
   * may edit it (K13), and the marks the board gives it (boardMarks) - its customers still to tell and
   * its short-shipped cargo, worked out as the board works them out, so its header says what the board
   * says without counting again - and its service's direction, by which the board keeps an Arrived box
   * on the water. When the service cannot be read, the box's marks and the direction are left out, as
   * its arrival is. No money.
   */
  async page(id: string, companyId: string): Promise<CoLoadingSailingItem> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Sailing not found");
    const [toPutRight, service, costedContainers, notTold, cargo, planningPct] = await Promise.all([
      toPutRightOf([row], companyId),
      this.serviceOrNone(row.serviceId, companyId),
      boxCostRepo.costedContainers(row.id, companyId),
      this.notToldOf([row], companyId),
      repo.boxShipments(row.id, companyId),
      coLoadingServiceService.planningVolumePct(companyId),
    ]);
    const box = service ? fillOf(row, service, planningPct, cargo) : null;
    const [inHub, checklists] = service && box ? await Promise.all([inHubOf([{ ...row, direction: service.direction, rows: box.rows }]), checklistsOf([{ id: row.id, direction: service.direction }], companyId)]) : [null, null];
    const arrival = await this.arrivalHeld(row, service, companyId);
    const offered = stageOfferOf(row.stage, arrival?.masterJobArrival?.actualArrival ?? null, await this.strippedAtHub(row, service), today());
    return { ...toItem(row, service), costedContainers, ...arrival, ...(offered ? { stageOffered: offered } : {}), ...boardMarks(row.id, box, notTold, toPutRight), ...todayMarks(row.id, inHub, checklists), ...(service ? { direction: service.direction } : {}) };
  }

  /** The arrival its Master Job holds, as the lists give it; none when it could not be read: the page then goes by the estimate. */
  private async arrivalHeld(row: CoLoadingSailingRecord, service: Transit, companyId: string): Promise<Pick<CoLoadingSailingItem, "masterJobArrival"> | undefined> {
    try {
      return (await masterJobArrivalsOf([row], () => service, companyId)).get(row.id);
    } catch (err) {
      log.warn(err, "Co-Loading: the arrival of a sailing's Master Job could not be read", { sailingId: row.id });
      return undefined;
    }
  }

  /** Whether our warehouse has stripped every container of an import box that has left: asked only then, and false when it does not answer. */
  private async strippedAtHub(row: CoLoadingSailingRecord, service: { direction: string } | null): Promise<boolean> {
    return !!row.masterJobId && service?.direction === "import" && (row.stage === "departed" || row.stage === "arrived") && (await boxStripped(row.masterJobId, row.containerCount));
  }

  /** The record of the box costs' changes, the last one first. */
  async boxCostChanges(id: string, companyId: string): Promise<BoxCostChange[]> {
    const sailing = await this.get(id, companyId);
    return (await boxCostRepo.changes(sailing.id, companyId)).map((c) => ({
      id: c.id,
      containerNo: c.containerNo,
      kind: c.kind as BoxCostChange["kind"],
      oldAmount: c.oldAmount === null ? null : Number(c.oldAmount),
      oldCurrency: c.oldCurrency,
      oldNote: c.oldNote,
      newAmount: c.newAmount === null ? null : Number(c.newAmount),
      newCurrency: c.newCurrency,
      newNote: c.newNote,
      ...(c.reason ? { reason: c.reason } : {}),
      ...(c.containerNo > 0 && c.changedById === null && c.changedByName === SERVICE_DEFAULT.name ? { serviceDefault: true } : {}),
      changedByName: c.changedByName,
      changedAt: c.changedAt.toISOString(),
    }));
  }

  /**
   * A manager checked the box costs against the departure date the screen showed (`departureDate`, null for none) and
   * left them as they are (owner's decision, 29 Dec 2026): kept in the record of changes, so Earnings stops saying the
   * date was moved after they were set. Refused when the date is another one by now. A closed service's too, as its box costs.
   */
  async costsChecked(id: string, departureDate: string | null, actor: { userID: string; companyID: string }): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    const done = await boxCostRepo.setChecked(sailing.id, actor.companyID, departureDate, { id: actor.userID, name: await userNameOf(actor.userID) });
    if (done === "gone") throw APIError.notFound("Sailing not found");
    if (done === "moved") throw APIError.failedPrecondition("The departure date was moved again meanwhile. Nothing was saved: check the box costs against the date shown now.");
  }

  /** The shipments taken off the sailing, the last one first, with who took each off and why. */
  async removed(id: string, companyId: string): Promise<SailingRemovedShipment[]> {
    const sailing = await this.get(id, companyId);
    return (await repo.removedFrom(sailing.id, companyId)).map(({ movedToVessel, movedToVoyage, ...r }) => ({
      ...r,
      movedTo: [movedToVessel, movedToVoyage].filter(Boolean).join(" "),
      removedAt: (r.removedAt ?? r.linkedAt).toISOString(),
      linkedAt: r.linkedAt.toISOString(),
    }));
  }

  /**
   * "Edit sailing": its vessel, voyage, ports, HUB and container type, its number of containers, its
   * cut-off and its departure date (Council Outlay 14, A2). Not while the service is closed. The
   * container type, the number of containers and the departure date move the box costs, so once a
   * box cost is set only managers and admins change them (Council Review 7, K13), and every change
   * goes into the record of changes, written with it. The change is judged on the sailing as
   * it is under its lock (repository setDetailsRecorded), so no box cost is set in between. A
   * service's default costs, untouched since the sailing was made, lock nothing (B4). The box's
   * "told that it is over" mark follows the new box, quietly (boxTouched). `expected` is the sailing
   * as the form showed it: a save over a colleague's change since then is refused, nothing written
   * (Owl Council 2, T6).
   */
  async setDetails(id: string, details: SailingDetails, actor: { userID: string; companyID: string; role: string }, expected: SailingShown | null = null): Promise<CoLoadingSailingItem> {
    const sailing = await this.get(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    // The name first: the record keeps it, and a lookup that fails must leave nothing written.
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const context = { today: today(), mayMoveCosts: canManageServices(actor.role), costsShown: expected?.costedContainers ?? null };
    const judge = (now: CoLoadingSailingRecord, costedContainers: number[]) => {
      const edit = sailingEdit(now, details, { ...context, costedContainers });
      if ("invalid" in edit) throw APIError.invalidArgument(edit.invalid);
      if ("denied" in edit) throw APIError.permissionDenied(edit.denied);
      return edit;
    };
    let row: CoLoadingSailingRecord | null;
    try {
      // A container added here gets the service's default box costs, as each does when a sailing is made (create).
      row = await repo.setDetailsRecorded(sailing.id, actor.companyID, details, by, judge, expected, { lines: serviceDefaultCosts(moneyOfRow(service).defaultBoxCosts), by: SERVICE_DEFAULT });
    } catch (err) {
      // Named: what was changed, and by whom it was last (Test Council S1-10). The dialog reads the
      // sailing again on this refusal and shows it as it is now, with what was typed in it kept.
      if (err instanceof SailingChangedMeanwhile) {
        const fields = err.fields ?? [];
        const what = fields.length > 0 ? `This sailing's ${listWords(fields)} ${fields.length === 1 ? "was" : "were"} changed meanwhile` : "This sailing was changed meanwhile";
        throw APIError.failedPrecondition(`${what}${err.by ? ` by ${err.by}` : ""}. Nothing was saved: the dialog now shows the sailing as it is, with your changes kept - check them and save again.`);
      }
      throw err;
    }
    if (!row) throw APIError.notFound("Sailing not found");
    await this.boxTouched(row.id, actor.companyID);
    await coLoadingAgentRecordService.weChanged(row.id, "dates", datesChangedWords(sailing, row), actor);
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * Sets the sailing's stage by hand (Council Outlay 14, C3): Open, Closed for cargo, Departed,
   * Arrived, Devanned. Not while the service is closed. The change goes into the sailing's record of
   * changes. Three rules, all judged under the sailing's lock:
   * - It leaves (Departed or later) only once every counted shipment is marked Loaded or
   *   Short-shipped; with `markLoaded` the ones not marked yet are marked Loaded in the same turn -
   *   the word of whoever sets the stage (L1).
   * - It does not leave while agents' bookings wait on it: they are answered first.
   * - Once it has left, only a manager or an admin sets it back to an earlier stage (C11).
   * Test Council S1, S2: the confirmed count of unmarked shipments must still hold (S1-12); a sailing
   * leaves with the day it left - given, it becomes its departure date in the same turn, and one with
   * no departure date is refused without it (S1-Q2 (b), S2-08); and closing it for cargo or letting
   * it leave while a party aboard matched in sanctions screening is a manager's step with a reason
   * (S2-Q2 (b)) - the marks read as the sailing's screening card serves them.
   */
  async setStage(id: string, stage: string, actor: { userID: string; companyID: string; role?: string }, options: StageOptions | boolean = false): Promise<CoLoadingSailingItem> {
    const opts: StageOptions = typeof options === "boolean" ? { markLoaded: options } : options;
    const markLoaded = opts.markLoaded === true;
    const sailing = await this.get(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const isManager = canManageServices(actor.role ?? "");
    // The seals its Master Job holds, asked for where a box of containers leaves (Council Outlay 18, D12; Outlay 19, C3),
    // and whether its VGM is on record where it is an export box.
    const masterJobId = stageHasLeft(stage) && hasContainers(service.mode) ? ((await repo.get(sailing.id, actor.companyID))?.masterJobId ?? null) : null;
    const seals = stageHasLeft(stage) && hasContainers(service.mode) ? await masterJobSeals(masterJobId, actor.companyID) : [];
    const vgmKnown = stageHasLeft(stage) && needsVgm(service) ? await vgmOnRecord(masterJobId, actor.companyID, sailing.containerCount) : true;
    const screened = stage === "closed" || stageHasLeft(stage) ? await this.screening(sailing.id, actor.companyID) : null;
    const screeningHits = screened?.hits ?? 0;
    const screeningUnread = screened?.read === false;
    // Parties nobody screened hold it as a match does (Council Outlay 19, C1); none are counted while the screening could not be read.
    const unscreened = screened?.read ? screened.unscreened : 0;
    const reason = (opts.screeningReason ?? "").trim();
    const row = await repo.setStageRecorded(
      sailing.id,
      actor.companyID,
      stage,
      by,
      (now, unmarked, nowRow, waitingBookings) => {
        // What a box we send ourselves has no record of as it leaves: a manager's step, with the reason (Council Outlay 19, C3).
        const boxLacking = nowRow && isLeaving(now, stage) ? ownBoxLacking(nowRow, service, seals, vgmKnown) : "";
        const holds = { screeningHits, unscreened, boxLacking };
        const judged = stageChange(now, stage, goAheadNote(goAheadHolds(now, stage, holds), reason) || (screeningUnread && goesAhead(now, stage) ? SCREENING_UNREAD_NOTE : ""));
        if ("error" in judged) throw APIError.invalidArgument(judged.error);
        // The stage is already this one - a colleague's change won, or the call was sent again: nothing is recorded,
        // so the day it left and the clearing of the ATD, which follow the change, are refused rather than done anyway
        // (a second Departed would write its day over the first one's ATDs; clearing is a manager's set-back only, S1-08).
        if (!judged.change && opts.departureDate) throw APIError.failedPrecondition(`This sailing is set to ${isSailingStage(now) ? SAILING_STAGE_LABEL[now] : now} already: no actual departure was written. Read the sailing again.`);
        if (!judged.change && opts.clearAtd) throw APIError.invalidArgument("The actual departure is cleared only when a sailing that has left is set back.");
        if (!judged.change || !isSailingStage(stage)) return judged.change;
        const refuse = (refusal: ReturnType<typeof stageMoveRefusal>) => {
          if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
          if (refusal) throw APIError.failedPrecondition(refusal.refused);
        };
        // What no reason gets past comes first; what a manager's reason gets past is asked last (below), so nobody
        // writes a reason for a step that is then refused all the same (Council Outlay 19, C1, C3).
        const judgedOn = { unmarked, markLoaded, isManager, unmarkedSeen: opts.unmarkedSeen, waitingBookings };
        refuse(stageMoveRefusal(now, stage, judgedOn));
        // A set-back of a sailing that has left asks whether its ATD is cleared (S1-08): a call that says nothing
        // either way was judged on the sailing before it left, so it is refused for the page to read it again and ask.
        if (stageHasLeft(now) && !stageHasLeft(stage) && opts.clearAtd === undefined)
          throw APIError.failedPrecondition("This sailing has left meanwhile: read it again and say whether to clear its actual departure as it is set back. Nothing was changed.");
        const leaving = isLeaving(now, stage);
        const unsealed = leaving && nowRow ? departWithoutBoxRefusal(lackingOf(nowRow, service, seals)) : null;
        if (unsealed) throw APIError.failedPrecondition(unsealed);
        if (opts.departureDate && !leaving) throw APIError.invalidArgument("The actual departure is written when the sailing leaves: set it to Departed, Arrived or Devanned from Open or Closed for cargo.");
        if (leaving && !opts.departureDate && nowRow && !nowRow.departureDate) throw APIError.invalidArgument("This sailing has no departure date: give the day it left.");
        if (opts.clearAtd && !(stageHasLeft(now) && !stageHasLeft(stage))) throw APIError.invalidArgument("The actual departure is cleared only when a sailing that has left is set back.");
        refuse(stageMoveRefusal(now, stage, { ...judgedOn, ...holds, screeningReason: reason, screeningUnread }));
        return judged.change;
      },
      { cancelledStatus: CANCELLED_STATUS, markLoaded: (now) => isSailingStage(stage) && marksLoadedOnLeaving(now, stage, markLoaded), departureOnLeaving: opts.departureDate },
    );
    if (!row) throw APIError.notFound("Sailing not found");
    if (row.stage !== sailing.stage) await coLoadingAgentRecordService.weChanged(row.id, "stage", stageWords(row.stage, row.departureDate), actor);
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * Marks where these shipments stand in the sailing's box (Owl Council 2, L1): Booked, In hub,
   * Loaded or Short-shipped, all or none, by anyone - not while the service is closed. The mark is
   * what "sailed" and the load list go by, and a Short-shipped one takes no room in the box and no share of its costs. Once the
   * sailing has left, only managers and admins set one back to Booked or In hub (Test Council
   * S1-06) - judged again on the stage under the sailing's lock, which a stage change takes too: one
   * set to Departed while the mark waited for it holds (Review R1-m11).
   */
  async setLoadStates(id: string, shipmentIds: string[], state: string, actor: { userID: string; companyID: string; role?: string }, within?: WithinBox, said?: SaidOfMark): Promise<{ marked: number }> {
    const ids = this.several(shipmentIds, "mark");
    if (!isLoadState(state)) throw APIError.invalidArgument(`Pick the mark: ${Object.values(LOAD_STATE_LABEL).join(", ")}.`);
    const sailing = await this.get(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const isManager = canManageServices(actor.role ?? "");
    const notYours = loadMarkRefusal(sailing.stage, state, isManager);
    if (notYours) throw APIError.permissionDenied(notYours);
    // Read before the lock (it asks the Customer Database), judged under it: a Short-shipped one marked Loaded comes aboard.
    const aboard = state === "loaded" && !isManager && sailing.stage !== "open" ? await this.screeningAboard(sailing.id, ids, actor.companyID) : null;
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const judged = (now: CoLoadingSailingRecord) => {
      const refusal = loadMarkRefusal(now.stage, state, isManager) ?? loadedWithMatchRefusal(now.stage, state, isManager, aboard);
      if (refusal) throw APIError.permissionDenied(refusal);
    };
    if (!(await repo.setLoadStates(sailing.id, ids, actor.companyID, state, by, judged, within, said))) throw APIError.notFound("A shipment is no longer on this sailing: nothing was marked. Read the list again.");
    // Short-shipped takes it out of the box, any other mark puts it back: the "told that it is over" mark follows.
    await this.boxTouched(sailing.id, actor.companyID, [], false);
    if (state !== "short_shipped") await this.tellDangerousAboard(sailing.id, ids, actor);
    return { marked: ids.length };
  }

  /**
   * Dangerous goods declared on a shipment while it was Short-shipped were told to nobody: it was not in the box. Marked
   * back into it, they are told now, once (tellDangerous claims it). Best effort: the mark stands.
   */
  private async tellDangerousAboard(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string; role?: string }): Promise<void> {
    try {
      const sailing = await repo.get(sailingId, actor.companyID);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, actor.companyID);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(actor.companyID), await repo.boxShipments(sailing.id, actor.companyID));
      for (const row of box.rows) if (shipmentIds.includes(row.shipmentId) && row.dangerousSinceLinked) await this.tellDangerous(sailing, box, row.shipmentId, actor.companyID, actor.userID, undefined, actor.role);
    } catch (err) {
      log.warn(err, "Co-Loading: the box could not be read for dangerous goods after a mark", { sailingId });
    }
  }

  /** How many parties of these shipments of the sailing matched in sanctions screening, counted as aboard whatever their mark is now, and whether it could be read. */
  private async screeningAboard(sailingId: string, shipmentIds: readonly string[], companyId: string): Promise<{ hits: number; read: boolean }> {
    const parties = (await repo.partiesOf([sailingId], companyId)).filter((p) => shipmentIds.includes(p.shipmentId)).map((p) => ({ ...p, loadState: "loaded" }));
    const known = await this.lastScreenings(parties, companyId);
    const own = sailingScreening(parties, known?.byId ?? null, today(), CANCELLED_STATUS, known?.matchedByName);
    return { hits: own.hits, read: own.read };
  }

  /** The same of shipments not linked to a sailing yet: how many of them have a party that matched. */
  private async screeningToLink(shipmentIds: readonly string[], companyId: string): Promise<{ hits: number; read: boolean }> {
    const { read, shipments } = await coLoadingPartyScreeningService.ofShipments(shipmentIds, companyId);
    return { read, hits: shipments.filter((s) => s.hits > 0).length };
  }

  /**
   * Removes a sailing made by mistake (Council Outlay 14, D4): a manager or admin, while it holds no
   * shipment, no waiting booking of an agent, no Master Job and no box cost a person set - the service's untouched defaults do not
   * keep it (B4) - and not while the service is closed. Judged under the sailing's lock, which a link,
   * a move, setting its Master Job and a save of its box costs wait for, so nothing comes in between.
   */
  async remove(id: string, actor: { userID: string; companyID: string; role: string }): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const mayRemove = canManageServices(actor.role);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const gone = await repo.removeJudged(sailing.id, actor.companyID, by, (linkedShipments, costedContainers, masterJob, cancelledShipments, waitingBookings) => {
      const refusal = sailingRemovalRefusal({ linkedShipments, cancelledShipments, costedContainers, masterJob, waitingBookings }, mayRemove);
      if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
      if (refusal) throw APIError.failedPrecondition(refusal.refused);
    });
    if (!gone) throw APIError.notFound("Sailing not found");
  }

  /**
   * The board of all services (Council Outlay 14, A6): every open service's sailings still to come
   * with how full each box is and the room left, and each service's shipments waiting for a box.
   * For everyone; no money. Read together: the services, their coming sailings, the cargo of all
   * those boxes in two reads, and the waiting shipments in one.
   */
  async board(companyId: string): Promise<CoLoadingBoard> {
    // Open services only, as users see them: a closed one takes nothing new.
    const services = await coLoadingServiceService.list(companyId, "user");
    const [coming, planningPct, waiting, slippedBefore] = await Promise.all([
      // With the ones whose date has passed and whose stage has not moved on: they stay on the board (Owl Council 2, L5),
      // those of the last 60 days; the older ones are counted (Test Council S1-09).
      repo.comingOfServices(services.map((s) => s.id), companyId, today(), true),
      coLoadingServiceService.planningVolumePct(companyId),
      repo.waitingByKind(companyId),
      repo.slippedBeforeOfServices(services.map((s) => s.id), companyId, today()),
    ]);
    // The boxes on the water (Owl Council 2, L6): left and not yet devanned, where most of an import box's work is.
    const water = await repo.onTheWaterOfServices(services.map((s) => s.id), companyId);
    const all = [...coming, ...water];
    const serviceOf = (c: CoLoadingSailingRecord) => services.find((s) => s.id === c.serviceId);
    const [toPutRight, cargo, notTold, screening, arrivals, booked, checklists, agentWaiting] = await Promise.all([
      toPutRightOf(all, companyId),
      repo.boxShipmentsOf(all.map((c) => c.id), companyId),
      this.notToldOf(all, companyId),
      this.screeningMarksOf(all, companyId),
      masterJobArrivalsOf(all, serviceOf, companyId),
      waitingInBoxes(all, companyId),
      checklistsOf(all.map((c) => ({ id: c.id, direction: serviceOf(c)?.direction ?? "" })), companyId),
      agentWaitingOf(companyId),
    ]);
    const boxes = new Map(all.flatMap((c) => {
      const service = serviceOf(c);
      return service ? [[c.id, { service, box: fillOf(c, service, planningPct, cargo.get(c.id) ?? [], booked.get(c.id)) }] as const] : [];
    }));
    const inHub = await inHubOf(all.flatMap((c) => {
      const own = boxes.get(c.id);
      return own ? [{ ...c, direction: own.service.direction, rows: own.box.rows }] : [];
    }));
    const row = (c: CoLoadingSailingRecord) => {
      const own = boxes.get(c.id);
      if (!own) return [];
      const { service, box } = own;
      return [
        {
          ...toItem(c, service),
          ...arrivals.get(c.id),
          serviceLabel: service.name,
          fill: boxFillOf(box),
          free: { cbm: box.volume?.free ?? null, kg: box.weight?.free ?? null },
          cancelled: box.notCounted,
          dangerous: box.rows.filter(dangerousAboard).length,
          ...boardMarks(c.id, box, notTold, toPutRight),
          ...todayMarks(c.id, inHub, checklists),
          direction: service.direction,
          // Its parties not screened, and those that matched (Owl Council 2, C9); left out when the Customer Database did not answer.
          ...(screening ? { screening: screening.get(c.id) ?? { unscreened: 0, hits: 0 } } : {}),
        },
      ];
    };
    return {
      sailings: coming.flatMap(row),
      onTheWater: water.flatMap(row),
      services: services.map((s) => {
        // The waiting shipments' Service Names come trimmed and lower-cased as the service's page reads them (shipment.repository serviceNameKey).
        const own = s.serviceName.trim().toLowerCase();
        // Of its Service Name, and of the kind its box is for: a full load or an air job waits for no LCL box.
        const mine = own ? waiting.filter((w) => w.serviceName === own && !oddInBox(s.mode, w, s.direction)) : [];
        // Two open services of one lane count the same shipments twice (Test Council S1-13): the other one is named (coLoadingServiceService list).
        const sum = (of: (w: (typeof mine)[number]) => number) => mine.reduce((n, w) => n + Number(of(w) || 0), 0);
        return {
          id: s.id,
          name: s.name,
          frequency: s.frequency,
          waiting: sum((w) => w.shipments),
          // How much waits, as the box would count it (Council Outlay 19, K7).
          waitingCbm: Math.round(sum((w) => w.volumeCbm) * 100) / 100,
          waitingKg: Math.round(sum((w) => w.weightKg)),
          ...(s.sameLaneAs ? { sameLaneAs: s.sameLaneAs } : {}),
          direction: s.direction,
          coordinatorIds: s.coordinatorIds,
          ...(agentWaiting ? { agentWaiting: agentWaiting.get(s.id) ?? 0 } : {}),
        };
      }),
      slippedBefore,
    };
  }

  /**
   * How many customers of each of these sailings are still to tell (Owl Council 2, S2): of the
   * shipments rolled on from it, left behind by it or told dates that have moved and, once it has left, of those that sailed - worked out as each
   * sailing's own "Customers to tell" does, for all of them in a few reads. Null when it could not
   * be read: the board, and a sailing's own page, then show no such mark rather than a 0.
   */
  private async notToldOf(sailings: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, number> | null> {
    if (sailings.length === 0) return new Map();
    try {
      const sailingIds = sailings.map((s) => s.id);
      const [links, changes] = await Promise.all([coLoadingLogRepository.noticeLinksOf(sailingIds, companyId), coLoadingLogRepository.departureChangesOf(sailingIds, companyId)]);
      const notices = await shipmentCustomerNoticeRepository.ofKinds([...new Set(links.map((l) => l.shipmentId))], NOTICE_KINDS_READ, companyId);
      const told = notices.map((n) => ({ shipmentId: n.shipmentId, kind: n.kind, toldAt: n.createdAt, toldByName: "", channel: n.channel, etaPod: n.etaPod }));
      return new Map(
        sailings.map((s) => {
          const hasSailed = stageHasLeft(s.stage);
          const own = links.filter((l) => l.sailingId === s.id).map((l) => ({ ...l, movedTo: "" }));
          return [s.id, notToldCount(customerLists(own, told, { departureDate: s.departureDate, hasSailed, changes: changes.filter((c) => c.sailingId === s.id) }, CANCELLED_STATUS), hasSailed)];
        }),
      );
    } catch (err) {
      log.warn(err, "Co-Loading: the customers still to tell could not be counted; no such mark is shown", { sailings: sailings.length });
      return null;
    }
  }

  /**
   * The profit of every sailing still to come, for the board (D8). For managers: the controller lets
   * only them ask. Worked out as each service's own list does (profits), for the coming sailings only
   * and all of them together: the sailings that have left are not read.
   */
  async boardProfits(companyId: string): Promise<SailingProfit[]> {
    const services = await coLoadingServiceService.list(companyId, "user");
    const coming = await repo.comingOfServices(services.map((s) => s.id), companyId, today(), true);
    return (await this.earningsOf(coming, services, companyId)).map(({ row, earnings }) => sailingProfit(row.id, earnings));
  }

  /**
   * The main search in Co-Loading: the services `role` sees and their sailings that have
   * every word typed - in a service's name, Service Name, route or note; in a sailing's vessel,
   * voyage, ports or HUB. Services first, then sailings, the newest first.
   */
  async searchMain(companyId: string, role: string, q: string, limit: number): Promise<{ items: SearchCoLoadingItem[]; total: number }> {
    const services = await coLoadingServiceService.list(companyId, role);
    const sailings = await repo.listOfServices(services.map((s) => s.id), companyId);
    const found: SearchCoLoadingItem[] = [
      ...services
        .filter((s) => hasEveryWord([s.name, s.serviceName, s.origin, s.destination, s.note], q))
        .map((s) => ({ kind: "service", id: s.id, serviceId: s.id, title: s.name, serviceLabel: "", serviceName: s.serviceName, pol: s.origin, pod: s.destination, cutoffDate: null, departureDate: null, closed: s.closedAt !== null })),
      ...sailings.flatMap((r) => {
        const service = services.find((s) => s.id === r.serviceId);
        if (!service || !hasEveryWord([r.vessel, r.voyage, r.pol, r.pod, r.hub, service.name], q)) return [];
        return [{ kind: "sailing", id: r.id, serviceId: r.serviceId, title: [r.vessel, r.voyage].filter(Boolean).join(" "), serviceLabel: service.name, serviceName: service.serviceName, pol: r.pol, pod: r.pod, cutoffDate: r.cutoffDate, departureDate: r.departureDate, closed: service.closedAt !== null }];
      }),
    ];
    return { items: found.slice(0, limit), total: found.length };
  }

  /**
   * The sailing's box as the Loading Planner takes it (Council Outlay 14, C1): its counted shipments'
   * cargo lines under their job numbers, a Short-shipped one's left out. Read by everyone; a closed service's sailing too.
   */
  async planCargo(id: string, companyId: string): Promise<SailingPlanCargo> {
    const sailing = await this.get(id, companyId);
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const linked = await repo.boxShipments(sailing.id, companyId);
    return planCargoOf(sailing, service.name, linked.map((s) => ({ ...s, cancelled: s.status === CANCELLED_STATUS })));
  }

  /**
   * What a loading plan linked to the sailing is to call it now; null when the company has no such
   * live sailing. A service not found leaves its name out of the reference; any other failure is
   * thrown, and the Loading Planner says it could not check the link (loadingPlan.service).
   */
  async referenceOf(id: string, companyId: string): Promise<string | null> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) return null;
    const service = await coLoadingServiceService.get(row.serviceId, companyId).catch((err: unknown) => {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      throw err;
    });
    return sailingReference(row, service?.name ?? "");
  }

  /** The sailing each of these shipments is on, by shipment, for the Shipments list's Sailing column: one read for the page. */
  async sailingsOfShipments(shipmentIds: string[], companyId: string): Promise<Map<string, { id: string; serviceId: string; name: string }>> {
    const rows = await repo.sailingsOf(shipmentIds, companyId);
    return new Map(rows.map((l) => [l.shipmentId, { id: l.sailingId, serviceId: l.serviceId, name: [l.vessel, l.voyage].filter(Boolean).join(" ") }]));
  }

  /**
   * A shipment's place in Co-Loading, for its own page (Council Outlay 14, A1): the sailing it is
   * on with how full that box is, and the sailings still to come it could go on - those of the open
   * services that stand for its Service Name and take its kind of shipment. No money.
   */
  async ofShipment(shipmentId: string, companyId: string): Promise<ShipmentSailing> {
    const [shipment] = isUuid(shipmentId) ? await repo.shipmentsToLink([shipmentId], companyId) : [];
    if (!shipment) throw APIError.notFound("Shipment not found");
    const [on, open, planningPct] = await Promise.all([
      repo.sailingOfShipment(shipment.id, companyId),
      coLoadingServiceService.list(companyId, "user"),
      coLoadingServiceService.planningVolumePct(companyId),
    ]);
    const own = shipment.serviceName.trim().toLowerCase();
    const services = own ? open.filter((s) => s.serviceName.trim().toLowerCase() === own && !oddInBox(s.mode, shipment, s.direction)) : [];
    // A closed service's sailing still shows on its shipment: it stays in the app.
    const onService = on ? (services.find((s) => s.id === on.serviceId) ?? (await coLoadingServiceService.get(on.serviceId, companyId))) : null;
    // It moves within the service it is on, also once its Service Name says another: that one's sailings are offered too.
    const offered = onService && onService.closedAt === null && !services.some((s) => s.id === onService.id) ? [...services, onService] : services;
    const coming = await repo.comingOfServices(offered.map((s) => s.id), companyId, today());
    const boxes = [...(on && !coming.some((c) => c.id === on.id) ? [on] : []), ...coming];
    const [cargo, booked] = await Promise.all([repo.boxShipmentsOf(boxes.map((c) => c.id), companyId), waitingInBoxes(boxes, companyId)]);
    const withFill = (r: CoLoadingSailingRecord, service: { name: string; mode: string; direction: string; inlandWeightKg: number | null; transitDays: number | null; hubDays: number | null }) => ({
      ...toItem(r, service),
      serviceLabel: service.name,
      fill: boxFillOf(fillOf(r, service, planningPct, cargo.get(r.id) ?? [], booked.get(r.id))),
    });
    // Its parties' screening for the mark beside its sailing (Test Council S2-Q2), read with it, where Co-Loading is for it.
    const screening = on || services.length > 0 ? await this.partiesScreeningOf([shipment.id], companyId) : null;
    const mine = screening?.byShipment.get(shipment.id);
    return {
      on: on && onService ? { ...withFill(on, onService), serviceClosed: onService.closedAt !== null } : null,
      services: services.map((s) => ({ id: s.id, name: s.name })),
      coming: coming.flatMap((c) => {
        const service = offered.find((s) => s.id === c.serviceId);
        return service ? [withFill(c, service)] : [];
      }),
      ...(screening ? { screening: mine ?? { read: screening.read, parties: [], unscreened: 0, hits: 0 } } : {}),
    };
  }

  /**
   * These shipments' parties in sanctions screening (Test Council S2-Q2), by shipment, for the reads that show the mark
   * with what they already load: a shipment's sailing chip, and the shipments Link shipments offers.
   */
  async partiesScreeningOf(shipmentIds: readonly string[], companyId: string): Promise<{ read: boolean; byShipment: Map<string, ShipmentPartiesScreening> }> {
    const { read, shipments } = await coLoadingPartyScreeningService.ofShipments(shipmentIds, companyId);
    return { read, byShipment: new Map(shipments.map((s) => [s.shipmentId, { read, parties: s.parties, unscreened: s.unscreened, hits: s.hits }])) };
  }

  /**
   * What refuses a move whoever asks for it and whatever is moved: a closed service, a sailing it cannot go to, no reason.
   * A roll asks it before the shipments' people and the warehouse (coLoadingRoll.service move). The sailing they leave,
   * and the day it was judged on.
   */
  async moveAsked(sailingId: string, toSailingId: string, reason: string, companyId: string, several = false): Promise<{ from: CoLoadingSailingItem; day: string }> {
    const from = await this.get(sailingId, companyId);
    await coLoadingServiceService.requireOpen(from.serviceId, companyId);
    const day = today();
    const to = isUuid(toSailingId) ? await repo.get(toSailingId, companyId) : null;
    const refusal = moveRefusal(from, to, reason, day, several);
    if (refusal) throw APIError.invalidArgument(refusal);
    return { from, day };
  }

  /**
   * "Move to another sailing": the shipment leaves this sailing for another of the same service,
   * with the reason it is left behind here, in one turn. Not while the service is closed.
   */
  async moveShipment(sailingId: string, shipmentId: string, toSailingId: string, reason: string, actor: { userID: string; companyID: string }): Promise<void> {
    const { from, day } = await this.moveAsked(sailingId, toSailingId, reason, actor.companyID);
    // A shipment the box is not for stays out of the next box too (K3): it is taken off, not moved on.
    const service = await coLoadingServiceService.get(from.serviceId, actor.companyID);
    const [moved] = isUuid(shipmentId) ? await repo.shipmentsToLink([shipmentId], actor.companyID) : [];
    const odd = moved ? oddInBox(service.mode, moved, service.direction) : null;
    if (moved && odd) throw APIError.failedPrecondition(`${moved.jobNumber} is ${odd}: it cannot go on another sailing of this service. Remove it from this one instead.`);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const outcome = isUuid(shipmentId) ? await repo.move(from.id, toSailingId, shipmentId, actor.companyID, by, reason.trim(), this.moveJudged(reason, day)) : "not_on_it";
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "not_on_it") throw APIError.notFound("The shipment is not on this sailing.");
    await Promise.all([this.boxTouched(toSailingId, actor.companyID, [shipmentId], false), this.boxTouched(from.id, actor.companyID, [], false)]);
  }

  /**
   * A move judged again on both sailings as they are under their lock (repository moveMany): the
   * target may have left or been removed since it was read. The new links keep the reason when the
   * target is closed for cargo (Council Outlay 14, C3).
   */
  private moveJudged(reason: string, day: string): MoveJudge {
    return (from, to) => {
      const refusal = moveRefusal(from, to, reason, day);
      if (refusal) throw APIError.invalidArgument(refusal);
      return to && to.stage !== "open" ? reason.trim() : "";
    };
  }

  /**
   * A manager sets a lower cargo weight for the service's inland leg, or takes it off (null). Its
   * sailings still to come are weighed against the new limit: their "told that it is over" marks
   * follow (marksUpToDate).
   */
  async setInlandWeight(serviceId: string, inlandWeightKg: number | null, companyId: string, expected?: number | null, userId?: string): Promise<CoLoadingServiceItem> {
    const service = await coLoadingServiceService.setInlandWeight(serviceId, inlandWeightKg, companyId, expected, userId);
    await this.marksUpToDate(await repo.comingOfServices([service.id], companyId, today()), [service], companyId);
    return service;
  }

  /**
   * A manager sets the company's planning share (50 to 100 percent). Every box still to come of an
   * open service is measured by it: their "told that it is over" marks follow (marksUpToDate).
   */
  async savePlanningPct(planningVolumePct: number, actor: { userID: string; companyID: string; role: string }, expected?: number): Promise<CoLoadingSettings> {
    const settings = await coLoadingServiceService.saveSettings(planningVolumePct, actor, expected);
    const open = await coLoadingServiceService.list(actor.companyID, "user");
    await this.marksUpToDate(await repo.comingOfServices(open.map((s) => s.id), actor.companyID, today()), open, actor.companyID);
    return settings;
  }

  /**
   * Sets each of these sailings' "told that it is over" mark to how its box stands now, quietly, as
   * boxTouched does: a change of the boxes' limits tells nobody in a chat. A box it takes over is
   * marked as told, so a later cargo change that did not take it over posts nothing; one it brings
   * back within its limits is told about again once cargo takes it over. All the boxes in two reads.
   * Best effort: what was saved stays saved.
   */
  private async marksUpToDate(sailings: readonly CoLoadingSailingRecord[], services: readonly { id: string; mode: string; direction: string; inlandWeightKg: number | null }[], companyId: string): Promise<void> {
    if (sailings.length === 0) return;
    try {
      const [cargo, planningPct] = await Promise.all([repo.boxShipmentsOf(sailings.map((s) => s.id), companyId), coLoadingServiceService.planningVolumePct(companyId)]);
      for (const sailing of sailings) {
        const service = services.find((s) => s.id === sailing.serviceId);
        if (!service) continue;
        const over = boxIsOver(fillOf(sailing, service, planningPct, cargo.get(sailing.id) ?? []));
        if (over !== sailing.overNotified) await repo.setOverNotified(sailing.id, companyId, over);
      }
    } catch (err) {
      log.warn(err, "Co-Loading: the boxes' over-the-limit marks could not be brought up to date", { sailings: sailings.length });
    }
  }

  /**
   * After the box changed by hand - its shipments linked, moved or taken off, a shipment of it
   * deleted, the sailing edited: remembers what each of `linked` counts now as its figures of the day
   * of linking, and sets the sailing's "told that it is over" mark to how the box stands - quietly:
   * whoever links over the limit was warned on the screen, and the sailing's page marks a box over
   * its limit under its header (Council Outlay 14, C4). `marksOver` false - a move, a removal - only
   * clears the mark: nobody was told in a chat, so cargo that makes the box worse later is still told
   * about (cargoChanged). Best effort: the change itself is made either way.
   */
  async boxTouched(sailingId: string, companyId: string, linked: readonly string[] = [], marksOver = true): Promise<void> {
    try {
      const sailing = await repo.get(sailingId, companyId);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), await repo.boxShipments(sailing.id, companyId));
      if (linked.length > 0) await repo.rememberLinked(sailing.id, companyId, declaredRows(box).filter((r) => linked.includes(r.shipmentId)));
      const over = boxIsOver(box);
      if (over !== sailing.overNotified && (marksOver || !over)) await repo.setOverNotified(sailing.id, companyId, over);
    } catch (err) {
      log.warn(err, "Co-Loading: a box's remembered figures could not be brought up to date", { sailingId });
    }
  }

  /**
   * A shipment's cargo, or whether it counts (its status), was changed (Council Outlay 14, C4): when
   * that takes its sailing's box over the limit, a line goes into the shipment's chat tagging its
   * Person in Charge and Holiday Cover and whoever made the sailing (D11) - once, until the box is
   * back within its limits. The telling is claimed before the line is written, so of two saves at one
   * moment one tells, and a line that cannot be written gives the claim back for the next change to
   * tell. A change no person made (an internal call for the company, `authorId` "") is written as the
   * company's service identity. A box a roll left over its limit is told about once cargo in it changes,
   * not for a save that leaves the cargo as it was (overByHand) - unless it brings a cancelled shipment
   * back into the box (`countsAgain`). `lines`: the cargo lines before and after a save that filled in the details of
   * dangerous goods (tellDangerous). Best effort, after the shipment is saved: it never fails the save.
   */
  async cargoChanged(shipmentId: string, companyId: string, authorId: string, countsAgain = false, lines?: CargoLinesSave): Promise<void> {
    try {
      const [link] = await repo.sailingsOf([shipmentId], companyId);
      if (!link) return;
      const sailing = await repo.get(link.sailingId, companyId);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
      const linked = await repo.boxShipments(sailing.id, companyId);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), linked);
      // Its own try: a failure here must not keep an over box from being told about, nor the other way round.
      await this.tellDangerous(sailing, box, shipmentId, companyId, authorId, lines);
      const step = overStep(boxIsOver(box), sailing.overNotified);
      if (step === "clear") await repo.setOverNotified(sailing.id, companyId, false);
      if (step !== "tell") return;
      // Short-shipped, it is not in the box: nothing changed on it took the box over.
      if (!box.rows.some((r) => r.shipmentId === shipmentId && aboard(r))) return;
      // Only where its figures of the day of linking are remembered: else "unchanged" is not known.
      const own = linked.find((s) => s.id === shipmentId);
      if (!countsAgain && own?.linkedWeightKg != null && own.linkedVolumeCbm != null && overByHand(box, shipmentId)) return;
      const row = box.rows.find((r) => r.shipmentId === shipmentId);
      const shipment = row ? await repo.peopleOf(shipmentId, companyId) : null;
      // Off the box, or deleted, meanwhile: nobody is told now, and the mark stays unset for the next change to tell.
      if (!row || !shipment) return;
      const author = isUuid(authorId) ? authorId : (await serviceActor(companyId)).userID;
      const notice = boxOverNotice(shipment, { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), createdById: sailing.createdById }, await companyUsers(), box, { now: row, change: row.sinceLinked ?? null }, author);
      if (!(await repo.claimOverNotice(sailing.id, companyId))) return;
      try {
        await shipmentCommentRepository.createForCompany(companyId, { shipmentId, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      } catch (err) {
        await repo.setOverNotified(sailing.id, companyId, false);
        throw err;
      }
    } catch (err) {
      log.warn(err, "Co-Loading: a cargo change could not be checked against its box", { shipmentId });
    }
  }

  /**
   * A shipment that is dangerous goods now and was not on the day it was linked (Owl Council 2, C10):
   * a line goes into its chat tagging its Person in Charge and Holiday Cover and whoever made the
   * sailing - once: the telling is claimed on its link first, and given back when the line cannot be
   * written. A link from before this was remembered tells nothing. Told while a line was half filled, it is
   * told once more by the save that completes the line for the first time (`lines`; lib/coLoadingDangerousDetails).
   * `role`: of who did it, for whom the users are read as (readAs). Best effort, never throws.
   */
  private async tellDangerous(sailing: CoLoadingSailingRecord, box: BoxUtilization, shipmentId: string, companyId: string, authorId: string, lines?: CargoLinesSave, role?: string): Promise<void> {
    try {
      const row = box.rows.find((r) => r.shipmentId === shipmentId);
      if (!row || !dangerousAboard(row) || !row.dangerousSinceLinked) return;
      const shipment = await repo.peopleOf(shipmentId, companyId);
      if (!shipment) return;
      const tell = async (completed: boolean, since: Date, said: (messages: string[]) => boolean): Promise<void> => {
        const author = isUuid(authorId) ? authorId : (await serviceActor(companyId)).userID;
        // Once the box has sailed, the managers hear of it too (Test Council S1-11); the line is worded by the stage.
        const as = await readAs(role, companyId);
        const managers = stageHasLeft(sailing.stage) ? (await companyUsersWithRoles(as)).filter((u) => canManageServices(u.role)) : [];
        const notice = dangerousSinceLinkedNotice(shipment, { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), createdById: sailing.createdById, stage: sailing.stage }, await companyUsers(as), row.adr, author, managers, completed);
        await shipmentCommentRepository.createUnless(companyId, { shipmentId, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) }, since, said);
      };
      const claiming = new Date();
      if (!(await repo.claimDangerousNotice(sailing.id, shipmentId, companyId))) {
        const toldAt = lines && goodsCompleted(lines).length > 0 ? await repo.dangerousToldAt(sailing.id, shipmentId, companyId) : null;
        if (!lines || !toldAt) return;
        // A little before the claim: the app's clock wrote that one, the database's the lines and the history.
        const since = new Date(toldAt.getTime() - 5_000);
        const goods = goodsCompleted(lines, earlierSaves(await shipmentAuditRepository.listByShipmentId(shipmentId, companyId, ["cargoDimensions"], 200), lines, since));
        if (goods.length > 0) await tell(true, since, (messages) => detailsTold(messages, goods));
        return;
      }
      try {
        // The save that completed the goods may have told of them while this one was on its way: nothing is left to say.
        await tell(false, claiming, (messages) => messages.some(isDangerousNotice));
      } catch (err) {
        await repo.unclaimDangerousNotice(sailing.id, shipmentId, companyId);
        throw err;
      }
    } catch (err) {
      log.warn(err, "Co-Loading: a shipment turned dangerous goods after linking could not be told about", { shipmentId });
    }
  }

  /** The shipments named, each once: at least one, at most what one call takes. */
  private several(shipmentIds: string[], doing: string): string[] {
    const ids = [...new Set(shipmentIds)];
    if (ids.length === 0) throw APIError.invalidArgument(`Pick the shipments to ${doing}.`);
    if (ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    if (!ids.every(isUuid)) throw APIError.notFound("A shipment is not on this sailing.");
    return ids;
  }

  /**
   * Moves several shipments to another sailing of the service with one reason, all or none (Council
   * Outlay 14, A9): the rules of a single move hold for each. Not while the service is closed.
   */
  async moveShipments(sailingId: string, shipmentIds: string[], toSailingId: string, reason: string, actor: { userID: string; companyID: string }, within?: WithinBox): Promise<{ moved: number }> {
    const ids = this.several(shipmentIds, "move");
    const { from, day } = await this.moveAsked(sailingId, toSailingId, reason, actor.companyID, ids.length > 1);
    // A shipment the box is not for stays out of the next box too (K3): none is moved while one of them is such.
    const service = await coLoadingServiceService.get(from.serviceId, actor.companyID);
    const odd = (await repo.shipmentsToLink(ids, actor.companyID)).flatMap((s) => {
      const why = oddInBox(service.mode, s, service.direction);
      return why ? [`${s.jobNumber} is ${why}`] : [];
    });
    if (odd.length > 0) throw APIError.failedPrecondition(`${odd.join(", ")}: ${odd.length === 1 ? "it" : "they"} cannot go on another sailing of this service. Remove ${odd.length === 1 ? "it" : "them"} from this one instead. Nothing was moved.`);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const outcome = await repo.moveMany(from.id, toSailingId, ids, actor.companyID, by, reason.trim(), this.moveJudged(reason, day), within);
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "not_on_it") throw APIError.notFound("A shipment is no longer on this sailing: nothing was moved. Read the list again.");
    await Promise.all([this.boxTouched(toSailingId, actor.companyID, ids, false), this.boxTouched(from.id, actor.companyID, [], false)]);
    return { moved: ids.length };
  }

  /**
   * A removal judged on the sailing as it is under its lock (repository unlinkMany): once it is no
   * longer Open - closed for cargo, or left - a shipment is taken off only with a reason, which its
   * link keeps (Owl Council 2, C11). An Open sailing asks none and keeps none.
   */
  private removalJudged(reason: string | undefined): RemovalJudge {
    return (now) => {
      const refusal = removalReasonRefusal(now.stage, reason);
      if (refusal) throw APIError.invalidArgument(refusal);
      return now.stage === "open" ? "" : (reason ?? "").trim();
    };
  }

  /** Takes several shipments off the sailing, all or none, with the reason once it is no longer Open. Not while the service is closed. */
  async unlinkShipments(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string }, reason?: string): Promise<{ removed: number }> {
    const ids = this.several(shipmentIds, "remove");
    const sailing = await this.get(sailingId, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    if (!(await repo.unlinkMany(sailing.id, ids, actor.companyID, by, this.removalJudged(reason)))) throw APIError.notFound("A shipment is no longer on this sailing: nothing was removed. Read the list again.");
    await this.boxTouched(sailing.id, actor.companyID, [], false);
    return { removed: ids.length };
  }

  /**
   * Links the shipments to the sailing (its box), all or none: each must be the service's own (its
   * Service Name) and on no sailing yet. Not while the service is closed. A sailing closed for cargo
   * or at a later stage takes them only with a reason - judged again on its stage under its lock,
   * which a removal of the sailing waits for (repository link). On a sailing that has left, the
   * links start with `loadState` - Loaded or Short-shipped, as the one who links says - so a shipment
   * linked late is on "Sailed", or said to be left behind, instead of Booked for ever (Test Council
   * S1-07); without one, a link to a sailing that has left is refused, under its lock too (Review
   * R1-m5): every screen that links to one asks first. Linked Loaded there with a party that matched in
   * sanctions screening is a manager's word, as marking it Loaded is (loadedWithMatchRefusal).
   */
  async linkShipments(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string; role?: string }, reason?: string, loadState?: string, within?: WithinBox, said?: SaidOfMark): Promise<{ linked: number }> {
    const ids = [...new Set(shipmentIds)];
    if (ids.length === 0) throw APIError.invalidArgument("Pick the shipments to link.");
    // The API takes no more (MaxLen); never some of them in silence.
    if (ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`Link at most ${LINK_AT_ONCE_MAX} shipments at once.`);
    if (loadState !== undefined && loadState !== "loaded" && loadState !== "short_shipped") throw APIError.invalidArgument("A shipment linked to a sailing that has left is Loaded or Short-shipped.");
    const sailing = await this.get(sailingId, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const noMark = linkMarkRefusal(sailing.stage, loadState);
    if (noMark) throw APIError.invalidArgument(noMark);
    // Closed for cargo or later: the shipment still goes on it, with the reason kept on its link (C3).
    const noReason = linkReasonRefusal(sailing.stage, reason);
    if (noReason) throw APIError.invalidArgument(noReason);
    const found = await repo.shipmentsToLink(ids.filter(isUuid), actor.companyID);
    if (found.length !== ids.length) throw APIError.notFound("A shipment to link was not found.");
    const onSailing = new Map((await repo.sailingsOf(ids, actor.companyID)).map((l) => [l.shipmentId, { id: l.sailingId, name: [l.vessel, l.voyage].filter(Boolean).join(" ") }]));
    const refusals = found.flatMap((s) => linkRefusal({ ...s, onSailing: onSailing.get(s.id) ?? null }, service.serviceName, sailingId, service.mode, service.direction) ?? []);
    if (refusals.length > 0) throw APIError.failedPrecondition(refusals.join(" "));
    // Read before the lock (it asks the Customer Database), judged under it.
    const isManager = canManageServices(actor.role ?? "");
    const aboard = loadState === "loaded" && !isManager ? await this.screeningToLink(ids, actor.companyID) : null;
    const outcome = await repo.link(sailing.id, ids, actor.companyID, { id: actor.userID, name: await userNameOf(actor.userID) }, (now) => {
      const refused = linkMarkRefusal(now.stage, loadState) ?? linkReasonRefusal(now.stage, reason);
      if (refused) throw APIError.invalidArgument(refused);
      const matched = loadState === "loaded" ? loadedWithMatchRefusal(now.stage, loadState, isManager, aboard, "link") : null;
      if (matched) throw APIError.permissionDenied(matched);
      const note = now.stage === "open" ? "" : (reason ?? "").trim();
      return loadState && stageHasLeft(now.stage) ? { note, loadState } : note;
    }, within, said);
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    // Linked meanwhile by someone else: nothing is linked, and the list read again shows where.
    if (outcome === "taken") throw APIError.alreadyExists("A shipment was linked to a sailing meanwhile: nothing was linked. Try again.");
    await this.boxTouched(sailingId, actor.companyID, ids);
    return { linked: ids.length };
  }

  /**
   * The live sailing each of these shipments is linked to, for Warehouse (Owl Council 2, T14): a warehouse
   * container shows the sailing its houses are booked on. Ids that are no ids are left out: they match nothing.
   */
  async linkedSailingsOf(shipmentIds: readonly string[], companyId: string): Promise<{ shipmentId: string; sailingId: string; serviceId: string; vessel: string; voyage: string }[]> {
    const ids = [...new Set(shipmentIds.filter(isUuid))];
    return ids.length > 0 ? repo.sailingsOf(ids, companyId) : [];
  }

  /** Takes a shipment off the sailing, with the reason once the sailing is no longer Open. Not while the service is closed. */
  async unlinkShipment(sailingId: string, shipmentId: string, actor: { userID: string; companyID: string }, reason?: string): Promise<void> {
    const sailing = await this.get(sailingId, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    if (!isUuid(shipmentId) || !(await repo.unlink(sailingId, shipmentId, actor.companyID, by, this.removalJudged(reason)))) throw APIError.notFound("The shipment is not on this sailing.");
    await this.boxTouched(sailingId, actor.companyID, [], false);
  }

  /**
   * A deleted shipment leaves the box it was in, and the sailing's history says so; the box's "told
   * that it is over" mark follows the lighter box, quietly (boxTouched). Best effort: the shipment is
   * gone either way, and a link left behind is not counted (its shipment is deleted).
   */
  async shipmentDeleted(shipmentId: string, companyId: string, userId?: string): Promise<void> {
    // A name that cannot be read is left out (userNameOf logs it): the link must not stay for it, as nobody drops it later.
    const name = userId ? await userNameOf(userId).catch(() => "") : "";
    const left = await repo.dropDeletedShipment(shipmentId, companyId, { id: userId ?? null, name });
    if (left) await this.boxTouched(left, companyId, [], false);
  }

  async create(serviceId: string, input: SailingInput, actor: { userID: string; companyID: string }, within?: Parameters<typeof repo.create>[1]): Promise<CoLoadingSailingItem> {
    const checked = checkSailingInput(input, today());
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    // A closed service takes nothing new until it is reopened.
    const service = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const row = await repo.create({
      companyId: actor.companyID,
      serviceId: service.id,
      ...checked.values,
      createdById: by.id,
      createdByName: by.name,
    }, within);
    // The service's default box costs, on each of the new sailing's containers (Council Outlay 14, B4):
    // it has costs from day one, which a manager corrects. Set by nobody, so they lock neither Edit
    // sailing nor a removal of a sailing made by mistake (coLoadingBoxCost.repository costedContainers).
    // A cost with no amount says nothing of a default. Best effort - the sailing is made either way.
    const defaults = moneyOfRow(service).defaultBoxCosts;
    if (defaults) {
      try {
        for (let containerNo = 1; containerNo <= row.containerCount; containerNo++) await boxCostRepo.save(row.id, actor.companyID, containerNo, defaults.map((d) => ({ ...d, note: d.note || (d.amount === null ? "" : "Service default") })), null, SERVICE_DEFAULT);
      } catch (err) {
        log.warn(err, "Co-Loading: a new sailing did not get its service's default box costs", { sailingId: row.id });
      }
    }
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * A service's next sailings, for a Sea LCL quote that names it (Council Outlay 14, C7): its first
   * `count` sailings still to come, each as the board shows it (board) - the box's fill and the room
   * left. For everyone; no money. Only of an open sea LCL service, as the quote offers them: a closed one,
   * one whose mode was changed since, or one the company does not have, gives none and says it is not open.
   */
  async nextOfService(serviceId: string, companyId: string, count: number): Promise<{ open: boolean; name: string; sailings: CoLoadingBoard["sailings"] }> {
    const service = (await coLoadingServiceService.list(companyId, "user")).find((s) => s.id === serviceId && s.mode === "sea_lcl");
    if (!service) return { open: false, name: "", sailings: [] };
    const [coming, planningPct] = await Promise.all([repo.comingOfServices([service.id], companyId, today()), coLoadingServiceService.planningVolumePct(companyId)]);
    // One with no departure date whose cut-off has passed is late, as the board marks it: not a next one.
    const next = coming.filter((c) => !sailingLate(c, today())).slice(0, count);
    const [cargo, arrivals, booked] = await Promise.all([repo.boxShipmentsOf(next.map((c) => c.id), companyId), masterJobArrivalsOf(next, () => service, companyId), waitingInBoxes(next, companyId)]);
    return {
      open: true,
      name: service.name,
      sailings: next.map((c) => {
        const box = fillOf(c, service, planningPct, cargo.get(c.id) ?? [], booked.get(c.id));
        return {
          ...toItem(c, service),
          ...arrivals.get(c.id),
          serviceLabel: service.name,
          fill: boxFillOf(box),
          free: { cbm: box.volume?.free ?? null, kg: box.weight?.free ?? null },
          cancelled: box.notCounted,
          dangerous: box.rows.filter(dangerousAboard).length,
        };
      }),
    };
  }
}

export const coLoadingSailingService = new CoLoadingSailingService();
