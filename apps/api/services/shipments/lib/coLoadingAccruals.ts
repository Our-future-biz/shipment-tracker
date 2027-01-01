// The month-end accrual list (Owl Council 2, F10): the list finance needs on the third day of a month.
// The company's Co-Loading sailings of every service whose tax date falls in the month, and what of
// each box is still to accrue. Managers only, as every figure of Earnings. The app books nothing: it
// lists. Pure.
//
// - Which month (Test Council S2-Q1, the owner's answer (b) with (c)): a box's tax date, as the app
//   dates a job (fx lib/jobRates) - an import box by its arrival (the actual one once its shipments
//   carry it, else their estimated one, else the one worked out from the service's transit days), an
//   export box by its departure (the actual one once its shipments carry it, else the sailing's
//   departure date, which "Departed" sets to the day it left). The list says which it went by. A
//   sailing that left with no departure date and no date on its shipments goes by the day it was set
//   to Departed, else its cut-off date (Review 2 money M3); only with neither by the running month.
// - What is invoiced, and what is to accrue, cost by cost: lib/coLoadingBooked, the rule Earnings
//   follows too (S2-01, S2-04). A difference of an invoiced cost from its estimate is only shown -
//   unless its invoices are far below the estimate (Review money M1): what it is short by is to accrue.
// - Each currency as it is booked (S2-Q4), with CZK at the estimate's rates beside.
// - Earlier months (Review money M3, the owner's "yes"): a box still not invoiced in full stays on
//   every later month's list until it is - in a group of its own, judged as things stand today - so a
//   month's accruals can be reversed and booked again whole. The list looks back LOOK_BACK_MONTHS.

import type { BoxCostBooking, BoxCostKind, EarningsAmount, InvoicesInTick, MoneyIn, SailingEarnings } from "../interfaces/interfaces";
import { businessDay } from "../../../lib/businessDate";
import { byCurrency } from "./coLoadingBooked";
import { BOX_COST_KINDS } from "./coLoadingBoxCosts";
import { onSailing } from "./coLoadingEarnings";
import { boxNeverSailed } from "./coLoadingMonths";
import { SAILING_STAGE_LABEL, stageHasLeft } from "./coLoadingSailing";

/**
 * - nothing_booked: nothing of the box is invoiced: accrue the estimate.
 * - part_booked: part of the box is invoiced (or on Accounts Payable's Expected list), or a cost's invoices are far below
 *   its estimate (Review money M1): accrue the rest - nothing here where Expected accrues all of it, the box still waiting
 *   for its invoices. Never counted as invoiced in full.
 * - incomplete: nothing left to accrue of what is estimated, but a box cost is not set: what it costs is not known (Test Council S2-18).
 * - to_check: nothing of the box costs to accrue by the list's rule, but a person must look (Review 2 money): its Master
 *   Job carries extras with no invoice yet, which Accounts Payable's Expected list accrues (minor 3); a cost's invoices could not be set
 *   against its estimate for want of a rate, so it may be short (minor 2); or a cost is invoiced in full only with a line
 *   on a shipment's own Costs, or beside one, which may be entered twice (minor 1). Never counted as invoiced in full.
 * - revenue_open: the costs are all in, and a shipment in the box is not invoiced to its customer in full, or has no price yet
 *   (Council Outlay 19, F3). An earlier month's box stays listed until every shipment with a price is invoiced.
 * - no_costs: no box cost estimated, and nothing on its Master Job or its shipments: somebody must say what the box costs.
 * - not_read: what is invoiced could not be read (Invoicing did not answer, or whose Master Job it is): not judged.
 * - not_sailed: nothing is on it and its stage was never set to Departed: most likely it never sailed; nothing is accrued (S2-07).
 * - not_departed: no departure date and never set to Departed, yet its shipments carry a date in the month and its box
 *   costs are not invoiced in full: a person must say whether it left; nothing is accrued until then.
 * - differs: invoiced in full at another figure than estimated, or a cost a manager ticked "All invoices are in" (Review 2
 *   money M2): nothing to accrue, the difference is shown for the record (S2-04).
 */
