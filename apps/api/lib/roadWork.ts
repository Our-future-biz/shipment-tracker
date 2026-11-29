import { businessDay, businessMinutes } from "./businessDate";
import { nextWorkingDay } from "./workingDays";

// The road worklist's day rules (Owl Council 3, R3 · M7): one rule set for Trucking's worklist and
// bell and for Shipments → Managers, counted by working day - on a Friday "the next working day" is
// Monday, so Monday's pick-ups are seen on Friday. Pure: the caller passes the company's own days
// off (lib/workingDays already knows the weekends and the statutory holidays).

/** From this Prague time the day before, a pick-up the haulier has not confirmed is chased. */
export const HAULIER_NOT_CONFIRMED_FROM = "14:00";

/** A pick-up with no window and no time: no pick-up stamped by this Prague time on the day is a no-show. */
export const NO_SHOW_BY_DEFAULT = "16:00";

/** A pick-up time with no window: the truck is given this long before no pick-up counts as a no-show. */
export const NO_SHOW_AFTER_PICKUP_TIME_MINUTES = 120;

export interface RoadDay {
  /** Prague day */
  today: string;
  /** The first working day after today (the company's days off skipped) */
  nextWorkingDay: string;
  /** Minutes since midnight on Prague's clock */
  minutes: number;
  /**
   * Whether today is a working day; left out = not said, and the 14:00 rule holds on any day, as
   * before. False (a weekend, a holiday): the next working day's pick-ups are chased all day (Test
   * Council S8-06). Trucking says it; Shipments → Managers' own rule for jobs without Trucking does not.
   */
  workingDay?: boolean;
}

/** Whether `day` is a working day (no weekend, no statutory holiday, none of the company's days off). */
export const isWorkingDay = (day: string, holidays: readonly string[] = []): boolean => {
  const before = new Date(`${day}T12:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  return nextWorkingDay(before.toISOString().slice(0, 10), holidays) === day;
};

export function roadDay(now: Date, holidays: readonly string[] = []): RoadDay {
  const today = businessDay(now);
  return { today, nextWorkingDay: nextWorkingDay(today, holidays), minutes: businessMinutes(now) };
}

const minutesOf = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Where a pick-up day stands: passed, today, or "next" - after today up to the next working day
 * (a Friday sees Saturday to Monday); null when it is further off.
 */
export function pickupWhen(pickup: string, day: Pick<RoadDay, "today" | "nextWorkingDay">): "passed" | "today" | "next" | null {
  if (pickup < day.today) return "passed";
  if (pickup === day.today) return "today";
  return pickup <= day.nextWorkingDay ? "next" : null;
}

/**
 * A pick-up the haulier has not confirmed: URGENT on its day, ATTENTION for the next working day
 * from 14:00; null otherwise. A day already passed is the "passed, not picked up" rule's, not this.
 * On a day off the morning is nobody's: Monday's pick-up, chased on Friday afternoon, went off the
 * list every Saturday and Sunday morning until 14:00 (Test Council S8-06) - there it is chased all day.
 */
export function chaseNotConfirmed(pickup: string, day: RoadDay): "urgent" | "attention" | null {
  const when = pickupWhen(pickup, day);
  if (when === "today") return "urgent";
  if (when === "next" && (day.workingDay === false || day.minutes >= minutesOf(HAULIER_NOT_CONFIRMED_FROM)!)) return "attention";
  return null;
}

/** The last minute of a Prague day (23:59). */
const LAST_MINUTE = 23 * 60 + 59;

/**
 * The Prague minute from which no pick-up stamped on the pick-up day is a no-show: the end of the
 * loading window, else the pick-up time and two hours, else 16:00. A window that ends at midnight
 * ends with the day before, as the printed order reads it (lib/truckingDocs printedUnloadBy), and one
 * that ends on a day after `pickupDay` leaves the whole pick-up day: either counts from 23:59. Read
 * as the clock time alone, a window to 24:00 (stored as 00:00 of the next day) said "no pick-up
 * stamped by 00:00 today" from the first minute of the pick-up day.
 */
export function noShowFrom(windowTo: string | null | undefined, pickupTime: string | null | undefined, pickupDay?: string): number {
  const end = windowTo ? windowEnd(windowTo) : null;
  if (end) return end.minutes === 0 || (pickupDay && end.day && end.day > pickupDay) ? LAST_MINUTE : Math.min(end.minutes, LAST_MINUTE);
  const at = pickupTime ? minutesOf(pickupTime) : null;
  if (at !== null) return Math.min(at + NO_SHOW_AFTER_PICKUP_TIME_MINUTES, LAST_MINUTE);
  return minutesOf(NO_SHOW_BY_DEFAULT)!;
}

/**
 * A window's end on Prague's clock, with its Prague day when it has one: an instant (Z or an offset) is
 * turned to Prague, a wall-clock "2026-12-01T12:00" or "12:00" read as it is.
 */
function windowEnd(v: string): { day: string | null; minutes: number } | null {
  if (/(Z|[+-]\d\d:?\d\d)$/.test(v)) {
    const at = new Date(v);
    return Number.isNaN(at.getTime()) ? null : { day: businessDay(at), minutes: businessMinutes(at) };
  }
  const t = v.indexOf("T");
  const minutes = minutesOf(t >= 0 ? v.slice(t + 1) : v);
  if (minutes === null) return null;
  const day = t >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, t)) ? v.slice(0, t) : null;
  // "24:00" is the end of its own day, as 00:00 of the next is.
  return minutes >= 24 * 60 ? { day, minutes: 0 } : { day, minutes };
}

/** "16:00" from minutes since midnight. */
export const clockText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * Late: the promised day has passed and it is not delivered - it stays on the list after midnight;
 * on the promised day itself once the Express hour has passed (`promisedTime`, `minutes` = Prague
 * clock now; Owl Council 3, R5 · S2).
 */
export function isLate(promisedDate: string | null, delivered: boolean, today: string, promisedTime: string | null = null, minutes: number | null = null): boolean {
  if (!promisedDate || delivered) return false;
  if (promisedDate < today) return true;
  if (promisedDate !== today || !promisedTime || minutes === null) return false;
  const by = minutesOf(promisedTime);
  return by !== null && minutes > by;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon 30.11." */
export function weekdayDate(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
}
