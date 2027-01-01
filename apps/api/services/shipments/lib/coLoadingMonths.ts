// A Co-Loading service month by month (Owl Council 2, M4): the boxes it sailed, how full they were,
// what each box made, how many shipments were rolled and how many of the customers to tell were
// told. For managers, as every figure of Earnings. Live figures, worked out as the trend works them
// out (lib/coLoadingServiceMoney): a profit is known only where the sailing's figures are complete.
// The council's word: read it only once eight real sailings have left - before that the page says
// so beside the figures. Pure.

import type { SailingEarnings } from "../interfaces/interfaces";
import { onSailing, countedProfit } from "./coLoadingEarnings";
import { stageHasLeft } from "./coLoadingSailing";

/** How many months the view looks back over, this one included. */
export const MONTHS_SHOWN = 12;
/** How many sailings must have left before the view says anything about the service. */
export const ENOUGH_SAILINGS = 8;

/** A sailing has left: by its stage, or by a departure date before today. As the trend reads it. */
export const sailingHasLeft = (s: { stage: string; departureDate: string | null }, today: string): boolean => stageHasLeft(s.stage) || (s.departureDate !== null && s.departureDate < today);

/**
 * The day (YYYY-MM-DD) a sailing that has left is ordered by: its departure date; without one - set to Departed before
 * the day was asked for - its cut-off, else the day it was made, so it does not count as the oldest of all.
 */
export const leftDay = (s: { departureDate: string | null; cutoffDate?: string | null; createdAt?: Date }): string => s.departureDate ?? s.cutoffDate ?? s.createdAt?.toISOString().slice(0, 10) ?? "";

/**
 * A box that most likely never sailed (Test Council S2-07): no shipment counted on it, and its stage
 * never set to Departed - a blank sailing whose vessel was cancelled and whose shipments were all
 * rolled on, kept with its box costs. A box that did sail empty is set to Departed, and counts.
 */
export const boxNeverSailed = (stage: string, countedShipments: number): boolean => !stageHasLeft(stage) && countedShipments === 0;

/** "2026-11" for a YYYY-MM-DD day. */
export const monthOf = (day: string): string => day.slice(0, 7);

/** The first month the view shows: MONTHS_SHOWN months back from `today`'s, counting it. */
export function firstMonthShown(today: string): string {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const back = new Date(Date.UTC(y, m - 1 - (MONTHS_SHOWN - 1), 1));
  return back.toISOString().slice(0, 7);
}

/** The sailings the view reads the money of: those that have left with a departure date in the months shown. Chosen before any money is worked out. */
export function monthSailings<T extends { stage: string; departureDate: string | null }>(sailings: readonly T[], today: string): T[] {
  const first = firstMonthShown(today);
  return sailings.filter((s) => sailingHasLeft(s, today) && s.departureDate !== null && monthOf(s.departureDate) >= first);
}

export interface MonthSailing {
  sailingId: string;
  departureDate: string | null;
  stage: string;
  /** Its containers: the boxes it sailed. */
  containers: number;
  /** How full its box is, in %; null without a capacity. */
  fullPct: number | null;
  earnings: SailingEarnings;
  /** Its shipments that sailed, and those rolled on from it to a later sailing, and of each how many customers were told. */
  sailed: number;
  sailedTold: number;
  rolled: number;
  rolledTold: number;
}

export interface ServiceMonth {
  /** YYYY-MM. */
  month: string;
  sailings: number;
  boxes: number;
  /** The average of its sailings' fill, whole %; null when none has a capacity. */
  averageFillPct: number | null;
  /** What its sailings made together, in EUR, and per box; null unless every sailing's profit is known. */
  profitEur: number | null;
  profitPerBoxEur: number | null;
  /** How many of its sailings have a known profit, and of them how many at the invoices of all their box costs. */
  profitKnown: number;
  atInvoiced: number;
  sailed: number;
  rolled: number;
  /** Customers to tell (of the shipments that sailed and those rolled), and how many were told. */
  toTell: number;
  told: number;
}