export type AccrualGroup = "nothing_booked" | "part_booked" | "incomplete" | "to_check" | "revenue_open" | "no_costs" | "not_read" | "not_sailed" | "not_departed" | "differs";
export const ACCRUAL_GROUP_ORDER: readonly AccrualGroup[] = ["nothing_booked", "part_booked", "incomplete", "to_check", "revenue_open", "no_costs", "not_read", "not_sailed", "not_departed", "differs"];

/**
 * What a box's accrual day is: its actual arrival, its estimated one, the one from the transit days, its actual
 * departure, or the sailing's departure date. A sailing that left with no departure date and no date on its shipments
 * either (Review money minor 8, Review 2 money M3): "stage", the day it was set to Departed by its record of changes;
 * else "cutoff", its cut-off date; else "none", listed in the running month.
 */
export type AccrualBasis = "arrival" | "eta" | "transit" | "atd" | "departure" | "stage" | "cutoff" | "none";

/** The day that puts a box into a month's accruals, and what that day is. */
export interface AccrualDay {
  date: string;
  basis: AccrualBasis;
}

/** A difference of a cost's invoices from its estimate smaller than this, in CZK, is rounding. */
const DIFFERS_CZK = 1;

/** How far before and after a month a departure can lie for its box's tax date to fall in it: an import's voyage, a vessel that left late or early. */
const WINDOW_BEFORE_DAYS = 120;
const WINDOW_AFTER_DAYS = 45;

/**
 * How many months before a month its list looks back for boxes still open (Review money M3): their departures are read
 * and judged with the month's, so the read is bounded. Sailings older than that are counted, never dropped silently.
 */
export const LOOK_BACK_MONTHS = 24;

/** At most this many earlier sailings are read for a month's list, the newest first (Review money M3). */
export const EARLIER_READ_LIMIT = 2000;

/** And at most this many in each of its other reads: the departures around the month, and the sailings with no departure date. A list that reached it says so (CO31-2420). */
export const MONTH_READ_LIMIT = 2000;

/** The groups a box of an earlier month is carried in: still something to accrue, or a person must look (Review money M3). */
const CARRIED_GROUPS: readonly AccrualGroup[] = ["nothing_booked", "part_booked", "incomplete", "to_check"];
/** Whether a box of an earlier month is carried: with its costs all in, only while an amount is still to invoice - a shipment nobody prices would stay for good. */
const carriedOn = (r: AccrualRow): boolean => CARRIED_GROUPS.includes(r.group) || (r.group === "revenue_open" && (r.revenue?.openShipments ?? 0) > 0);

export interface AccrualSailing {
  sailingId: string;
  serviceId: string;
  serviceName: string;
  name: string;
  /** The sailing's own departure date; null when it has none. */
  departureDate: string | null;
  stage: string;
  containers: number;
  /** Its service's: "import" or "export". */
  direction: string;
  /** The day that put it into the month. */
  day: AccrualDay;
  /** Its earnings with what of its box is invoiced (`booked`). */
  earnings: SailingEarnings;
}

/** One currency of a row: the estimate, what is invoiced, what Accounts Payable's Expected list accrues already, and what is to accrue. */
export interface AccrualAmount {
  currency: string;
  estimate: number;
  booked: number;
  onExpected: number;
  toAccrue: number;
}

