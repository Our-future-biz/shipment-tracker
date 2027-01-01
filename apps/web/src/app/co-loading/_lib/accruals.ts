// The month-end accrual list on the web (Owl Council 2, F10): its groups in words, the default month,
// the months to pick from and the CSV finance takes away. The server lists; this only words it. Pure.
// Every currency is said as it is booked (Test Council S2-Q4), with CZK at the estimate's rates beside;
// each box is in the month of its tax date, and the list says which day it went by (S2-Q1).

import type { interfaces } from "@/lib/api/client";
import { businessDayOf, formatDate } from "@/lib/date";
import { csvNumber } from "@/lib/csv";
import { fmtMoney } from "@/lib/money";

export type AccrualRow = interfaces.MonthAccruals["rows"][number];
export type AccrualGroup = AccrualRow["group"];
export type AccrualAmount = AccrualRow["amounts"][number];

/** The groups in the order the list shows them: what is to accrue first, what is only for the record last. */
export const ACCRUAL_GROUPS: readonly AccrualGroup[] = ["nothing_booked", "part_booked", "incomplete", "to_check", "revenue_open", "no_costs", "not_read", "not_sailed", "not_departed", "differs"];

export const ACCRUAL_GROUP_LABEL: Record<AccrualGroup, string> = {
  nothing_booked: "Estimated, nothing invoiced",
  // Accounts Payable's Expected accrues the estimates typed on the Master Job and the shipments: such a box still waits for its invoices.
  part_booked: "Partly invoiced or on AP's Expected",
  incomplete: "Estimate incomplete",
  // Review 2 money minors 1, 2, 3: nothing to accrue by the list's rule, but a person must look - never "for the record".
  to_check: "Invoiced, to check",
  revenue_open: "Costs all in, revenue not invoiced",
  no_costs: "No box costs",
  not_read: "Invoices could not be read",
  not_sailed: "Did it sail?",
  not_departed: "No departure date, not set to Departed",
  differs: "Invoiced in full, differs from the estimate",
};

export const ACCRUAL_GROUP_HINT: Record<AccrualGroup, string> = {
  nothing_booked: "Accrue the estimate: no invoice for the box is on its Master Job or its shipments yet.",
  part_booked:
    "Accrue only what To accrue says: part of the box is invoiced, a cost's invoices are far below its estimate, or its estimates are on Accounts Payable's Expected list, which accrues them - all of them where To accrue is 0. Where no other invoice of a cost will come, tick \"All invoices are in\" on it: nothing more of it is accrued here.",
  incomplete: "What is estimated is invoiced, but a box cost is not set, so what the box costs is not known. Set it, or type 0 where there is none.",
  to_check:
    "Nothing of the box costs is accrued here, but each needs a person - the remarks say why. Master Job extras with no invoice yet are on Accounts Payable's Expected list, which accrues them: do not accrue them again. A cost whose invoices could not be set against its estimate, for want of an exchange rate, may still be short. A cost invoiced in full only with a line on a shipment's own Costs, or beside one, may be entered twice: delete the one too many, or tick \"All invoices are in\" once you have checked it.",
  revenue_open:
    "Nothing to accrue: every box cost is invoiced. But a shipment in the box is not invoiced to its customer in full, or has no price yet, so the month would show the cost without its revenue. Invoice it, or book the revenue still to invoice. The box stays on later months' lists until every shipment with a price is invoiced.",
  no_costs: "Nobody has estimated what the box costs: ask for its box costs before the month is closed.",
  not_read: "What is invoiced could not be read: open the sailing's Earnings to try again.",
  not_sailed: "Nothing is on it and it was never set to Departed, so most likely it did not sail: nothing is accrued here. Set it to Departed if it did. If it did not, delete the estimates left on its Master Job: Accounts Payable's Expected accrues them.",
  not_departed: "Its shipments arrive or leave in this month, but it has no departure date and was never set to Departed, so nothing is accrued here. If it sailed, set it to Departed with its date, and its box costs are accrued.",
  differs:
    "Nothing to accrue: the invoices are in, or a manager ticked that all of a cost's invoices are in. The difference from the estimate, of price or of exchange rate, is shown for the record and is never accrued.",
};

