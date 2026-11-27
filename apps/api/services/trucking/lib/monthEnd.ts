import { businessDay } from "../../../lib/businessDate";
import type { PriceSnapshot } from "../interfaces/interfaces";
import { chargedPrice, type TripCharges, type TripExtra } from "./tripCharges";

// Trucking's month-end (Owl Council 3, F1 · M6): the haulier costs to accrue - delivered (or cancelled
// with a charge) by the month's last day and no haulier invoice in for them - the PODs still out that
// keep the job from being billed, and a 13-week trend. Pure.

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
  /** Delivered (or, a cancelled trip, cancelled) */
  doneAt: Date;
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
}

export interface AccrualRow {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
  ref: string;
  haulierId: string | null;
  haulierName: string;
  /** Prague day it was delivered, or cancelled */
  doneOn: string;
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
  cancelled: boolean;
  amount: number;
  currency: "CZK" | "EUR";
  amountCzk: number;
}

/** The rows to accrue: what the haulier will invoice for each (its price, the charges counted); none without a price. */
export function accrualRows(sources: AccrualSource[]): AccrualRow[] {
  return sources
    .flatMap((s): AccrualRow[] => {
      const price = s.kind === "TRIP" ? chargedPrice({ buy: s.buy, cancelledAt: s.cancelledAt, charges: s.charges, extras: s.extras }) : s.buy;
      if (!price || !price.total) return [];
      return [
        {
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
          cancelled: !!s.cancelledAt,
          amount: price.total,
          currency: price.currency,
          amountCzk: price.totalCzk,
        },
      ];
    })
    .sort((a, b) => a.doneOn.localeCompare(b.doneOn) || a.ref.localeCompare(b.ref));
}

/** The rows' totals per currency, and in CZK. */
export function accrualTotals(rows: AccrualRow[]): { byCurrency: { currency: "CZK" | "EUR"; amount: number }[]; czk: number } {
  const by = new Map<"CZK" | "EUR", number>();
  let czk = 0;
  for (const r of rows) {
    by.set(r.currency, Math.round(((by.get(r.currency) ?? 0) + r.amount) * 100) / 100);
    czk += r.amountCzk;
  }
  return { byCurrency: [...by.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency)), czk: Math.round(czk * 100) / 100 };
}