export interface AccrualRow {
  sailingId: string;
  serviceId: string;
  serviceName: string;
  name: string;
  departureDate: string | null;
  stage: string;
  containers: number;
  /** "import" | "export" */
  direction: string;
  /**
   * The day that put it into the month, and what that day is (Test Council S2-Q1): with "stage" the day it was set to
   * Departed, with "cutoff" its cut-off date (Review 2 money M3), with "none" the day the running month is read to.
   */
  accrualDate: string;
  accrualBasis: AccrualBasis;
  group: AccrualGroup;
  /** The box costs estimated on it, at its departure day's ČNB rates; null while none is set. */
  estimate: EarningsAmount | null;
  /**
   * Costs of it still without an amount (a container's ocean freight, …): the estimate is short by them. 0 where nothing
   * is judged while none at all is set; `costsNotSetKinds`: which they are.
   */
  costsNotSet: number;
  costsNotSetKinds?: BoxCostKind[];
  /** The costs estimated at the service's defaults, nobody has confirmed for this sailing (as Earnings marks them). Left out for none. */
  unconfirmed?: { containerNo: number; kind: BoxCostKind }[];
  /** Currencies with no rate: their amounts are left out of the CZK figures (the currency figures still say them). */
  missingCurrencies: string[];
  /** The ČNB rates could not be read at all just then (not a currency with no rate): every amount not in CZK is unvalued (Review 2 money minor 2). */
  ratesNotRead: boolean;
  /** The estimate's rates may still move (no fixing for the day yet). */
  ratesProvisional: boolean;
  /** What the carrier's and agents' invoices come to of the box's costs, at the estimate's rates; null when not read. */
  booked: EarningsAmount | null;
  /** The estimates of the box's costs typed on its Master Job and on the shipments' own Costs, which Accounts Payable's Expected list accrues: taken off what is to accrue here. null when not read. */
  onExpected: EarningsAmount | null;
  /** What is to accrue, in CZK and EUR at the estimate's rates; null where nothing is judged. */
  toAccrue: EarningsAmount | null;
  /** Each currency of it (Test Council S2-Q4). */
  amounts: AccrualAmount[];
  /**
   * The revenue of the shipments in the box (Council Outlay 19, F3): in all, invoiced and still to invoice, at each
   * shipment's own rates; `openShipments` are not invoiced in full, `notPriced` have no price yet, and `complete` is false where
   * an amount is left out. null where it was not read, and for a box that did not sail or is not known to have.
   */
  revenue: { total: EarningsAmount; invoiced: EarningsAmount; toInvoice: EarningsAmount; shipments: number; openShipments: number; notPriced: number; complete: boolean } | null;
  /** The invoiced costs' difference from their estimate, at the estimate's rates: price, never accrued; null when there is none to say. */
  variance: EarningsAmount | null;
  /**
   * How each box cost stands: invoiced, partly, not yet, not set - whether only the Master Job has an estimate of it, which
   * Accounts Payable's Expected list accrues (`accruedAtMasterJob`), and whether its invoices are far below its estimate (`short`, by `shortBy`; Review money
   * M1): a Master Job's lines name no container and a cost may have several suppliers, so one container's invoice, or one
   * supplier's, may be all that is in. Such a cost is partly invoiced: what it is short by is to accrue. `ownInvoiced`: a
   * house's invoiced own lines that count toward its invoices (Review 2 money minor 1); `unvalued`: its invoices could not
   * be set against its estimate for want of a rate (Review 2 money minor 2). `booked`: what its invoices come to, in each
   * currency - what a manager's "All invoices are in" is ticked with, and `invoicesIn` that tick (Review 2 money M2).
   * `alsoOwn`: the shipments' own lines of it beside its invoices on the Master Job, maybe entered twice; left out for none.
   */
  costs: {
    kind: BoxCostKind;
    state: BoxCostBooking["state"];
    accruedAtMasterJob: boolean;
    short: boolean;
    shortBy: MoneyIn[];
    ownInvoiced: MoneyIn[];
    unvalued: boolean;
    booked: MoneyIn[];
    alsoOwn?: MoneyIn[];
    invoicesIn?: InvoicesInTick;
  }[];
  /** The shipments' own Costs carry lines of a cost the Master Job is invoiced for: maybe entered twice. */
  alsoOwn: MoneyIn[];
  /**
   * The Master Job's extras (demurrage, storage, …) with no invoice yet: no part of the box costs, outside every figure
   * above (Review money minor 3). Accounts Payable's Expected list accrues them, as every Master Job line with no invoice
   * (since 24 Dec 2026). A box invoiced in full that has some is listed to be checked (Review 2 money minor 3).
   */
  extrasNotInvoiced: MoneyIn[];
  /**
   * The sailing has no Master Job of its own, and the one its shipments are on is not read for it, and why (Review money
   * minor 1); "not_read": whose Master Job it is could not be read just then (that read failing, per sailing); null otherwise.
   */
  masterJobLeftOut: "other_sailing" | "not_all" | "not_read" | null;
  /** Its stage was never moved on to Departed. */
  stageBehind: boolean;
  /**
   * Set on a box of an earlier month still open (Review money M3): the month of its tax date (YYYY-MM). Its `group` is
   * how it stands today, judged as its own month's row is. Left out on the month's own boxes.
   */
  fromMonth?: string;
}

