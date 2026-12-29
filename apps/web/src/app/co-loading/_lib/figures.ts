// The figures a Co-Loading dialog takes - containers on a sailing, the planning share, a service's
// inland weight and transit days - judged as the server judges them (lib/coLoadingSettings.ts,
// lib/coLoadingSailing.ts), with its words. A figure out of range is said to be and Save waits; it is
// never quietly changed to the nearest limit (COL-2480, COL-2595, COL-2599). Pure.

import { readAsDecimal, twoWayWeight, withThousands } from "@/lib/cargo";

export const CONTAINERS_MAX = 20;
export const PLANNING_PCT_MIN = 50;
export const PLANNING_PCT_MAX = 100;
export const INLAND_KG_MIN = 1000;
export const INLAND_KG_MAX = 50000;
export const SEA_DAYS_MAX = 120;
export const HUB_DAYS_MAX = 60;

/**
 * How a box cost or a minimum earning that reads two ways ("12,500", "2.100") was read, and how to type the other one,
 * as the shipments' weights say it (lib/cargo twoWayWeight); null for a figure that reads one way only. `value` is the
 * field's own reading of the text; amounts keep two decimals.
 */
export function amountRead(what: string, typed: string, value: number | null, currency: string): string | null {
  const w = twoWayWeight(typed.replace(/[^\d.,]/g, "").replace(",", "."));
  if (!w || value === null) return null;
  const cents = (n: number) => Math.round(n * 100) / 100;
  const decimal = cents(Number(w.decimal));
  if (value === Number(w.thousands)) return `${what} read as ${withThousands(w.thousands)} ${currency}. If you meant ${decimal} ${currency}, type ${decimal}`;
  return cents(value) === decimal ? readAsDecimal(what, { ...w, decimal: String(decimal) }, currency) : null;
}

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Why this number of containers cannot be saved, or null. An emptied field is no number: never taken as 1. */
export const containersProblem = (n: number | null): string | null =>
  n !== null && whole(n, 1, CONTAINERS_MAX) ? null : `Give the number of containers, from 1 to ${CONTAINERS_MAX}.`;

/** Why this planning share cannot be saved, or null; null while the field is empty (Save waits for a figure). */
export const planningPctProblem = (pct: number | null): string | null =>
  pct === null || whole(pct, PLANNING_PCT_MIN, PLANNING_PCT_MAX) ? null : `The planning share must be a whole number from ${PLANNING_PCT_MIN} to ${PLANNING_PCT_MAX} percent.`;

/** Why this inland weight cannot be saved, or null. Empty is no inland limit, which always can. */
export const inlandWeightProblem = (kg: number | null): string | null =>
  kg === null || whole(kg, INLAND_KG_MIN, INLAND_KG_MAX)
    ? null
    : `The inland weight must be a whole number of kg from ${INLAND_KG_MIN.toLocaleString("en-US")} to ${INLAND_KG_MAX.toLocaleString("en-US")}, or left empty for none.`;

/** Why these transit days cannot be saved, or null. Empty is "not known". */
export function transitProblem(sea: number | null, hub: number | null): string | null {
  if (sea !== null && !whole(sea, 0, SEA_DAYS_MAX)) return `Days at sea must be a whole number from 0 to ${SEA_DAYS_MAX}.`;
  if (hub !== null && !whole(hub, 0, HUB_DAYS_MAX)) return `Days to the hub must be a whole number from 0 to ${HUB_DAYS_MAX}.`;
  return null;
}

/**
 * The transit days as the dialog shows and saves them: with Days at sea empty, Days to the hub is empty too - it
 * counts from the arrival, and its field is greyed out then, so a figure left in it could be neither seen nor
 * changed (COL-1893). The dialog keeps the hub days typed last, so they are back once there are days at sea again.
 */
export const afterSeaDays = (sea: number | null, hub: number | null): { sea: number | null; hub: number | null } => ({ sea, hub: sea === null ? null : hub });