/**
 * The boxes of earlier months still open (Review money M3, the owner's "yes"): a group of their own after the month's,
 * each with its month and how it stands today.
 */
export const EARLIER_LABEL = "Earlier months, still open";
export const EARLIER_HINT =
  "Boxes of earlier months that are still not invoiced in full, or that still need a look, as they stand today: what is still to come of them is accrued again this month. Each says the month it is from and how it stands.";

/** The rows of the month's own boxes, and those of earlier months still open (Review money M3): the latter carry `fromMonth`. */
export const ownRows = (list: Pick<interfaces.MonthAccruals, "rows">): AccrualRow[] => list.rows.filter((r) => !r.fromMonth);
export const earlierRows = (list: Pick<interfaces.MonthAccruals, "rows">): AccrualRow[] => list.rows.filter((r) => !!r.fromMonth);

const boxes = (n: number) => (n === 1 ? "1 box" : `${n} boxes`);

/**
 * The list's tables in the order it shows them: the month's own boxes by group, as ACCRUAL_GROUPS orders them, and the
 * boxes of earlier months still open in a table of their own after them (Review money M3). An empty group is left out.
 */
export function accrualTables(list: Pick<interfaces.MonthAccruals, "rows">): { group: AccrualGroup | "earlier"; label: string; hint: string; rows: AccrualRow[] }[] {
  const own = ownRows(list);
  return [
    ...ACCRUAL_GROUPS.map((group) => ({ group, label: ACCRUAL_GROUP_LABEL[group], hint: ACCRUAL_GROUP_HINT[group], rows: own.filter((r) => r.group === group) })),
    { group: "earlier" as const, label: EARLIER_LABEL, hint: EARLIER_HINT, rows: earlierRows(list) },
  ].filter((t) => t.rows.length > 0);
}

/** Said while the month is not over (`monthOpen`). */
export const MONTH_OPEN_HINT = "The month is not over: boxes whose day is still to come in it are not on the list yet.";

/** How the list is made, under it: the tax date, what counts as invoiced, each box cost by itself, and how long a box stays on it. */
export const ACCRUALS_EXPLAINED = [
  "A box is in the month of its tax date: an import box by its arrival (the actual one once its shipments carry it, else the estimated one, else the one worked out from its departure and the service's Transit days; with none of these known, by its departure), an export box by its departure.",
  "One that left with no departure date and no date on its shipments goes by the day it was set to Departed, else its cut-off date. One with box costs that was never set to Departed and has no departure date is listed in the month its shipments' dates give, with nothing accrued.",
  "Invoiced is what the carrier's and agents' invoices come to: real costs on the sailing's Master Job, or on the shipments' own Costs where the Master Job has no line of that cost - an estimate is not an invoice, and the Master Job's extras (demurrage, storage, …) are not box costs: they are shown apart, and Accounts Payable's Expected list accrues them.",
  "Origin Costs, Ocean Freight and Destination Costs are each judged by themselves: once one is invoiced nothing of it is accrued, and a difference from its estimate is only shown - unless its invoices are far below the estimate (more than a quarter, or on a box of several containers most of one container's): then one invoice may still be to come, and what it is short by is accrued until it is in - or until a manager ticks \"All invoices are in\" on it, which holds while its invoices stay as they are.",
  "Estimates typed on the sailing's Master Job or on the shipments' own Costs are on Accounts Payable's Expected list, which accrues them: they are taken off here.",
  "CZK at the ČNB rates of the departure day, which value the estimate.",
  "Revenue is what the customers of the shipments in the box are to be invoiced, at each shipment's own rate: its selling lines ticked Invoice, whole - a Master Job's extra sold on too - without what we collect for an agent. To invoice is what no open invoice has yet; below 0, a credit note is owed.",
  "A box stays on every later month's list until it is invoiced in full or its open costs are ticked \"All invoices are in\", so a month's accruals can be reversed and booked again whole.",
  "It stays on them, too, until every shipment in it that has a price is invoiced to its customer.",
  "The list is worked out as things stand today, not as they stood at that month's end, and looks back 24 months.",
].join(" ");

/**
 * The list's headline: how many of the month's boxes there are (up to today while the month is open), how many are
 * invoiced in full and how many need a look; how many of earlier months are still open (Review money M3); and what is to
 * accrue - said only when there is a box at all.
 */
