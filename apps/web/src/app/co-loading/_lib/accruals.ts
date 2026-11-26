// The month-end accrual list on the web (Owl Council 2, F10): its groups in words, the default month,
// the months to pick from and the CSV finance takes away. The server lists; this only words it. Pure.

import type { interfaces } from "@/lib/api/client";

export type AccrualRow = interfaces.MonthAccruals["rows"][number];
export type AccrualGroup = AccrualRow["group"];

export const ACCRUAL_GROUP_LABEL: Record<AccrualGroup, string> = {
  nothing_booked: "Estimated, nothing booked",
  part_booked: "Booked less than estimated",
  no_costs: "No box costs",
  not_read: "Booked could not be read",
};

export const ACCRUAL_GROUP_HINT: Record<AccrualGroup, string> = {
  nothing_booked: "Accrue the estimate: the carrier's invoice is not on the Master Job or the shipments yet.",
  part_booked: "Accrue the rest: part of the box is booked.",
  no_costs: "Nobody has estimated what the box costs: ask for its box costs before the month is closed.",
  not_read: "What is booked could not be read: open the sailing's Earnings to try again.",
};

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

const czk = (a: { czk: number } | null) => (a === null ? "" : a.czk.toFixed(2));
const eur = (a: { eur: number | null } | null) => (a === null || a.eur === null ? "" : a.eur.toFixed(2));

/** What else a row says, in words: costs not set, a currency left out, a rate that may move, a stage not moved on. */
export function accrualRemarks(row: AccrualRow): string[] {
  return [
    row.costsNotSet > 0 ? `${row.costsNotSet === 1 ? "1 cost" : `${row.costsNotSet} costs`} not set` : "",
    row.missingCurrencies.length > 0 ? `${row.missingCurrencies.join(", ")} left out: no rate` : "",
    row.ratesProvisional ? "rate may still move" : "",
    row.stageBehind ? "stage still not Departed" : "",
  ].filter(Boolean);
}

/** The list as CSV cells: a header, then a line a sailing. Amounts with two decimals, a point for the decimals. */
export function accrualCells(list: interfaces.MonthAccruals): string[][] {
  return [
    ["Month", "Group", "Service", "Sailing", "Departure", "Containers", "Estimate CZK", "Estimate EUR", "Booked CZK", "Booked EUR", "To accrue CZK", "To accrue EUR", "Remarks"],
    ...list.rows.map((r) => [
      list.month,
      ACCRUAL_GROUP_LABEL[r.group],
      r.serviceName,
      r.name,
      r.departureDate,
      String(r.containers),
      czk(r.estimate),
      eur(r.estimate),
      czk(r.booked),
      eur(r.booked),
      czk(r.toAccrue),
      eur(r.toAccrue),
      accrualRemarks(r).join("; "),
    ]),
  ];
}

export const accrualFileName = (month: string): string => `Co-Loading accruals ${month}.csv`;
