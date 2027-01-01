// The figures a Co-Loading dialog takes - containers on a sailing, the planning share, a service's
// inland weight and transit days - judged as the server judges them (lib/coLoadingSettings.ts,
// lib/coLoadingSailing.ts), with its words. A figure out of range is said to be and Save waits; it is
// never quietly changed to the nearest limit (COL-2480, COL-2595, COL-2599). Pure.

import { readAsDecimal, twoWayWeight, withThousands } from "@/lib/cargo";
import { decimalInputText, fmtMoney } from "@/lib/money";

export const CONTAINERS_MAX = 20;
export const PLANNING_PCT_MIN = 50;
export const PLANNING_PCT_MAX = 100;
export const INLAND_KG_MIN = 1000;
export const INLAND_KG_MAX = 50000;
export const SEA_DAYS_MAX = 120;
export const HUB_DAYS_MAX = 60;

/**
 * What to say of a text typed or pasted in a number field that is not one number ("80-85", "2 x 450", "450,-",
 * "1.250.000"); null for a number, or an emptied field. The field keeps the figure it read before such a text, or the
 * part of it that was a number, so it is said rather than saved unseen.
 */
export function notOneNumber(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  const read = decimalInputText(text);
  return read === "" || Number.isNaN(Number(read)) ? `"${text.length > 30 ? `${text.slice(0, 30)}…` : text}" is not one number` : null;
}

/**
 * How a box cost, a minimum earning or a figure of a booking that reads two ways ("12,500", "2.100") was read, and how to
 * type the other one, as the shipments' weights say it (lib/cargo twoWayWeight); null for a figure that reads one way
 * only. `value` is the field's own reading of the text, and `places` the decimals the field keeps: it rounds to them once
 * it is left, so 1.250 kg is 1.3 there. A field of whole numbers reads "1,250" one way. `unit` is the currency, "kg", "cbm"
 * or "". A text that is no one number says what the field holds instead.
 */
export function amountRead(what: string, typed: string, value: number | null, unit: string, places = 2): string | null {
  const inUnit = unit && ` ${unit}`;
  const unread = notOneNumber(typed);
  if (unread) {
    const holds = value === null ? "" : places === 2 ? fmtMoney(value, unit) : `${value.toLocaleString("en-US", { maximumFractionDigits: places })}${inUnit}`;
    return `${what}: ${unread}. ${value === null ? "The field stays empty" : `The field holds ${holds}`}: type ${places === 2 ? "the amount" : "it"} as one number, like ${places === 0 ? "1250" : "1250.50"}`;
  }
  const w = twoWayWeight(typed.replace(/[^\d.,]/g, "").replace(",", "."));
  if (!w || value === null) return null;
  const kept = (n: number) => Math.round((n + Number.EPSILON) * 10 ** places) / 10 ** places;
  const decimal = String(kept(Number(w.decimal)));
  // Three decimals would read as thousands again: one more digit makes them plain (twoWayWeight).
  if (value === Number(w.thousands)) return places === 0 ? null : `${what} read as ${withThousands(w.thousands)}${inUnit}. If you meant ${decimal}${inUnit}, type ${/\.\d{3}$/.test(decimal) ? `${decimal}0` : decimal}`;
  return kept(value) === Number(decimal) ? readAsDecimal(what, { ...w, decimal }, unit) : null;
}

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Why this number of containers cannot be saved, or null. An emptied field is no number: never taken as 1. */
export const containersProblem = (n: number | null): string | null =>
  n !== null && whole(n, 1, CONTAINERS_MAX) ? null : `Give the number of containers, from 1 to ${CONTAINERS_MAX}.`;

/** Why this planning share cannot be saved, or null; null while the field is empty (Save waits for a figure). */
export const planningPctProblem = (pct: number | null): string | null =>
  pct === null || whole(pct, PLANNING_PCT_MIN, PLANNING_PCT_MAX) ? null : `The planning share must be a whole number from ${PLANNING_PCT_MIN} to ${PLANNING_PCT_MAX} percent.`;

/** Why a clear screening cannot count for this many days, or null; null while the field is empty. The server's own range (api lib/coLoadingSettings). */
export const screeningDaysProblem = (days: number | null): string | null => (days === null || whole(days, 30, 365) ? null : "Give a whole number of days from 30 to 365.");

/**
 * Why the waiting lists cannot count from this day (YYYY-MM-DD; "" for none), or null. `half`: the date field holds a
 * part of a day only, which it gives as "" - never taken as "no day", which would clear the stored one.
 */
export function waitingFromProblem(day: string, today: string, half = false): string | null {
  if (half) return "The day is not complete. Finish it, or empty the whole field to count every shipment.";
  if (!day) return null;
  if (day < "2000-01-01") return "Check the year: the waiting lists can count from 01.01.2000 at the earliest.";
  return day > today ? "The day the waiting lists count from can't be in the future: no shipment would wait." : null;
}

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