/** The boxes of earlier months a month's list looks at (Review money M3), and how far back it looked. */
export interface EarlierSailings {
  /** The first day looked back to (YYYY-MM-DD). */
  from: string;
  sailings: readonly AccrualSailing[];
  /** Sailings with a departure before `from`: not looked at. */
  olderNotLookedAt: number;
}

export interface MonthAccruals {
  /** YYYY-MM, and the days read: the first of the month to its last, or to today while it runs. */
  month: string;
  from: string;
  to: string;
  /** The month is not over: boxes whose day is still to come in it are not on the list. */
  monthOpen: boolean;
  /** Every sailing whose box's day is in it. */
  sailings: number;
  /** Of them, those whose box is invoiced in full (at its estimate or not): nothing to accrue, and nothing to check (Review 2 money minor 3). */
  bookedInFull: number;
  rows: AccrualRow[];
  /** What the rows' accruals come to, in CZK at their estimates' rates. */
  toAccrueCzk: number;
  /** And in each currency (Test Council S2-Q4). */
  toAccrueByCurrency: MoneyIn[];
  /** The revenue still to invoice of the month's own boxes, in CZK (Council Outlay 19, F3). */
  toInvoiceCzk: number;
  /**
   * The boxes of earlier months still open (Review money M3, the owner's "yes"), as things stand today: they are the rows
   * with `fromMonth`, after the month's own. `from`: the first day the list looked back to; `boxes`: how many are listed,
   * and what they accrue; `notJudged`: earlier boxes whose invoices could not be read just now, so not judged;
   * `olderNotLookedAt`: sailings with a departure before `from`, not looked at. The month's own figures above leave them out.
   */
  earlier: { from: string; boxes: number; toAccrueCzk: number; toAccrueByCurrency: MoneyIn[]; toInvoiceCzk: number; notJudged: number; olderNotLookedAt: number };
  /** The month's own boxes and those of earlier months together (Review money M3). */
  totalToAccrueCzk: number;
  totalToAccrueByCurrency: MoneyIn[];
  totalToInvoiceCzk: number;
  /** More sailings than one read takes (MONTH_READ_LIMIT): boxes may be missing. Left out when all were read. */
  notAllRead?: boolean;
}

const round2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** The days of a month (YYYY-MM) read for its accruals, or what is wrong with it. One that has not begun is refused; the running one is read to today. */
export function accrualDays(month: string, today: string): { from: string; to: string; monthOpen: boolean } | { error: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: "Give the month as YYYY-MM, e.g. 2026-10." };
  const from = `${month}-01`;
  if (from > today) return { error: "That month has not begun yet." };
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return last > today ? { from, to: today, monthOpen: true } : { from, to: last, monthOpen: false };
}

const addDays = (day: string, n: number): string => {
  const [y, m, d] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** The first day a month's list looks back to for boxes still open (Review money M3): the first of the month LOOK_BACK_MONTHS before it. */
export function lookBackFrom(month: string): string {
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return new Date(Date.UTC(y, m - 1 - LOOK_BACK_MONTHS, 1)).toISOString().slice(0, 10);
}

/** The day after `day` (YYYY-MM-DD). */
export const dayAfter = (day: string): string => addDays(day, 1);

/** The departures read to find a month's boxes: their tax date is then worked out one by one (accrualDayOf). */
export function accrualWindow(days: { from: string; to: string }): { from: string; to: string } {
  return { from: addDays(days.from, -WINDOW_BEFORE_DAYS), to: addDays(days.to, WINDOW_AFTER_DAYS) };
}

/** The most frequent of these days - one mistyped on one shipment does not move the box - the earliest of those as frequent; null for none. */
function commonest(days: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const d of days) if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) counts.set(d, (counts.get(d) ?? 0) + 1);
  return [...counts.entries()].sort(([a, n], [b, m]) => m - n || a.localeCompare(b))[0]?.[0] ?? null;
}