export function accrualsSummary(list: Pick<interfaces.MonthAccruals, "month" | "monthOpen" | "to" | "sailings" | "bookedInFull" | "rows" | "toAccrueCzk" | "toAccrueByCurrency"> & Partial<Pick<interfaces.MonthAccruals, "earlier" | "totalToAccrueCzk" | "totalToAccrueByCurrency" | "toInvoiceCzk" | "totalToInvoiceCzk">>): string {
  const month = monthWords(list.month);
  const needLook = needLookCount(list);
  const earlier = earlierRows(list).length;
  const full = list.bookedInFull === 0 ? "none is" : list.bookedInFull === 1 ? "1 is" : `${list.bookedInFull} are`;
  const look = needLook === 0 ? "none needs" : needLook === 1 ? "1 needs" : `${needLook} need`;
  const toInvoice = list.totalToInvoiceCzk ?? list.toInvoiceCzk ?? 0;
  return [
    list.sailings === 0 ? `No box is in ${month}${list.monthOpen ? " so far" : ""}.` : `${boxes(list.sailings)} in ${month}${list.monthOpen ? ` up to ${formatDate(list.to)}` : ""}: ${full} invoiced in full, ${look} a look.`,
    earlier > 0 ? `${boxes(earlier)} of earlier months ${earlier === 1 ? "is" : "are"} still open.` : "",
    list.sailings > 0 || earlier > 0 ? toAccrueHeadline(list) : "",
    toInvoice !== 0 ? `Revenue still to invoice: ${fmtMoney(toInvoice, "CZK", true)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "October 2026" for "2026-10". */
export const monthWords = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month.slice(5, 7)} ${month.slice(0, 4)}`;

/** The month finance closes by default: the one before `today`'s (YYYY-MM-DD). */
export function lastMonth(today: string): string {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

/** The months to pick from: this one and the eleven before it, the newest first. */
export function monthChoices(today: string): string[] {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

const BASIS_WORDS: Record<AccrualRow["accrualBasis"], string> = {
  arrival: "arrival",
  eta: "estimated arrival",
  transit: "arrival from the transit days",
  atd: "departure",
  departure: "planned departure",
  // A sailing that left with no departure date, its shipments carrying no date either (Review 2 money M3): the day it was
  // set to Departed, else its cut-off, else - nothing to date it by (Review money minor 8) - the running month.
  stage: "set to Departed",
  cutoff: "cut-off",
  none: "no date known",
};

/** What the day that put a box into the month is: "arrival", "estimated arrival", …; an import box with no arrival known says so. */
export function accrualBasisWords(row: Pick<AccrualRow, "accrualBasis" | "direction">): string {
  // An API from before the tax-date rule (Test Council S2-Q1) sends no basis: the list read departures then.
  if (!row.accrualBasis) return "departure";
  // An import that left with no departure date goes by the day its shipments left (Review money minor 8): no arrival known either.
  if ((row.accrualBasis === "departure" || row.accrualBasis === "atd") && row.direction !== "export") return "departure: no arrival known";
  return BASIS_WORDS[row.accrualBasis];
}

export const BOX_COST_WORDS: Record<AccrualRow["costs"][number]["kind"], string> = { origin: "Origin Costs", ocean: "Ocean Freight", destination: "Destination Costs" };

type AccrualCost = AccrualRow["costs"][number];
/** What of a box cost decides whether its tick is offered: the list's row and Earnings' booking both carry it. */
type JudgedCost = Pick<AccrualCost, "state" | "booked" | "ownInvoiced" | "invoicesIn" | "alsoOwn">;

/**
 * What the list offers a manager on one box cost (Review 2 money M2, the owner's answer "Yes, add the tick"), as the
 * server judges it (api lib/coLoadingInvoicesIn): "All invoices are in" on a cost with an invoice and something still to
 * accrue - short of its estimate, or estimates still on its Master Job ("part") - or one invoiced partly through a
 * house's own Costs line (`ownInvoiced`) or beside one (`alsoOwn`), which stays on the list to be checked until a
 * manager says its invoices are all in; a lapsed tick may be ticked again. "Undo" on a ticked one.
 */
export function invoicesInOffer(cost: JudgedCost): { tick: boolean; undo: boolean } {
  const ticked = cost.invoicesIn;
  const toTick = cost.state === "part" || (cost.ownInvoiced ?? []).length > 0 || (cost.alsoOwn ?? []).some((m) => m.amount !== 0);
  return { tick: (!ticked || ticked.lapsed) && toTick && (cost.booked ?? []).length > 0, undo: !!ticked };
}

/** What to do about a lapsed tick: to tick it again only where that is offered, else why there is nothing to tick (CO31-2438). */
export const lapsedTickWords = (cost: JudgedCost): string =>
  invoicesInOffer(cost).tick ? "tick it again if they are all in" : (cost.booked ?? []).length === 0 ? "it has no invoice now, so there is nothing to tick until one is in" : "it is invoiced in full now, so it need not be ticked again";

/** A tick that neither holds nor lapsed: the Master Job its invoices are on is not read for this box now, so it shows none (api lib/coLoadingBooked). */
export const tickWaits = (cost: Pick<JudgedCost, "booked" | "invoicesIn">): boolean => !!cost.invoicesIn && !cost.invoicesIn.lapsed && (cost.booked ?? []).length === 0;
export const TICK_WAITS_WORDS = "the Master Job is not read for this box now, so it does not count until it is";

/** A ticked cost on the list: "All invoices are in · Jana Nová · 27.11.2026". */
export const invoicesInTickedWords = (ticked: NonNullable<AccrualCost["invoicesIn"]>): string => `All invoices are in · ${ticked.byName || "a manager"} · ${formatDate(businessDayOf(ticked.at))}`;

/** A row's box costs that carry "All invoices are in" or its Undo, each with what is offered and whether a tick holds (one lapsed, or waiting for its Master Job, shows no tick). */
export function invoicesInCosts(row: Pick<AccrualRow, "costs">): { cost: AccrualCost; offer: { tick: boolean; undo: boolean }; holds: boolean }[] {
  return (row.costs ?? [])
    .map((cost) => ({ cost, offer: invoicesInOffer(cost), holds: !!cost.invoicesIn && !cost.invoicesIn.lapsed && !tickWaits(cost) }))
    .filter((c) => c.offer.tick || c.offer.undo);
}

/**
 * What a tick or its Undo sends: the cost's invoices as the list showed them, so a tick over invoices changed meanwhile
 * is refused (the server's words say so) instead of holding for invoices nobody looked at.
 */
export const invoicesInRequest = (row: Pick<AccrualRow, "sailingId">, cost: AccrualCost, confirmed: boolean) => ({ sailingId: row.sailingId, kind: cost.kind, confirmed, invoiced: cost.booked ?? [] });

/** What a tick or its Undo did, for the message after it. */
export const invoicesInDoneWords = (kind: AccrualCost["kind"], confirmed: boolean): string =>
  confirmed ? `All invoices of ${BOX_COST_WORDS[kind]} are in: nothing more of it is accrued here` : `"All invoices are in" of ${BOX_COST_WORDS[kind]} taken back`;

/** What is asked before the tick: nothing more of the cost is accrued here for the sailing, its difference stays shown; an estimate still typed for it stays on Accounts Payable's Expected. */
export const invoicesInConfirmWords = (kind: AccrualCost["kind"], sailingName: string): string =>
  `Nothing more of ${BOX_COST_WORDS[kind]} is accrued here for ${sailingName || "this sailing"}. The difference from its estimate stays shown. An estimate of it still on the Master Job or a shipment stays on Accounts Payable's Expected: delete it if no invoice will come.`;

/** A cost's tick as the list's remarks and the CSV say it: holding, lapsed since its invoices changed, or waiting for its Master Job. */
function invoicesInRemark(cost: AccrualCost): string {
  const ticked = cost.invoicesIn;
  if (!ticked) return "";
  const [label, by, day] = [BOX_COST_WORDS[cost.kind], ticked.byName || "a manager", formatDate(businessDayOf(ticked.at))];
  if (tickWaits(cost)) return `${by} ticked All invoices are in of ${label} on ${day}: ${TICK_WAITS_WORDS}`;
  return ticked.lapsed ? `The invoices of ${label} changed since ${by} ticked All invoices are in on ${day}: ${lapsedTickWords(cost)}` : `${label}: All invoices in (${by}, ${day})`;
}

const moneyList = (list: readonly interfaces.MoneyIn[]) => list.map((m) => fmtMoney(m.amount, m.currency, true)).join(" + ");

/** A field of a row in each currency it has, as the list prints it: "1,850.00 USD + 9,000.00 CZK"; "" for none. */
export function currencyWords(row: Pick<AccrualRow, "amounts">, field: keyof Omit<AccrualAmount, "currency">): string {
  return moneyList((row.amounts ?? []).filter((a) => a[field] !== 0).map((a) => ({ currency: a.currency, amount: a[field] })));
}

/** What the list's accruals come to in each currency; "" for none. */
export const toAccrueWords = (list: Pick<interfaces.MonthAccruals, "toAccrueByCurrency">): string => moneyList(list.toAccrueByCurrency ?? []);

/**
 * How many of the month's own boxes need a look: every row but those invoiced in full for the record - a box to check
 * among them (Review 2 money minor 3). The earlier months' are counted apart (Review money M3).
 */
export const needLookCount = (list: Pick<interfaces.MonthAccruals, "rows">): number => ownRows(list).filter((r) => r.group !== "differs").length;

/** An amount in each currency with CZK beside: "1,850.00 USD + 9,000.00 CZK (46,000.00 CZK)"; the CZK alone with no currency figure, or none but CZK. */
const withCzk = (list: readonly interfaces.MoneyIn[], czk: number) => (list.some((m) => m.currency !== "CZK") ? `${moneyList(list)} (${fmtMoney(czk, "CZK", true)})` : fmtMoney(czk, "CZK", true));


/**
 * What the list accrues, for the headline: the month's own boxes, and with boxes of earlier months still open both apart
 * and their sum (Review money M3) - "To accrue: X for November 2026 boxes + Y for 2 boxes of earlier months = Z."
 */
export function toAccrueHeadline(list: Pick<interfaces.MonthAccruals, "month" | "toAccrueCzk" | "toAccrueByCurrency"> & Partial<Pick<interfaces.MonthAccruals, "earlier" | "totalToAccrueCzk" | "totalToAccrueByCurrency">>): string {
  const own = withCzk(list.toAccrueByCurrency ?? [], list.toAccrueCzk);
  const earlier = list.earlier;
  if (!earlier || earlier.boxes === 0) return `To accrue: ${own}.`;
  return `To accrue: ${own} for ${monthWords(list.month)} boxes + ${withCzk(earlier.toAccrueByCurrency ?? [], earlier.toAccrueCzk)} for ${boxes(earlier.boxes)} of earlier months = ${withCzk(
    list.totalToAccrueByCurrency ?? [],
    list.totalToAccrueCzk ?? list.toAccrueCzk + earlier.toAccrueCzk,
  )}.`;
}

/**
 * What the list could not look at among the earlier months (Review money M3), in sentences; none when it looked at all:
 * boxes whose invoices could not be read just now, and sailings older than it looks back to - counted, never dropped.
 */
export function earlierNotes(list: Partial<Pick<interfaces.MonthAccruals, "earlier">>): string[] {
  const earlier = list.earlier;
  if (!earlier) return [];
  return [
    earlier.notJudged > 0 ? `${boxes(earlier.notJudged)} of earlier months could not be judged: ${earlier.notJudged === 1 ? "its" : "their"} invoices could not be read just now. Open the list again in a moment.` : "",
    earlier.olderNotLookedAt > 0
      ? `${earlier.olderNotLookedAt === 1 ? "1 sailing" : `${earlier.olderNotLookedAt} sailings`} with a departure before ${formatDate(earlier.from)} ${earlier.olderNotLookedAt === 1 ? "is" : "are"} older than the list looks back and ${earlier.olderNotLookedAt === 1 ? "is" : "are"} not looked at: open ${earlier.olderNotLookedAt === 1 ? "its" : "their"} Earnings if one is still not invoiced in full.`
      : "",
  ].filter(Boolean);
}

/** Said over a list that could not read every sailing of its months: some of its boxes may be missing (CO31-2420); "" when it read them all. */
export const notAllReadWords = (list: Partial<Pick<interfaces.MonthAccruals, "notAllRead">>): string =>
  list.notAllRead ? "There are more sailings around this month than the list can read, so boxes may be missing from it and from its totals. Do not close the month by this list alone." : "";

/** A box of an earlier month as the list says where it is from (Review money M3): "from October 2026 · Partly invoiced". */
export const fromMonthWords = (row: Pick<AccrualRow, "fromMonth" | "group">): string => (row.fromMonth ? `from ${monthWords(row.fromMonth)} · ${ACCRUAL_GROUP_LABEL[row.group] ?? row.group}` : "");

/**
 * A money cell of the list: each currency as booked, with CZK at the estimate's rates under it where that says more;
 * null for a dash. With no figure in a currency - the invoices could not be read, or an older API - the CZK figure
 * given is shown, never 0.00 (Review money minor 2).
 */
export function moneyCell(inCurrencies: string, value: { czk: number } | null): { main: string; under: string | null } | null {
  if (!inCurrencies) return value === null ? null : { main: fmtMoney(value.czk, "CZK", true), under: null };
  return { main: inCurrencies, under: value !== null && !/^[\d,.-]+ CZK$/.test(inCurrencies) ? fmtMoney(value.czk, "CZK", true) : null };
}

/** The Master Job's extras with no invoice yet of a row, in each currency; "" for none. */
export const extrasWords = (row: Pick<AccrualRow, "extrasNotInvoiced">): string => moneyList(row.extrasNotInvoiced ?? []);

/**
 * The Master Job's extras still only estimated on the list (Review money minor 3): no box costs, outside every total
 * above. Accounts Payable's Expected list accrues them, as every Master Job line with no invoice, so they are not to be
 * accrued by hand as well. A sentence for the top of the list; "" when there are none.
 */
export function extrasTotalWords(list: Pick<interfaces.MonthAccruals, "rows">): string {
  const rows = list.rows.filter((r) => (r.extrasNotInvoiced ?? []).length > 0);
  if (rows.length === 0) return "";
  const sums = new Map<string, number>();
  for (const r of rows) for (const m of r.extrasNotInvoiced) sums.set(m.currency, (sums.get(m.currency) ?? 0) + m.amount);
  const total = moneyList([...sums.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount })));
  return `Master Job extras with no invoice yet (demurrage, storage, …): ${total} on ${rows.length === 1 ? "1 box" : `${rows.length} boxes`}. They are no box costs and are outside the figures above: Accounts Payable's Expected list accrues them, so do not accrue them again.`;
}

/** The costs estimated at the service's defaults, nobody has confirmed for the sailing, said as Earnings says them (CO31-0458); "" for none. */
function unconfirmedRemark(row: Pick<AccrualRow, "unconfirmed" | "containers">): string {
  const costs = row.unconfirmed ?? [];
  if (costs.length === 0) return "";
  const named = costs.map((c) => `${BOX_COST_WORDS[c.kind]}${row.containers > 1 ? ` of container ${c.containerNo}` : ""}`).join(", ");
  return `${named} ${costs.length === 1 ? "is the service's default: nobody has confirmed it" : "are the service's defaults: nobody has confirmed them"} for this sailing`;
}

/** What the revenue of a row says in words: how many shipments are not invoiced in full, or have no price, or are left out of it. */
export function revenueRemarks(row: Pick<AccrualRow, "revenue">): string[] {
  const r = row.revenue;
  if (!r) return [];
  const of = `of ${r.shipments} ${r.shipments === 1 ? "shipment" : "shipments"}`;
  return [
    r.openShipments > 0 ? `${r.openShipments} ${of} not invoiced in full` : "",
    r.notPriced > 0 ? `${r.notPriced} ${of} with no price yet` : "",
    r.complete ? "" : "revenue not complete: an amount has no exchange rate, or a shipment's money could not be read",
  ].filter(Boolean);
}

/** What else a row says, in words: how each box cost stands, costs not set, a currency left out, a rate that may move, a stage not moved on, freight maybe entered twice, extras not invoiced. */
export function accrualRemarks(row: AccrualRow): string[] {
  const costs = row.costs ?? [];
  // Review money M1: a cost invoiced far below its estimate - one container's invoice, or one supplier's, may be all that
  // is in - is partly invoiced, and what it is short by is accrued. Said by itself, with that figure.
  const shortBy = (c: AccrualRow["costs"][number]) => c.shortBy ?? [];
  const named = (state: AccrualRow["costs"][number]["state"]) =>
    costs
      .filter((c) => c.state === state && shortBy(c).length === 0)
      .map((c) => BOX_COST_WORDS[c.kind])
      .join(", ");
  const atMasterJob = costs.filter((c) => c.accruedAtMasterJob).map((c) => BOX_COST_WORDS[c.kind]);
  const judged = row.group !== "not_read" && row.group !== "not_sailed" && row.group !== "no_costs";
  return [
    // Set to Departed before "Departed" asked for the day (Review money minor 8): its month and its rates wait for it.
    !row.departureDate ? "no departure date: set it on the sailing" : "",
    // Review money minor 1: the Master Job its shipments are on is not read for this box - it is another sailing's, or
    // not all of them are on it - so none is.
    row.masterJobLeftOut === "other_sailing" ? "no Master Job of its own: its shipments are on another sailing's, whose invoices are not read for this box" : "",
    // Its estimates there are on Accounts Payable's Expected list all the same, and are not taken off here.
    row.masterJobLeftOut === "not_all"
      ? "no Master Job of its own, and its shipments are not all on one: no Master Job's invoices are read for this box - its estimates there may be on Accounts Payable's Expected too: check they are not accrued twice"
      : "",
    // Whose Master Job its shipments are on could not be read just then (Review money minor 1's read failing): not judged.
    row.masterJobLeftOut === "not_read" ? "its Master Job could not be read: open the list again in a moment" : "",
    judged && named("invoiced") ? `invoiced: ${named("invoiced")}` : "",
    judged && named("part") ? `partly invoiced: ${named("part")}` : "",
    ...(judged ? costs.filter((c) => shortBy(c).length > 0).map((c) => `${BOX_COST_WORDS[c.kind]} invoiced ${moneyList(shortBy(c))} below the estimate: check the last invoice is in`) : []),
    // Review 2 money minor 1: a house's invoiced line counts toward the cost's invoices - the one the Master Job lacks, or
    // the same invoice entered twice.
    ...(judged ? costs.filter((c) => (c.ownInvoiced ?? []).length > 0).map((c) => `${BOX_COST_WORDS[c.kind]}: ${moneyList(c.ownInvoiced)} of its invoices is on the shipments' own Costs - check it is not entered twice`) : []),
    // Review 2 money minor 2: invoices not set against their estimate for want of a rate - it may still be short.
    ...(judged
      ? costs
          .filter((c) => c.unvalued)
          .map((c) => `${BOX_COST_WORDS[c.kind]}: not set against its estimate - ${row.ratesNotRead ? "the exchange rates could not be read just now, open the list again" : "no exchange rate"}: it may still be short`)
      : []),
    // Review 2 money M2: a manager's "All invoices are in" of a cost - who and when - or that its invoices changed since.
    ...(judged ? costs.map(invoicesInRemark) : []),
    atMasterJob.length > 0 ? `${atMasterJob.join(", ")} not set on the sailing: accrued at the Master Job's estimate on Accounts Payable's Expected` : "",
    ...revenueRemarks(row),
    row.costsNotSet > 0 ? `${row.costsNotSet === 1 ? "1 cost" : `${row.costsNotSet} costs`} not set${row.costsNotSetKinds?.length ? `: ${row.costsNotSetKinds.map((k) => BOX_COST_WORDS[k]).join(", ")}` : ""}` : "",
    unconfirmedRemark(row),
    row.missingCurrencies.length > 0 ? `${row.missingCurrencies.join(", ")} left out of CZK: no rate` : "",
    row.ratesProvisional ? "rate may still move" : "",
    row.stageBehind ? "stage still not Departed" : "",
    (row.alsoOwn ?? []).length > 0 ? `also on the shipments' own Costs: ${moneyList(row.alsoOwn)} - check it is not entered twice` : "",
    // Nothing of the box is open here, yet an estimate of it is still typed: Accounts Payable accrues it until it is invoiced or deleted.
    (row.group === "differs" || row.group === "to_check" || row.group === "revenue_open") && currencyWords(row, "onExpected") ? `still on Accounts Payable's Expected, which accrues it: ${currencyWords(row, "onExpected")} - delete the estimate if no invoice will come` : "",
    // Review money minor 3: no box cost. Accounts Payable's Expected list accrues them, as every Master Job line with no invoice.
    (row.extrasNotInvoiced ?? []).length > 0 ? `Master Job extras not invoiced (demurrage, storage, …): ${moneyList(row.extrasNotInvoiced)} - no box costs, outside the box's total: accrued on Accounts Payable's Expected` : "",
  ].filter(Boolean);
}

const fixed = (v: number) => csvNumber(v.toFixed(2));
const czk = (a: { czk: number } | null) => (a === null ? "" : fixed(a.czk));

/**
 * The list as CSV cells: a header, then a line for each sailing and currency (Test Council S2-Q4), so
 * an accrual is booked in its own currency; a sailing with no amount gets one line with no currency.
 * The Master Job's extras with no invoice yet have a column of their own, outside the box's figures
 * (Review money minor 3), with a line for their currency where the box has none in it. The sailing's
 * own figures in CZK, its difference from the estimate and its remarks stand on its first line only,
 * so a column adds up. Amounts with two decimals, a comma for the decimals, as a Czech Excel reads them.
 */
export function accrualCells(list: interfaces.MonthAccruals): string[][] {
  const head = [
    "Month",
    "Group",
    "Service",
    "Sailing",
    "Direction",
    "Accrued by",
    "Date",
    // Review money M3: the month of the box's tax date - an earlier month's for a box still open, carried on.
    "Box's month",
    "Containers",
    "Currency",
    "Estimate",
    "Invoiced",
    "On AP's Expected",
    "To accrue",
    "Master Job extras, on AP's Expected",
    "Sailing to accrue CZK",
    "Sailing difference CZK",
    "Sailing revenue CZK",
    "Sailing revenue invoiced CZK",
    "Sailing revenue to invoice CZK",
    "Remarks",
  ];
  return [
    head,
    ...list.rows.flatMap((r) => {
      const extras = r.extrasNotInvoiced ?? [];
      const currencies = [...new Set([...(r.amounts ?? []).map((a) => a.currency), ...extras.map((m) => m.currency)])].sort((a, b) => a.localeCompare(b));
      const lines: ({ a: AccrualAmount; extra: number } | null)[] =
        currencies.length > 0
          ? currencies.map((currency) => ({
              a: (r.amounts ?? []).find((a) => a.currency === currency) ?? { currency, estimate: 0, booked: 0, onExpected: 0, toAccrue: 0 },
              extra: extras.filter((m) => m.currency === currency).reduce((sum, m) => sum + m.amount, 0),
            }))
          : [null];
      return lines.map((line, i) => [
        list.month,
        r.fromMonth ? `${EARLIER_LABEL}: ${ACCRUAL_GROUP_LABEL[r.group] ?? r.group}` : (ACCRUAL_GROUP_LABEL[r.group] ?? r.group),
        r.serviceName,
        r.name,
        r.direction ?? "",
        accrualBasisWords(r),
        // A box with no date at all is listed in the running month (Review money minor 8): no day to give.
        r.accrualBasis === "none" ? "" : (r.accrualDate ?? r.departureDate ?? ""),
        r.fromMonth ?? list.month,
        String(r.containers),
        line?.a.currency ?? "",
        line ? fixed(line.a.estimate) : "",
        line ? fixed(line.a.booked) : "",
        line ? fixed(line.a.onExpected) : "",
        line ? fixed(line.a.toAccrue) : "",
        line ? fixed(line.extra) : "",
        i === 0 ? czk(r.toAccrue) : "",
        i === 0 ? czk(r.variance ?? null) : "",
        i === 0 ? czk(r.revenue?.total ?? null) : "",
        i === 0 ? czk(r.revenue?.invoiced ?? null) : "",
        i === 0 ? czk(r.revenue?.toInvoice ?? null) : "",
        i === 0 ? accrualRemarks(r).join("; ") : "",
      ]);
    }),
  ];
}

export const accrualFileName = (month: string): string => `Co-Loading accruals ${month}.csv`;
