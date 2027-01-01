// Co-Loading's figures a manager sets (Council Outlay 12, D3 and D5): the share of a box's
// inside volume planned with, for the whole company, and - per service - a lower cargo weight for
// the inland leg between the port and the hub. Pure.

import { PLANNING_VOLUME_SHARE } from "../../../lib/containerCapacity";
import { SCREENING_VALID_DAYS } from "../../../lib/screening";
import { isWorkingDay, nextWorkingDay } from "../../../lib/workingDays";

/** The planning share a company starts with, in whole percent. */
export const DEFAULT_PLANNING_VOLUME_PCT = Math.round(PLANNING_VOLUME_SHARE * 100);
export const PLANNING_VOLUME_PCT_MIN = 50;
export const PLANNING_VOLUME_PCT_MAX = 100;

/** Why this planning share cannot be saved, as a sentence; null when it can. */
export const planningPctProblem = (pct: number): string | null =>
  Number.isInteger(pct) && pct >= PLANNING_VOLUME_PCT_MIN && pct <= PLANNING_VOLUME_PCT_MAX
    ? null
    : `The planning share must be a whole number from ${PLANNING_VOLUME_PCT_MIN} to ${PLANNING_VOLUME_PCT_MAX} percent.`;

export const INLAND_WEIGHT_MIN_KG = 1000;
export const INLAND_WEIGHT_MAX_KG = 50000;

/** The most characters of where cargo is delivered to. */
export const DELIVER_TO_MAX = 500;
/** "Deliver cargo to" as it is kept: no spaces at the ends of its lines, and no empty line at either end. */
export const cleanDeliverTo = (text: string): string => text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).join("\n").trim();
export const deliverToProblem = (text: string): string | null => (text.length > DELIVER_TO_MAX ? `Keep "Deliver cargo to" to ${DELIVER_TO_MAX} characters.` : null);

/** Why this inland weight cannot be saved, as a sentence; null when it can. null (no inland limit) always can. */
export const inlandWeightProblem = (kg: number | null): string | null =>
  kg === null || (Number.isInteger(kg) && kg >= INLAND_WEIGHT_MIN_KG && kg <= INLAND_WEIGHT_MAX_KG)
    ? null
    : `The inland weight must be a whole number of kg from ${INLAND_WEIGHT_MIN_KG.toLocaleString("en-US")} to ${INLAND_WEIGHT_MAX_KG.toLocaleString("en-US")}, or left empty for none.`;

/** The fewest and the most days a clear sanctions screening can count for in Co-Loading (Council Outlay 19, C8). */
export const SCREENING_DAYS_MIN = 30;
export const SCREENING_DAYS_MAX = SCREENING_VALID_DAYS;
export const screeningDaysProblem = (days: number): string | null =>
  Number.isInteger(days) && days >= SCREENING_DAYS_MIN && days <= SCREENING_DAYS_MAX ? null : `A clear screening must count for a whole number of days from ${SCREENING_DAYS_MIN} to ${SCREENING_DAYS_MAX}.`;

/** The earliest day the waiting lists can count from: an earlier one is a year typed short ("26" is the year 0026). */
export const WAITING_FROM_MIN = "2000-01-01";

/** Why the waiting lists cannot count from this day (YYYY-MM-DD), as a sentence; null when they can. A day still to come would empty them all. */
export function waitingFromProblem(day: string, today: string): string | null {
  if (day < WAITING_FROM_MIN) return "Check the year: the waiting lists can count from 01.01.2000 at the earliest.";
  return day > today ? "The day the waiting lists count from can't be in the future: no shipment would wait." : null;
}

// ---- transit days (Owl Council 2, S7) --------------------------------------------------------------
// A sailing had no arrival: sales could promise a cut-off and a departure, never an arrival. The
// service's transit days give each sailing an ETA at the port of discharge and an "available at hub"
// date. Estimates from the service, not the carrier's ETA.

export const MAX_TRANSIT_DAYS = 120;
export const MAX_HUB_DAYS = 60;

/** Why these days are not taken, or null. Null for either means "not known". */
export function transitProblem(transitDays: number | null, hubDays: number | null): string | null {
  const bad = (n: number | null, max: number) => n !== null && (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max);
  if (bad(transitDays, MAX_TRANSIT_DAYS)) return `Days at sea must be a whole number from 0 to ${MAX_TRANSIT_DAYS}`;
  if (bad(hubDays, MAX_HUB_DAYS)) return `Days to the hub must be a whole number from 0 to ${MAX_HUB_DAYS}`;
  if (transitDays === null && hubDays !== null) return "Give the days at sea first: the days to the hub count from the arrival";
  return null;
}

const addDaysTo = (ymd: string, n: number): string => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The day cargo that reaches the port of discharge on `etaPort` is available at the hub: `hubDays`
 * calendar days later, as every service's figure has always meant, moved on to the next Czech working
 * day when that falls on a weekend or a public holiday such as Christmas Eve (Test Council S2-09,
 * lib/workingDays): the hub day goes to customers on the schedule, who book a truck for it. Moved, not
 * counted in working days, so a service's days mean what the managers typed them as (Review money
 * minor 7): an ETA on a Thursday and 3 days is the Sunday, so the Monday.
 */
export function hubDayOf(etaPort: string, hubDays: number): string {
  const day = addDaysTo(etaPort, hubDays);
  return isWorkingDay(day) ? day : nextWorkingDay(day);
}

/**
 * A sailing's estimated arrival at the port of discharge and the day its cargo is available at the
 * hub (hubDayOf); null where not known. A vessel sails every day, so the days at sea are calendar
 * days and the ETA at the port may be any day.
 */
export function arrivalOf(departureDate: string | null | undefined, transit: { transitDays: number | null; hubDays: number | null } | null | undefined): { etaPort: string | null; availableAtHub: string | null } {
  // A service read before its transit days were kept has none (left out, not 0).
  const days = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!departureDate || !/^\d{4}-\d{2}-\d{2}$/.test(departureDate) || !transit || !days(transit.transitDays)) return { etaPort: null, availableAtHub: null };
  const etaPort = addDaysTo(departureDate, transit.transitDays);
  return { etaPort, availableAtHub: days(transit.hubDays) ? hubDayOf(etaPort, transit.hubDays) : null };
}
