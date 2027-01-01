// A Co-Loading service's own money settings and its trend (Council Outlay 14, B4 and B5).
// B4: the box costs a new sailing of the service starts with, and the least a shipment should earn
// per W/M before the box - a mark on the rows below it, never a refusal (D14). B5: the last sailings
// that left, with how full each was, what it made and whether it covered its box. For managers only,
// as every figure of Earnings. Pure.

import type { EarningsRow, SailingEarnings, ServiceMoney, ServiceTrend, TrendSailing } from "../interfaces/interfaces";
import { checkBoxCosts, type BoxCostLineInput } from "./coLoadingBoxCosts";
import type { BoxCostKind } from "../interfaces/interfaces";
import { onSailing, countedProfit, sailingProfit } from "./coLoadingEarnings";
import { stageHasLeft } from "./coLoadingSailing";
import { boxNeverSailed, leftDay } from "./coLoadingMonths";

const MAX_FLOOR = 99_999.99;

export interface ServiceMoneyInput {
  /** One container's Origin Costs, Ocean Freight and Destination Costs; null or all without an amount and a note for none. */
  defaultBoxCosts: BoxCostLineInput[] | null;
  /** In EUR per W/M; null for none. */
  minEarningPerWm: number | null;
}

export interface ServiceMoneyClean {
  defaultBoxCosts: (BoxCostLineInput & { kind: BoxCostKind })[] | null;
  minEarningPerWm: number | null;
}

/** A stored service's money settings as they are read. */
export const moneyOfRow = (r: {
  defaultBoxCosts?: { kind: string; amount: number | null; currency: string; note: string }[] | null;
  minEarningPerWm?: string | null;
  moneyUpdatedByName?: string | null;
  moneyUpdatedAt?: Date | null;
}): ServiceMoney => ({
  defaultBoxCosts: r.defaultBoxCosts && r.defaultBoxCosts.length > 0 ? (r.defaultBoxCosts as ServiceMoney["defaultBoxCosts"]) : null,
  minEarningPerWm: r.minEarningPerWm == null ? null : Number(r.minEarningPerWm),
  updatedByName: r.moneyUpdatedByName ?? "",
  updatedAt: r.moneyUpdatedAt ? r.moneyUpdatedAt.toISOString() : null,
});

/** The settings as they are stored, or what is wrong with them in words. Defaults with no amount and no note at all are stored as none. */
export function cleanServiceMoney(input: ServiceMoneyInput): { money: ServiceMoneyClean } | { error: string } {
  let defaults: ServiceMoneyClean["defaultBoxCosts"] = null;
  if (input.defaultBoxCosts && input.defaultBoxCosts.length > 0) {
    const checked = checkBoxCosts(1, 1, input.defaultBoxCosts);
    if ("error" in checked) return { error: checked.error };
    defaults = checked.lines.some((l) => l.amount !== null || l.note !== "") ? checked.lines : null;
  }
  const floor = input.minEarningPerWm;
  if (floor !== null) {
    if (typeof floor !== "number" || !Number.isFinite(floor) || floor <= 0) return { error: "The minimum earning per W/M must be more than 0, or left empty for none." };
    if (floor > MAX_FLOOR) return { error: "The minimum earning per W/M is too large." };
    if (Math.abs(floor * 100 - Math.round(floor * 100)) > 1e-6) return { error: "Give the minimum earning per W/M with at most two decimals." };
  }
  return { money: { defaultBoxCosts: defaults, minEarningPerWm: floor === null ? null : Math.round(floor * 100) / 100 } };
}

/**
 * What a row earns per W/M before the box, in EUR; null where that cannot be said: it is not
 * counted or was not in the box (Short-shipped), its money or its EUR value is not known, an amount of it is left out (a currency with no
 * rate), it is not priced yet (no selling lines), or it has no W/M. Such a row would read as earning
 * too little, and take a mark it may not deserve.
 */
export function earnedPerWmEur(row: Pick<EarningsRow, "counted" | "leftBehind" | "moneyKnown" | "freightTons" | "beforeBox" | "missingCurrencies" | "noSelling">): number | null {
  if (!row.counted || row.leftBehind || !row.moneyKnown || row.noSelling || row.missingCurrencies.length > 0 || !(row.freightTons > 0) || row.beforeBox.eur === null) return null;
  return Math.round((row.beforeBox.eur / row.freightTons) * 100) / 100;
}

/** The sailing's earnings with the service's minimum on them: each row that earns less per W/M is marked. Without a minimum, as they are. */
export function withFloor(earnings: SailingEarnings, minEarningPerWm: number | null): SailingEarnings {
  if (minEarningPerWm === null) return { ...earnings, minEarningPerWm: null, belowFloor: 0 };
  const rows = earnings.rows.map((row) => {
    const perWm = earnedPerWmEur(row);
    return perWm !== null && perWm < minEarningPerWm ? { ...row, belowFloor: true } : row;
  });
  return { ...earnings, rows, minEarningPerWm, belowFloor: rows.filter((r) => r.belowFloor).length };
}