export interface ServiceMonths {
  /** The newest month first; a month with no sailing is left out. */
  months: ServiceMonth[];
  /** All the service's sailings that have left, ever: the view is read only from ENOUGH_SAILINGS on. */
  sailingsLeft: number;
  enough: boolean;
  /** Sailings that left by their stage with no departure date: in no month. */
  noDate: number;
  /** Sailings of the months shown that most likely never sailed (boxNeverSailed): in no month and not counted as left (Test Council S2-07). */
  notSailed: number;
}

const round = (v: number, decimals: number) => Math.round(v * 10 ** decimals) / 10 ** decimals;

/** A sailing's profit as the trend counts it: known only with its figures complete, and in EUR - at its invoices once all its box costs are invoiced (Council Outlay 19, F4). */
export function knownProfitEur(sailingId: string, earnings: SailingEarnings): number | null {
  return countedProfit(sailingId, earnings)?.eur ?? null;
}

/**
 * The service's months. `sailings` are those chosen by monthSailings, with their money; `left` is
 * every sailing of the service, to count how many have left and how many have no date - with, for one
 * left by its date and not by its stage, its counted shipments (`countedShipments`). A box that most
 * likely never sailed is in no month - not a box sailed at a loss of its box costs - and is not counted
 * as left (Test Council S2-07), wherever it lies: the "eight have left" threshold and the months shown
 * leave out the same boxes. `notSailed` counts those of the months shown.
 */
export function serviceMonths(sailings: readonly MonthSailing[], left: readonly { stage: string; departureDate: string | null; countedShipments?: number }[], today: string): ServiceMonths {
  const notSailed = sailings.filter((s) => boxNeverSailed(s.stage, onSailing(s.earnings))).length;
  const byMonth = new Map<string, MonthSailing[]>();
  for (const s of sailings) {
    if (boxNeverSailed(s.stage, onSailing(s.earnings))) continue;
    if (!s.departureDate) continue;
    const month = monthOf(s.departureDate);
    byMonth.set(month, [...(byMonth.get(month) ?? []), s]);
  }
  const months = [...byMonth.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, list]): ServiceMonth => {
      const boxes = list.reduce((n, s) => n + s.containers, 0);
      const fills = list.flatMap((s) => (s.fullPct === null ? [] : [s.fullPct]));
      const profits = list.flatMap((s) => {
        const p = knownProfitEur(s.sailingId, s.earnings);
        return p === null ? [] : [p];
      });
      const all = profits.length === list.length;
      const profitEur = all ? round(profits.reduce((a, b) => a + b, 0), 2) : null;
      return {
        month,
        sailings: list.length,
        boxes,
        averageFillPct: fills.length === 0 ? null : round(fills.reduce((a, b) => a + b, 0) / fills.length, 0),
        profitEur,
        profitPerBoxEur: profitEur !== null && boxes > 0 ? round(profitEur / boxes, 2) : null,
        profitKnown: profits.length,
        atInvoiced: list.filter((s) => countedProfit(s.sailingId, s.earnings)?.atInvoiced).length,
        sailed: list.reduce((n, s) => n + s.sailed, 0),
        rolled: list.reduce((n, s) => n + s.rolled, 0),
        toTell: list.reduce((n, s) => n + s.sailed + s.rolled, 0),
        told: list.reduce((n, s) => n + s.sailedTold + s.rolledTold, 0),
      };
    });
  const hasLeft = left.filter((s) => sailingHasLeft(s, today));
  const sailingsLeft = hasLeft.filter((s) => s.countedShipments === undefined || !boxNeverSailed(s.stage, s.countedShipments)).length;
  return { months, sailingsLeft, enough: sailingsLeft >= ENOUGH_SAILINGS, noDate: hasLeft.filter((s) => s.departureDate === null).length, notSailed };
}
