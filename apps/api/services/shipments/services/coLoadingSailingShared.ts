// What the parts of the Co-Loading sailings' service share (coLoadingSailing.service): a sailing as it is answered, how full its
// box is, its marks, and the reads of its money.

import log from "encore.dev/log";
import { fx, invoicing } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { capacityOf, containerCapacity } from "../../../lib/containerCapacity";
import type { BoxUtilization, BoxWaitingBooking, CoLoadingSailingItem } from "../interfaces/interfaces";
import { type BoxCostStored, type BoxRates } from "../lib/coLoadingBoxCosts";
import { coLoadingBoxCostRepository as boxCostRepo } from "../repositories/coLoadingBoxCost.repository";
import { type ShipmentMoney } from "../lib/coLoadingEarnings";
// What of a box is invoiced, and which month it is accrued in (Test Council S2-01, S2-03, S2-05, S2-Q1): the money methods' own imports.
import { type InvoicesInTick, type MasterJobLeftOut } from "../lib/coLoadingBooked";
// A manager's "All invoices are in" of a box cost (Review 2 money M2): the money methods' own imports too.
import { isBoxCostKind } from "../lib/coLoadingInvoicesIn";
import type { CoLoadingInvoicesInRecord } from "../schemas/coLoadingInvoicesIn.schema";
import type { BoxBooked, BoxBookingLine, BoxCostKind } from "../interfaces/interfaces";
import { boxFillOf, boxUtilization, containerFills, containersOver, dangerousUnnamedIn } from "../lib/boxUtilization";
import { restsOpenIn } from "../lib/coLoadingRest";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { containerPartsOf } from "./containerParts";
import { exportMrnOf, mrnMissingIn } from "../lib/coLoadingCustoms";
import { aboard } from "../lib/coLoadingLoadState";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { isSailingStage, oddInBox } from "../lib/coLoadingSailing";
import { coLoadingSailingRepository as repo, type LinkedCargo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { arrivalOf, DEFAULT_PLANNING_VOLUME_PCT, hubDayOf } from "../lib/coLoadingSettings";
import { coLoadingTodoRepository } from "../repositories/coLoadingTodo.repository";

/** The service's transit days, as a sailing's arrival is worked out from them (Owl Council 2, S7). */
export type Transit = { transitDays: number | null; hubDays: number | null } | null | undefined;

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
  cutoffTime: r.cutoffTime,
  docsCutoffDate: r.docsCutoffDate,
  docsCutoffTime: r.docsCutoffTime,
  departureDate: r.departureDate,
  stage: isSailingStage(r.stage) ? r.stage : "open",
  createdByName: r.createdByName,
  createdAt: r.createdAt.toISOString(),
  // An ETA at the port and "available at hub", from the departure and the service's transit days.
  ...arrivalOf(r.departureDate, transit),
  ...(r.cancelledAt ? { cancellation: { at: r.cancelledAt.toISOString(), byName: r.cancelledByName, reason: r.cancelReason } } : {}),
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

/**
 * The ETA a message for the sailing gives a shipment newly on it, by sailing (web customerMessages messageArrival): its Master
 * Job's - a day before the departure is none - else the one worked out from the service's transit days.
 */
export async function sailingEtasOf(rows: readonly CoLoadingSailingRecord[], transitOf: (r: CoLoadingSailingRecord) => Transit, companyId: string): Promise<Map<string, string | null>> {
  const arrivals = await masterJobArrivalsOf(rows, transitOf, companyId);
  return new Map(
    rows.map((r) => {
      const held = arrivals.get(r.id)?.masterJobArrival;
      const carrier = held?.actualArrival ?? held?.estimatedArrival;
      return [r.id, carrier && (!r.departureDate || carrier >= r.departureDate) ? carrier : arrivalOf(r.departureDate, transitOf(r)).etaPort];
    }),
  );
}

/** How many things are to be put right by hand on each of these sailings (Council Outlay 19, T2); null when it could not be counted: no mark is shown then, never a 0. */
export async function toPutRightOf(rows: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, number> | null> {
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
export const NAMES_AT_ONCE = 2000;

/** How many Master Jobs' cost lines Invoicing answers in one call. */
const MASTER_JOBS_AT_ONCE = 500;

/** How many days' rates the list of sailings reads at once: the rates service's connections are shared by every page. */
const RATE_DAYS_AT_ONCE = 4;

/** Today in Prague, YYYY-MM-DD: the day a departure date is judged against. */
export const today = () => businessDay(new Date());

;

/** Who wrote a service's default box costs on a new sailing, or on a container added to one (Council Outlay 14, B4): nobody - the service gave them. */
export const SERVICE_DEFAULT = { id: null, name: "Service default" };

/** A list in words: "cut-off", "vessel and cut-off", "vessel, voyage and cut-off". */
export const listWords = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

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
  /** With markLoaded: why the ones with no export MRN are loaded all the same (Council Outlay 19, C5). */
  noMrnReason?: string;
  /**
   * The Actual Departure is cleared with this change (Test Council S1-08): only a set-back of a sailing that has left.
   * Such a set-back must say true or false: left out, it is refused, as the caller did not know the sailing had left.
   */
  clearAtd?: boolean;
}

/** Those of a sailing's counted shipments that sail in its box: the box's invoices are read of them alone, never of a Short-shipped one (owner's decision, 31 Dec 2026). */
export const inBoxOf = <T extends { loadState?: string | null }>(counted: readonly T[]): T[] => counted.filter((s) => aboard({ counted: true, loadState: s.loadState ?? undefined }));

/** The shipments that tell the box's Master Job and its dates: those in it, else - with every one of them left behind - all the counted: the box sailed and is invoiced all the same. */
export const tellingOfBox = <T extends { loadState?: string | null }>(counted: readonly T[]): readonly T[] => {
  const inBox = inBoxOf(counted);
  return inBox.length > 0 ? inBox : counted;
};

/** The shipments a master job shares costs into. */
export const mastersOf = (linked: readonly LinkedCargo[]) => new Set(linked.filter((s) => s.masterJobId).map((s) => s.id));

/**
 * The money of these shipments by id, from Invoicing, 500 at a time; null when it could not be
 * read - then nothing is known, and nothing is shown as 0. `boxDirection` gives each shipment its
 * sailing's service's direction: it sorts the shipment's own lines of the box's kinds into the box's
 * costs, as the Master Job's are (Review money minor 15) - its own trade direction still chooses its
 * rates.
 */
export async function moneyOf(linked: readonly LinkedCargo[], boxDirection: (s: LinkedCargo) => string | undefined): Promise<Map<string, ShipmentMoney> | null> {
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
export async function masterJobsOfSailingsFor(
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
export async function masterJobLinesOf(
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
export async function ratesOn(departureDate: string | null): Promise<BoxRates | null> {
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
export async function ratesOfDays(days: readonly string[]): Promise<Map<string, BoxRates | null>> {
  const out = new Map<string, BoxRates | null>();
  const left = [...days];
  const reader = async () => {
    for (let day = left.shift(); day !== undefined; day = left.shift()) out.set(day, await ratesOn(day || null));
  };
  await Promise.all(Array.from({ length: Math.min(RATE_DAYS_AT_ONCE, left.length) }, reader));
  return out;
}

/** The live "All invoices are in" ticks of a sailing as the box's booking reads them (Review 2 money M2). */
export const ticksOf = (records: readonly CoLoadingInvoicesInRecord[], sailingId: string): InvoicesInTick[] =>
  records
    .filter((r) => r.sailingId === sailingId && isBoxCostKind(r.costKind))
    .map((r) => ({ kind: r.costKind as BoxCostKind, invoiced: r.invoiced, byName: r.confirmedByName, at: r.confirmedAt.toISOString(), lapsed: r.lapsedAt !== null }));

/**
 * Remembers the ticks these bookings found lapsed, so invoices that come back to the same amounts do not bring one back
 * (owner's decision, 29 Dec 2026). Only of a box that was read. Best effort: not written, the next reading finds it again.
 */
export async function rememberLapsed(records: readonly CoLoadingInvoicesInRecord[], read: readonly { sailingId: string; booked: BoxBooked }[], companyId: string): Promise<void> {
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
export const storedCost = (r: { containerNo: number; kind: string; amount: string | null; currency: string; note: string }): BoxCostStored => ({
  containerNo: r.containerNo,
  kind: r.kind,
  amount: r.amount === null ? null : Number(r.amount),
  currency: r.currency,
  note: r.note,
});

/** The share and the inland weight a sailing's box is measured by: those it left with, else today's. */
const planningOf = (sailing: Pick<CoLoadingSailingRecord, "leftPlanningPct" | "leftInlandWeightKg">, service: { inlandWeightKg: number | null }, sharePct: number) => {
  const left = sailing.leftPlanningPct ?? null;
  return { planningPct: left ?? sharePct, inlandWeightKg: left === null ? service.inlandWeightKg : sailing.leftInlandWeightKg };
};

/**
 * Each container's own meters, of the sailings with a Master Job that names who is in which (Council Outlay 19, W5;
 * lib/boxUtilization containerFills), by sailing. Best effort: what cannot be read is left out, and the meters of all together stand.
 */
export async function perContainerOf(
  boxes: readonly { sailing: CoLoadingSailingRecord; service: { inlandWeightKg: number | null }; rows: BoxUtilization["rows"] }[],
  sharePct: number,
  companyId: string,
): Promise<Map<string, NonNullable<BoxUtilization["perContainer"]>>> {
  const asked = boxes.filter((b) => b.sailing.masterJobId && b.sailing.containerCount > 1);
  if (asked.length === 0) return new Map();
  try {
    const stored = await masterJobContainerRepository.listByMasterJobIds([...new Set(asked.map((b) => b.sailing.masterJobId!))], companyId);
    const parts = await containerPartsOf(stored, companyId);
    const lines = stored.map((c, i) => ({ ...c, parts: parts[i] ?? [] }));
    return new Map(
      asked.flatMap(({ sailing, service, rows }) => {
        const own = containerFills(lines.filter((l) => l.masterJobId === sailing.masterJobId), rows, sailing.containerType, planningOf(sailing, service, sharePct));
        return own ? [[sailing.id, own] as const] : [];
      }),
    );
  } catch (err) {
    log.warn(err, "Co-Loading: the containers' own meters could not be read; those of all together are shown", { sailings: asked.length });
    return new Map();
  }
}

/** A box's fill in short, with how many of its containers are over a limit of their own. */
export const shortFill = (box: BoxUtilization, perContainer: BoxUtilization["perContainer"] | undefined) => {
  const over = containersOver(perContainer?.containers ?? []);
  return { ...boxFillOf(box), ...(over > 0 ? { containersOver: over } : {}) };
};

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
  const { planningPct, inlandWeightKg } = planningOf(sailing, service, sharePct);
  const one = containerCapacity(sailing.containerType, planningPct / 100);
  return boxUtilization(
    sailing.containerType,
    one && capacityOf(sailing.containerCount, one),
    shipments.map((s) => ({ ...s, cancelled: s.status === CANCELLED_STATUS, odd: oddInBox(service.mode, s, service.direction), exportMrn: exportMrnOf(s, service.direction) })),
    { planningPct, inlandWeightKg, containers: sailing.containerCount, ...(left === null ? {} : { asItLeft: true }) },
    waiting,
  );
};

/** The rows of a box alone, for what is judged on its shipments and not on its limits. */
export const rowsOf = (service: Parameters<typeof fillOf>[1], shipments: LinkedCargo[]) =>
  fillOf({ containerType: "", containerCount: 1, leftPlanningPct: null, leftInlandWeightKg: null }, service, DEFAULT_PLANNING_VOLUME_PCT, shipments).rows;

/**
 * The marks the board gives a sailing from its box and its customers still to tell (Owl Council 2,
 * S2, L6): how many customers are not told yet - left out when that could not be counted - and its
 * counted shipments marked Short-shipped that are still on it - and what is to be put right by hand on it (Council Outlay 19, T2). The sailing's own page carries the
 * same (page), worked out here for both, so its header never says other than the board.
 */
export const boardMarks = (sailingId: string, box: Pick<BoxUtilization, "rows"> | null, telling: ReadonlyMap<string, { notTold: number; toConfirm: number }> | null, toPutRight: ReadonlyMap<string, number> | null) => ({
  ...(toPutRight ? { toPutRight: toPutRight.get(sailingId) ?? 0 } : {}),
  ...(telling ? { notTold: telling.get(sailingId)?.notTold ?? 0, toConfirm: telling.get(sailingId)?.toConfirm ?? 0 } : {}),
  ...(box ? { shortShipped: box.rows.filter((r) => r.counted && r.loadState === "short_shipped").length, dangerousUnnamed: dangerousUnnamedIn(box.rows) } : {}),
  ...(box && mrnMissingIn(box.rows) ? { exportMrn: mrnMissingIn(box.rows)! } : {}),
  ...(box && restsOpenIn(box.rows) > 0 ? { restOpen: restsOpenIn(box.rows) } : {}),
});

/** What the morning view adds to them (Council Outlay 19, K6, K11), on the board and on the sailing's own page; each left out where it is not known. */
export const todayMarks = (sailingId: string, inHub: ReadonlyMap<string, { missing: number; of: number }> | null, checklists: ReadonlyMap<string, { done: number; of: number; overdue?: string[] }> | null) => {
  const [hub, checklist] = [inHub?.get(sailingId), checklists?.get(sailingId)];
  return { ...(hub ? { inHub: hub } : {}), ...(checklist ? { checklist } : {}) };
};