/**
 * The day that puts a box into a month's accruals (Test Council S2-Q1): its tax date. `shipments` are
 * its counted shipments with their dates (the Master Job copies its own to them), `etaFromTransit` its
 * arrival worked out from the service's transit days. An actual date after `today` is no actual date
 * yet. Null when there is no date at all.
 */
export function accrualDayOf(
  direction: string,
  sailing: { departureDate: string | null },
  shipments: readonly { actualArrival: string | null; estimatedArrival: string | null; actualDeparture: string | null }[],
  etaFromTransit: string | null,
  today: string,
): AccrualDay | null {
  const actual = (d: string | null) => (d && d <= today ? d : null);
  const departure = sailing.departureDate ? ({ date: sailing.departureDate, basis: "departure" } as const) : null;
  const atd = commonest(shipments.map((s) => actual(s.actualDeparture)));
  if ((direction || "").trim().toLowerCase() === "export") return atd ? { date: atd, basis: "atd" } : departure;
  const ata = commonest(shipments.map((s) => actual(s.actualArrival)));
  if (ata) return { date: ata, basis: "arrival" };
  const eta = commonest(shipments.map((s) => s.estimatedArrival));
  if (eta) return { date: eta, basis: "eta" };
  if (etaFromTransit) return { date: etaFromTransit, basis: "transit" };
  // No arrival known at all: by its departure, said so on the list, rather than on no month's list - a sailing set to
  // Departed with no departure date by the day its shipments left, which "Departed" wrote on them (Review money minor 8).
  return departure ?? (atd ? { date: atd, basis: "atd" } : null);
}

/** The words a stage change writes for the stages that have left (lib/coLoadingSailing stageChange). */
const LEFT_LABELS: readonly string[] = (["departed", "arrived", "devanned"] as const).map((stage) => SAILING_STAGE_LABEL[stage]);

/**
 * The day a sailing was set to leave, by its record of changes (Review 2 money M3): the newest "stage"
 * change from a stage that had not left (Open, Closed for cargo) to one that has (Departed, Arrived,
 * Devanned) - its new note may carry " · " and a reason - as a day in Prague; null for none. A sailing
 * set back and set to leave again goes by the last time it left.
 */
export function daySetToLeave(changes: readonly { kind: string; oldNote: string; newNote: string; changedAt: Date }[]): string | null {
  const left = (note: string) => LEFT_LABELS.includes((note.split(" · ")[0] ?? "").trim());
  const last = changes.filter((c) => c.kind === "stage" && !left(c.oldNote) && left(c.newNote)).sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime())[0];
  return last ? businessDay(last.changedAt) : null;
}

const isDay = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * The day that puts a sailing's box on `month`'s list (`days`, accrualDays), or null when it is not
 * on it: its tax date (accrualDayOf). A sailing that left with no departure date - set to Departed
 * before "Departed" asked for the day (Test Council S2-08, Review money minor 8) - and with no date on
 * its shipments either goes by the day it was set to Departed (`setToLeave`, daySetToLeave), else by
 * its cut-off date: so it lands in one month like any other box, the month being closed among them
 * (Review 2 money M3). Only with neither is it listed in the running month, said so ("none"). Never on
 * no month's list; a day still to come dates nothing yet.
 */
export function accrualDayIn(
  month: string,
  days: { from: string; to: string },
  direction: string,
  sailing: { departureDate: string | null; stage: string; cutoffDate?: string | null },
  shipments: readonly { actualArrival: string | null; estimatedArrival: string | null; actualDeparture: string | null }[],
  etaFromTransit: string | null,
  today: string,
  setToLeave: string | null = null,
): AccrualDay | null {
  const undated = (): AccrualDay | null => {
    if (isDay(setToLeave) && setToLeave <= today) return { date: setToLeave, basis: "stage" };
    if (isDay(sailing.cutoffDate) && sailing.cutoffDate <= today) return { date: sailing.cutoffDate, basis: "cutoff" };
    return month === today.slice(0, 7) ? { date: today, basis: "none" } : null;
  };
  const on = accrualDayOf(direction, sailing, shipments, etaFromTransit, today) ?? (sailing.departureDate === null && stageHasLeft(sailing.stage) ? undated() : null);
  return on && on.date >= days.from && on.date <= days.to ? on : null;
}

