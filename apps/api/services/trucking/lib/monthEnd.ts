import { businessDay } from "../../../lib/businessDate";
import type { PriceSnapshot } from "../interfaces/interfaces";
import { chargedPrice, type TripCharges, type TripExtra } from "./tripCharges";

// Trucking's month-end (Owl Council 3, F1 · M6): the haulier costs to accrue - full trucks delivered (or
// cancelled with a charge), LTL pick-up runs, line hauls and delivery runs done (D6) and partner deliveries
// delivered by the month's last day and not in the books yet: no haulier invoice in, or one that is
// not approved or not exported to Pohoda yet (Test Council S11-03) - the PODs still out that keep the job
// from being billed, and a 13-week trend. Pure.

export const TREND_WEEKS = 13;

/** "2026-11" → its first and last day; null when not a month. */
export function monthBounds(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 2000 || y > 2100) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, "0")}` };
}

/** The month a Prague day is in ("2026-11"). */
export const monthOf = (day: string) => day.slice(0, 7);

/** The Monday of a day's week (ISO weeks; Prague days as YYYY-MM-DD). */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** The Mondays of the last `weeks` weeks, oldest first, the week of `today` last. */
export function trendWeeks(today: string, weeks = TREND_WEEKS): string[] {
  const last = new Date(`${mondayOf(today)}T12:00:00Z`);
  return Array.from({ length: weeks }, (_, i) => {
    const d = new Date(last);
    d.setUTCDate(d.getUTCDate() - 7 * (weeks - 1 - i));
    return d.toISOString().slice(0, 10);
  });
}

/** A trip or partner delivery as the accrual query reads it. */
export interface AccrualSource {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
  ref: string;
  haulierId: string | null;
  haulierName: string;
  buy: PriceSnapshot | null;
  cancelledAt: Date | null;
  charges: TripCharges | null;
  extras: TripExtra[];
  /** Delivered (or, a cancelled trip, cancelled); an LTL run: done as reports.repository's accrualSources says */
  doneAt: Date;
  /** The booking's ref; an LTL run's: the bookings it carried */
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
  /** Its haulier invoice when one is entered but not in the books yet (not approved, or approved and not exported to Pohoda); null = none in (Test Council S11-03) */
  invoice?: { number: string; approved: boolean; amount: number; currency: "CZK" | "EUR" } | null;
}

/** A consignment an LTL run carried, as the accrual query reads it. */
export interface RunConsignment {
  ref: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
}

/**
 * An LTL run's consignments in one row's "Consignment · job" (D6: pick-up runs, line hauls and delivery runs are
 * accrued too - one row per run, as the haulier invoices the run): the first by reference, "+ N more", their jobs;
 * the shipment only when they all belong to one; internal only when every one is.
 */
export function runConsignments(list: RunConsignment[]): Pick<AccrualSource, "consignmentRef" | "jobNumber" | "shipmentId" | "internal"> {
  const sorted = [...list].sort((a, b) => a.ref.localeCompare(b.ref));
  const first = sorted[0];
  if (!first) return { consignmentRef: "", jobNumber: "", shipmentId: "", internal: false };
  const jobs = [...new Set(sorted.map((c) => c.jobNumber).filter(Boolean))];
  const shipments = [...new Set(sorted.map((c) => c.shipmentId).filter(Boolean))];
  return {
    consignmentRef: sorted.length > 1 ? `${first.ref} + ${sorted.length - 1} more` : first.ref,
    jobNumber: jobs.length > 3 ? `${jobs.slice(0, 3).join(", ")} + ${jobs.length - 3} more` : jobs.join(", "),
    // One job's run links to it; a run of several shipments to none of them.
    shipmentId: shipments.length === 1 ? shipments[0]! : "",
    internal: sorted.every((c) => c.internal),
  };
}

/** Where the haulier invoice of a cost still to accrue stands (Test Council S11-03): entered and waiting for its approval, or approved and not exported to Pohoda yet. */
export interface AccrualInvoice {
  number: string;
  state: "WAITING" | "APPROVED";
}

export interface AccrualRow {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
  ref: string;
  haulierId: string | null;
  haulierName: string;
  /** Prague day it was delivered, or cancelled (an LTL run: done, D6) */
  doneOn: string;
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
  cancelled: boolean;
  amount: number;
  currency: "CZK" | "EUR";
  amountCzk: number;
  /** null = no haulier invoice is in for it; with one, `amount` is the invoice's */
  invoice: AccrualInvoice | null;
  /** Of a closed month: where it stands today */
  now?: AccrualState | "SETTLED";
}

/** A source that nothing can be accrued for: no price, and no invoice that names it. */
export type UnpricedRow = Omit<AccrualRow, "cancelled" | "amount" | "currency" | "amountCzk" | "invoice" | "now">;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What the haulier will invoice: its price, the charges counted; null without one. */
const priceOf = (s: AccrualSource) => (s.kind === "TRIP" ? chargedPrice({ buy: s.buy, cancelledAt: s.cancelledAt, charges: s.charges, extras: s.extras }) : s.buy);

/**
 * What is accrued (Owl Council 4): what the haulier invoiced when its invoice is in, else what we expect it to. An invoice
 * in EUR is turned into CZK at the rate of the price it was entered against (an invoice is only entered against a price).
 */
function accrued(s: AccrualSource): Pick<AccrualRow, "amount" | "currency" | "amountCzk"> | null {
  const price = priceOf(s);
  const expected = price?.total ? { amount: price.total, currency: price.currency, amountCzk: price.totalCzk } : null;
  if (!s.invoice) return expected;
  const { amount, currency } = s.invoice;
  if (currency === "CZK") return { amount, currency, amountCzk: amount };
  return price?.total && price.currency === currency ? { amount, currency, amountCzk: round2((amount * price.totalCzk) / price.total) } : expected;
}

const rowOf = (s: AccrualSource): UnpricedRow => ({
  kind: s.kind,
  id: s.id,
  ref: s.ref,
  haulierId: s.haulierId,
  haulierName: s.haulierName,
  doneOn: businessDay(s.doneAt),
  consignmentRef: s.consignmentRef,
  jobNumber: s.jobNumber,
  shipmentId: s.shipmentId,
  internal: s.internal,
});
const byDay = (a: UnpricedRow, b: UnpricedRow) => a.doneOn.localeCompare(b.doneOn) || a.ref.localeCompare(b.ref);

/** What was done and has no price at all: left out of the accrual, so it is said. One agreed at 0 owes nothing. */
export const unpricedRows = (sources: AccrualSource[]): UnpricedRow[] => sources.filter((s) => !priceOf(s) && !accrued(s)).map(rowOf).sort(byDay);

/** A closed month's rows with where each stands now: what is no longer among the live ones is in the books, or not owed any more. */
export function accrualsNow<T extends Pick<AccrualRow, "kind" | "id">>(rows: T[], live: AccrualSource[]): (T & { now: AccrualState | "SETTLED" })[] {
  const standing = new Map(live.map((s) => [`${s.kind}:${s.id}`, s.invoice ? (s.invoice.approved ? "APPROVED" : "WAITING") : "NONE"] as const));
  return rows.map((r) => ({ ...r, now: standing.get(`${r.kind}:${r.id}`) ?? "SETTLED" }));
}

/** The rows to accrue; one without a price and without an invoice is unpricedRows'. */
export function accrualRows(sources: AccrualSource[]): AccrualRow[] {
  return sources
    .flatMap((s): AccrualRow[] => {
      const money = accrued(s);
      // A cancelled trip keeps its mark: what is accrued is its cancellation charge.
      return money ? [{ ...rowOf(s), cancelled: !!s.cancelledAt, ...money, invoice: s.invoice ? { number: s.invoice.number, state: s.invoice.approved ? "APPROVED" : "WAITING" } : null }] : [];
    })
    .sort(byDay);
}

/** Where a row to accrue stands: no haulier invoice in, one waiting for its approval, one approved and not in Pohoda yet. */
export type AccrualState = "NONE" | "WAITING" | "APPROVED";
export const ACCRUAL_STATES: readonly AccrualState[] = ["NONE", "WAITING", "APPROVED"];
export const accrualState = (r: Pick<AccrualRow, "invoice">): AccrualState => r.invoice?.state ?? "NONE";

/**
 * The rows' totals per currency, and in CZK - and the CZK total split by where the haulier invoice stands (Review 3
 * R3A-3): "approved, not in Pohoda yet" is a cost the accountant may have booked already, so it is shown apart, never
 * hidden in one figure. Always the three states, in order.
 */
export function accrualTotals(rows: AccrualRow[]): {
  byCurrency: { currency: "CZK" | "EUR"; amount: number }[];
  czk: number;
  byState: { state: AccrualState; rows: number; czk: number }[];
} {
  const by = new Map<"CZK" | "EUR", number>();
  let czk = 0;
  for (const r of rows) {
    by.set(r.currency, Math.round(((by.get(r.currency) ?? 0) + r.amount) * 100) / 100);
    czk += r.amountCzk;
  }
  const byState = ACCRUAL_STATES.map((state) => {
    const of = rows.filter((r) => accrualState(r) === state);
    return { state, rows: of.length, czk: Math.round(of.reduce((n, r) => n + r.amountCzk, 0) * 100) / 100 };
  });
  return { byCurrency: [...by.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency)), czk: Math.round(czk * 100) / 100, byState };
}
