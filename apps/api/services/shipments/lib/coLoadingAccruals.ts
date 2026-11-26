// The month-end accrual list (Owl Council 2, F10): the list finance needs on the third day of a month.
// The company's Co-Loading sailings that departed in the month, of every service, whose box costs are
// estimated and not (or not all) booked yet - the carrier's invoice is booked on the Master Job and
// split to the houses, or on the houses' own Costs - and those with no box costs at all, whose cost
// nobody has estimated. A sailing booked in full needs nothing and is only counted. Managers only,
// as every figure of Earnings. The app books nothing: it lists. Pure.

import type { EarningsAmount, SailingEarnings } from "../interfaces/interfaces";
import { stageHasLeft } from "./coLoadingSailing";

/**
 * - nothing_booked: box costs estimated, nothing of the box booked on its shipments yet: accrue the estimate.
 * - part_booked: booked, less than the estimate: accrue the rest.
 * - no_costs: no box cost estimated at all: somebody must say what the box costs.
 * - not_read: what is booked could not be read (Invoicing did not answer): not judged.
 */
export type AccrualGroup = "nothing_booked" | "part_booked" | "no_costs" | "not_read";
export const ACCRUAL_GROUP_ORDER: readonly AccrualGroup[] = ["nothing_booked", "part_booked", "no_costs", "not_read"];

/** A booked figure within this of the estimate is the estimate: rounding, not a cost left to book. */
const BOOKED_IN_FULL_CZK = 1;

export interface AccrualSailing {
  sailingId: string;
  serviceId: string;
  serviceName: string;
  name: string;
  departureDate: string;
  stage: string;
  containers: number;
  earnings: SailingEarnings;
}

export interface AccrualRow {
  sailingId: string;
  serviceId: string;
  serviceName: string;
  name: string;
  departureDate: string;
  stage: string;
  containers: number;
  group: AccrualGroup;
  /** The box costs estimated on it, at its departure day's ČNB rates; null while none is set. */
  estimate: EarningsAmount | null;
  /** Costs of it still without an amount (a container's ocean freight, …), once any is set: the estimate is short by them. */
  costsNotSet: number;
  /** Currencies of the estimate with no rate: their amounts are left out of it. */
  missingCurrencies: string[];
  /** The estimate's rates may still move (no fixing for the day yet). */
  ratesProvisional: boolean;
  /** What its shipments' Costs carry for the box so far: their own freight and local charges and the Master Job's shares. null when not read. */
  booked: EarningsAmount | null;
  /** The estimate less what is booked: in CZK, and in EUR where both have one; null where it cannot be said. */
  toAccrue: EarningsAmount | null;
  /** Its departure date has passed and its stage was never moved on to Departed. */
  stageBehind: boolean;
}

export interface MonthAccruals {
  /** YYYY-MM, and the days read: the first of the month to its last, or to today while it runs. */
  month: string;
  from: string;
  to: string;
  /** The month is not over: departures still to come in it are not on the list. */
  monthOpen: boolean;
  /** Every sailing that departed in it. */
  sailings: number;
  /** Of them, those whose box is booked in full: nothing to accrue. */
  bookedInFull: number;
  rows: AccrualRow[];
  /** What the rows' accruals come to, in CZK. */
  toAccrueCzk: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** The days of a month (YYYY-MM) read for its accruals, or what is wrong with it. One that has not begun is refused; the running one is read to today. */
export function accrualDays(month: string, today: string): { from: string; to: string; monthOpen: boolean } | { error: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: "Give the month as YYYY-MM, e.g. 2026-10." };
  const from = `${month}-01`;
  if (from > today) return { error: "That month has not begun yet." };
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return last > today ? { from, to: today, monthOpen: true } : { from, to: last, monthOpen: false };
}

/** The month finance closes by default: the one before `today`'s. */
export function lastMonth(today: string): string {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

const plus = (a: EarningsAmount, b: EarningsAmount): EarningsAmount => ({ czk: round2(a.czk + b.czk), eur: a.eur === null || b.eur === null ? null : round2(a.eur + b.eur) });
const minus = (a: EarningsAmount, b: EarningsAmount): EarningsAmount => ({ czk: round2(a.czk - b.czk), eur: a.eur === null || b.eur === null ? null : round2(a.eur - b.eur) });

/** One sailing's place on the list, or null when its box is booked in full. */
export function accrualRow(s: AccrualSailing): AccrualRow | null {
  const e = s.earnings;
  const estimate = e.boxCosts.set ? e.boxCosts.total : null;
  const booked = e.moneyKnown ? plus(e.totals.ownBox, e.totals.masterJob) : null;
  let group: AccrualGroup;
  let toAccrue: EarningsAmount | null = null;
  if (!estimate) group = "no_costs";
  else if (!booked) group = "not_read";
  else if (booked.czk <= 0) {
    group = "nothing_booked";
    toAccrue = estimate;
  } else if (booked.czk < estimate.czk - BOOKED_IN_FULL_CZK) {
    group = "part_booked";
    toAccrue = minus(estimate, booked);
  } else return null;
  return {
    sailingId: s.sailingId,
    serviceId: s.serviceId,
    serviceName: s.serviceName,
    name: s.name,
    departureDate: s.departureDate,
    stage: s.stage,
    containers: s.containers,
    group,
    estimate,
    costsNotSet: e.boxCosts.notSet.length,
    missingCurrencies: e.boxCosts.missingCurrencies,
    ratesProvisional: e.boxCosts.set && e.boxCosts.rateProvisional,
    booked,
    toAccrue,
    stageBehind: !stageHasLeft(s.stage),
  };
}

/** The month's list: by group as ACCRUAL_GROUP_ORDER reads, then by departure and name. */
export function monthAccruals(month: string, days: { from: string; to: string; monthOpen: boolean }, sailings: readonly AccrualSailing[]): MonthAccruals {
  const rows = sailings.flatMap((s) => accrualRow(s) ?? []);
  rows.sort((a, b) => ACCRUAL_GROUP_ORDER.indexOf(a.group) - ACCRUAL_GROUP_ORDER.indexOf(b.group) || a.departureDate.localeCompare(b.departureDate) || a.name.localeCompare(b.name));
  return {
    month,
    ...days,
    sailings: sailings.length,
    bookedInFull: sailings.length - rows.length,
    rows,
    toAccrueCzk: round2(rows.reduce((sum, r) => sum + (r.toAccrue?.czk ?? 0), 0)),
  };
}