/** The most sailings a trend looks back over. */
export const TREND_SAILINGS = 8;

export interface TrendInput {
  sailingId: string;
  name: string;
  departureDate: string | null;
  /** What one with no departure date is ordered by (lib/coLoadingMonths leftDay). */
  cutoffDate?: string | null;
  stage: string;
  createdAt: Date;
  /** How full the box is, in %; null where it has no capacity. */
  fullPct: number | null;
  earnings: SailingEarnings;
}

const average = (values: number[], decimals: number): number | null => (values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10 ** decimals) / 10 ** decimals);

/**
 * The sailings a trend looks at: the last TREND_SAILINGS that have left - by their stage, or a
 * departure date before `today` - the oldest first, one with no date by its leftDay. Chosen before any money is worked out, so a
 * service with years of sailings reads the earnings of eight. A box that most likely never sailed
 * (boxNeverSailed, by `countedOf`: its counted shipments, null where not known) is left out BEFORE the
 * eight are picked, so eight show when eight sailed (Review money minor 6); `notSailed` counts those
 * left out on the way to them.
 */
export function trendSailings<T extends { departureDate: string | null; cutoffDate?: string | null; stage: string; createdAt: Date }>(
  sailings: readonly T[],
  today: string,
  countedOf: (s: T) => number | null | undefined = () => null,
  most = TREND_SAILINGS,
): { chosen: T[]; notSailed: number } {
  const left = sailings
    .filter((s) => stageHasLeft(s.stage) || (s.departureDate !== null && s.departureDate < today))
    .sort((a, b) => leftDay(b).localeCompare(leftDay(a)) || b.createdAt.getTime() - a.createdAt.getTime());
  const chosen: T[] = [];
  let notSailed = 0;
  for (const s of left) {
    if (chosen.length === most) break;
    const counted = countedOf(s);
    if (counted != null && boxNeverSailed(s.stage, counted)) notSailed++;
    else chosen.push(s);
  }
  return { chosen: chosen.reverse(), notSailed };
}

/**
 * The service's trend: its last sailings that have left (trendSailings), each with how it stands
 * against the one before, and what they come to together. A figure that is not known is left out of
 * its average and counted as not known, never as 0: a profit is known only where the list of
 * sailings shows it complete (lib/coLoadingEarnings sailingProfit) - its money read, no amount left
 * out, every container's box costs set and every loaded shipment priced - and in EUR. So is whether
 * it covered its box: not judged while a container has no box costs. A profit valued at a rate that
 * may still move (provisional) counts: it is the figure the list shows, with its mark. `leftOut`:
 * the boxes that never sailed left out already, as `sailings` were picked (trendSailings).
 */
export function serviceTrend(sailings: readonly TrendInput[], today: string, leftOut = 0): ServiceTrend {
  // A box that most likely never sailed (its date passed, nothing counted in it, never set to Departed) is no loss of
  // the service: it is left out and counted, as the month view leaves it out (Test Council S2-07) - before the last
  // eight are picked, so eight show when eight sailed (Review money minor 6).
  const { chosen, notSailed } = trendSailings(sailings, today, (s) => onSailing(s.earnings));
  const rows: TrendSailing[] = chosen.map((s) => {
    const e = s.earnings;
    const shown = sailingProfit(s.sailingId, e);
    const counted = countedProfit(s.sailingId, e);
    return {
      sailingId: s.sailingId,
      name: s.name,
      departureDate: s.departureDate,
      fullPct: s.fullPct,
      profitEur: counted?.eur ?? null,
      ...(counted?.atInvoiced ? { atInvoiced: true } : {}),
      marginPct: counted?.marginPct ?? null,
      // At its invoices, the box is covered when its profit says so: the break-even is the estimate's.
      belowBreakEven: counted?.atInvoiced && counted.eur !== null ? counted.eur < 0 : e.breakEven && shown.boxCostsComplete ? !e.breakEven.reached : null,
    };
  });
  const profits = rows.flatMap((r) => (r.profitEur === null ? [] : [r.profitEur]));
  const judged = rows.filter((r) => r.belowBreakEven !== null);
  return {
    sailings: rows,
    averageFillPct: average(rows.flatMap((r) => (r.fullPct === null ? [] : [r.fullPct])), 0),
    averageProfitEur: average(profits, 2),
    profitKnown: profits.length,
    belowBreakEven: judged.filter((r) => r.belowBreakEven).length,
    breakEvenKnown: judged.length,
    notSailed: leftOut + notSailed,
  };
}