/**
 * The day in the month that puts a sailing with no departure date, never set to Departed, on its list to be looked at
 * (CO31-2322), or null: its box's tax date by its shipments' dates (accrualDayOf); an export whose shipments carry no
 * departure either by their arrival, which says it left all the same. Nothing is accrued for it.
 */
export function notDepartedDayIn(
  days: { from: string; to: string },
  direction: string,
  shipments: readonly { actualArrival: string | null; estimatedArrival: string | null; actualDeparture: string | null }[],
  today: string,
): AccrualDay | null {
  const on = accrualDayOf(direction, { departureDate: null }, shipments, null, today) ?? accrualDayOf("import", { departureDate: null }, shipments, null, today);
  return on && on.date >= days.from && on.date <= days.to ? on : null;
}

/** Each currency's figures of a row, the currencies in order. */
function amountsOf(costs: readonly BoxCostBooking[]): AccrualAmount[] {
  const out = new Map<string, AccrualAmount>();
  const add = (field: Exclude<keyof AccrualAmount, "currency">, list: readonly MoneyIn[]) => {
    for (const m of list) {
      const a = out.get(m.currency) ?? { currency: m.currency, estimate: 0, booked: 0, onExpected: 0, toAccrue: 0 };
      a[field] = round2(a[field] + m.amount);
      out.set(m.currency, a);
    }
  };
  for (const c of costs) {
    add("estimate", c.estimate);
    add("booked", c.booked);
    add("onExpected", c.onExpected);
    add("toAccrue", c.toAccrue);
  }
  return [...out.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * One sailing's place on the list, or null when its box is invoiced in full at its estimate with nothing for a person
 * to check: no Master Job extras waiting for an invoice, no cost unvalued, none invoiced only with a house's own line,
 * and none a manager ticked "All invoices are in".
 */
export function accrualRow(s: AccrualSailing): AccrualRow | null {
  const e = s.earnings;
  const b = e.booked ?? null;
  const read = e.moneyKnown && !!b && b.read;
  const costs = read ? b.costs : [];
  const toAccrue = costs.some((c) => c.toAccrue.some((m) => m.amount > 0));
  // Review money M1: a cost invoiced far below its estimate is not invoiced in full, though Accounts Payable's Expected
  // list may accrue all that is left of it: the box needs a look until the last invoice is in.
  const short = costs.some((c) => c.shortBy.length > 0);
  // A cost with no invoice whose estimate Accounts Payable's Expected list accrues in full: nothing is to accrue here, but
  // no invoice is in - the box waits on the list for it, and is never counted as invoiced in full.
  // Expected lists no estimate of 0.
  const expected = (c: BoxCostBooking) => c.onExpected.some((m) => m.amount > 0);
  const waiting = costs.some((c) => c.state !== "invoiced" && expected(c));
  const notSet = costs.some((c) => c.notSet.length > 0 || c.state === "not_set");
  // Review 2 money: nothing of the box costs is to accrue by the rule, yet a person must look - the Master Job's extras
  // still wait for their invoices (minor 3); a cost that could not be valued may be short (minor 2); a
  // cost invoiced in full only with a house's own line, or beside one, may be entered twice (minor 1) - until a manager, having looked,
  // ticks "All invoices are in" with those invoices: the tick, while it holds, settles that look. Such a box is never
  // dropped otherwise.
  const holds = (c: BoxCostBooking) => !!c.invoicesIn && !c.invoicesIn.lapsed;
  const twice = (c: BoxCostBooking) => c.ownInvoiced.length > 0 || c.alsoOwn.some((m) => m.amount !== 0);
  const toCheck = (read && b.extras.estimated.length > 0) || costs.some((c) => c.unvalued || (twice(c) && !holds(c)));
  // Review 2 money M2: a cost a manager ticked "All invoices are in" counts as invoiced in full (lib/coLoadingBooked). With
  // nothing else of the box open it is listed for the record, its difference shown, so the tick is seen and can be undone.
  const ticked = costs.some(holds);
  const variance = read ? b.totals.variance : null;
  const notPriced = e.moneyKnown ? e.notes.noSelling : 0;
  const revenueOpen = e.moneyKnown && ((e.revenue?.openShipments ?? 0) > 0 || notPriced > 0);
  let group: AccrualGroup;
  // Nothing on it and never set to Departed (Test Council S2-07): a box that most likely never sailed - its vessel
  // cancelled, every shipment rolled - and kept its box costs. Listed apart, nothing accrued.
  if (boxNeverSailed(s.stage, onSailing(e))) group = "not_sailed";
  else if (!read) group = "not_read";
  else if (!e.boxCosts.set && costs.every((c) => c.source === "none")) group = "no_costs";
  else if (toAccrue || short || waiting) group = costs.some((c) => c.state === "invoiced" || c.state === "part" || expected(c)) ? "part_booked" : "nothing_booked";
  // A cost not set is accrued nowhere: the box stays on the list, whatever is invoiced (Test Council S2-18).
  else if (notSet) group = "incomplete";
  else if (toCheck) group = "to_check";
  else if (revenueOpen) group = "revenue_open";
  else if ((variance && Math.abs(variance.czk) >= DIFFERS_CZK) || ticked) group = "differs";
  else return null;
  // Not said to have left - no departure date, never set to Departed: what is open of it is told, not accrued (CO31-2322).
  if (s.departureDate === null && !stageHasLeft(s.stage) && (group === "nothing_booked" || group === "part_booked" || group === "revenue_open")) group = "not_departed";
  // A box that did not sail, or not known to have, or that nobody costed, has nothing worked out to accrue: not 0, nothing.
  const judged = read && group !== "not_sailed" && group !== "not_departed" && group !== "no_costs";
  // With no box cost set at all the box's own count of them is empty (boxCostsOf): then every cost is not set (CO31-2363).
  const missing = e.boxCosts.set ? e.boxCosts.notSet.map((n) => n.kind) : judged ? costs.flatMap((c) => c.notSet.map(() => c.kind)) : [];
  return {
    sailingId: s.sailingId,
    serviceId: s.serviceId,
    serviceName: s.serviceName,
    name: s.name,
    departureDate: s.departureDate,
    stage: s.stage,
    containers: s.containers,
    direction: s.direction,
    accrualDate: s.day.date,
    accrualBasis: s.day.basis,
    group,
    estimate: e.boxCosts.set ? e.boxCosts.total : null,
    costsNotSet: missing.length,
    ...(missing.length > 0 ? { costsNotSetKinds: BOX_COST_KINDS.filter((k) => missing.includes(k)) } : {}),
    ...(e.unconfirmedLines?.length ? { unconfirmed: e.unconfirmedLines } : {}),
    missingCurrencies: [...new Set([...e.boxCosts.missingCurrencies, ...(read ? b.missingCurrencies : [])])].sort(),
    ratesNotRead: e.boxCosts.ratesNotRead,
    ratesProvisional: e.boxCosts.set && e.boxCosts.rateProvisional,
    booked: read ? b.totals.booked : null,
    onExpected: read ? b.totals.onExpected : null,
    toAccrue: judged ? b!.totals.toAccrue : null,
    revenue:
      e.moneyKnown && e.revenue && group !== "not_sailed" && group !== "not_departed"
        ? { ...e.revenue, shipments: e.totals.shipments, notPriced, complete: e.notes.missingCurrencies.length === 0 && e.rows.every((r) => !r.counted || r.leftBehind || r.moneyKnown) }
        : null,
    amounts: judged ? amountsOf(costs) : amountsOf(costs).map((a) => ({ ...a, toAccrue: 0 })),
    variance: variance && Math.abs(variance.czk) >= DIFFERS_CZK ? variance : null,
    costs: costs.map((c) => ({
      kind: c.kind,
      state: c.state,
      accruedAtMasterJob: c.accruedAtMasterJob,
      short: c.shortBy.length > 0,
      shortBy: c.shortBy,
      ownInvoiced: c.ownInvoiced,
      unvalued: c.unvalued,
      booked: c.booked,
      ...(c.alsoOwn.length > 0 ? { alsoOwn: c.alsoOwn } : {}),
      ...(c.invoicesIn ? { invoicesIn: c.invoicesIn } : {}),
    })),
    alsoOwn: read ? byCurrency(costs.flatMap((c) => c.alsoOwn)) : [],
    extrasNotInvoiced: read ? b.extras.estimated : [],
    masterJobLeftOut: b?.masterJobLeftOut ?? null,
    stageBehind: !stageHasLeft(s.stage),
  };
}

const czkOf = (rows: readonly AccrualRow[]) => round2(rows.reduce((sum, r) => sum + (r.toAccrue?.czk ?? 0), 0));
const toInvoiceOf = (rows: readonly AccrualRow[]) => round2(rows.reduce((sum, r) => sum + (r.revenue?.toInvoice.czk ?? 0), 0));
const byCurrencyOf = (rows: readonly AccrualRow[]) => byCurrency(rows.flatMap((r) => r.amounts.map((a) => ({ currency: a.currency, amount: a.toAccrue })))).filter((m) => m.amount !== 0);

/**
 * The month's list: by group as ACCRUAL_GROUP_ORDER reads, then by the day that put each box in it, and name. Then the
 * boxes of earlier months still open (Review money M3, the owner's "yes"), the oldest first: each judged as its own
 * month's row is, today, and carried while there is still something to accrue or a person must look. One invoiced in
 * full - or with every open cost ticked "All invoices are in" - leaves the later lists; so does one that most likely
 * never sailed, or that nobody costed. One whose invoices could not be read is counted, not listed.
 */
export function monthAccruals(
  month: string,
  days: { from: string; to: string; monthOpen: boolean },
  sailings: readonly AccrualSailing[],
  earlier: EarlierSailings = { from: days.from, sailings: [], olderNotLookedAt: 0 },
): MonthAccruals {
  const rows = sailings.flatMap((s) => accrualRow(s) ?? []);
  rows.sort((a, b) => ACCRUAL_GROUP_ORDER.indexOf(a.group) - ACCRUAL_GROUP_ORDER.indexOf(b.group) || a.accrualDate.localeCompare(b.accrualDate) || a.name.localeCompare(b.name));
  const judgedEarlier = earlier.sailings.flatMap((s) => accrualRow(s) ?? []);
  const carried = judgedEarlier
    .filter(carriedOn)
    .map((r) => ({ ...r, fromMonth: r.accrualDate.slice(0, 7) }))
    .sort((a, b) => a.accrualDate.localeCompare(b.accrualDate) || ACCRUAL_GROUP_ORDER.indexOf(a.group) - ACCRUAL_GROUP_ORDER.indexOf(b.group) || a.name.localeCompare(b.name));
  const all = [...rows, ...carried];
  return {
    month,
    ...days,
    sailings: sailings.length,
    bookedInFull: sailings.length - rows.filter((r) => r.group !== "differs").length,
    rows: all,
    toAccrueCzk: czkOf(rows),
    toAccrueByCurrency: byCurrencyOf(rows),
    toInvoiceCzk: toInvoiceOf(rows),
    earlier: {
      from: earlier.from,
      boxes: carried.length,
      toAccrueCzk: czkOf(carried),
      toAccrueByCurrency: byCurrencyOf(carried),
      toInvoiceCzk: toInvoiceOf(carried),
      notJudged: judgedEarlier.filter((r) => r.group === "not_read").length,
      olderNotLookedAt: earlier.olderNotLookedAt,
    },
    totalToAccrueCzk: czkOf(all),
    totalToAccrueByCurrency: byCurrencyOf(all),
    totalToInvoiceCzk: toInvoiceOf(all),
  };
}
