// Czech working days: Monday to Friday, except the statutory public holidays. One calendar for
// the whole API (ČNB fixings, trucking lead times). Days are YYYY-MM-DD calendar days in Prague,
// like lib/businessDate.ts; pure functions, no I/O.
//
// `extraHolidays` adds further non-working days on top of the statutory ones, e.g. the national
// CZ days a company uploaded to the holidays service.
import { addDays, businessDay, businessMinutes } from "./businessDate";

// 0 = Sunday … 6 = Saturday.
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function isWeekend(date: string): boolean {
  const d = weekday(date);
  return d === 0 || d === 6;
}

// Easter Sunday (Gregorian, anonymous algorithm).
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Czech public holidays with a fixed date (zákon 245/2000 Sb.), as MM-DD.
const FIXED_HOLIDAYS = ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"];

/** Whether a day is a Czech statutory public holiday: the fixed dates, Good Friday and Easter Monday. */
export function isCzechHoliday(date: string): boolean {
  if (FIXED_HOLIDAYS.includes(date.slice(5))) return true;
  const easter = easterSunday(Number(date.slice(0, 4)));
  return date === addDays(easter, -2) || date === addDays(easter, 1); // Good Friday, Easter Monday
}

/** The Czech statutory public holidays of a year, YYYY-MM-DD. */
export function czechHolidays(year: number): string[] {
  const easter = easterSunday(year);
  return [...FIXED_HOLIDAYS.map((md) => `${year}-${md}`), addDays(easter, -2), addDays(easter, 1)];
}

// Slovak days off by law (zákon 241/1993 Z. z.), as MM-DD. 1 September and 17 November are state
// holidays but ordinary working days (since 2024 and 2025), 28 October never was a day off. 8 May and
// 15 September were worked in 2026, as an exception for that year.
const SK_FIXED_HOLIDAYS = ["01-01", "01-06", "05-01", "05-08", "07-05", "08-29", "09-15", "11-01", "12-24", "12-25", "12-26"];
const SK_WORKED = ["2026-05-08", "2026-09-15"];

/** The Slovak statutory days off of a year, YYYY-MM-DD. */
export function slovakHolidays(year: number): string[] {
  const easter = easterSunday(year);
  return [...SK_FIXED_HOLIDAYS.map((md) => `${year}-${md}`), addDays(easter, -2), addDays(easter, 1)].filter((d) => !SK_WORKED.includes(d));
}

/** The statutory days off of a country (ISO code) from `from` to `to`; none for a country whose law is not known here. */
export function statutoryHolidays(country: string, from: string, to: string): string[] {
  const ofYear = { CZ: czechHolidays, SK: slovakHolidays }[country];
  if (!ofYear) return [];
  const out: string[] = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) out.push(...ofYear(year));
  return out.filter((d) => d >= from && d <= to).sort();
}

/**
 * Working days after `from` up to and including `to` (YYYY-MM-DD; 0 when `to` is not later):
 * how many have passed since `from`. Counted by whole weeks, then the holidays - not day by day,
 * so a span of years costs no more than one of days.
 */
export function workingDaysAfter(from: string, to: string): number {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  if (!(days > 0)) return 0;
  const weeks = Math.floor(days / 7);
  let n = weeks * 5;
  // The days after the whole weeks.
  for (let d = addDays(from, weeks * 7 + 1); d <= to; d = addDays(d, 1)) if (!isWeekend(d)) n++;
  // Holidays that fell on a weekday in between.
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    for (const h of czechHolidays(year)) if (h > from && h <= to && !isWeekend(h)) n--;
  }
  return n;
}

/** workingDaysAfter, less the `extraHolidays` that fell on a working day in between. */
export function workingDaysSince(from: string, to: string, extraHolidays: readonly string[] = []): number {
  const worked = workingDaysAfter(from, to);
  if (extraHolidays.length === 0) return worked;
  return worked - new Set(extraHolidays.filter((h) => h > from && h <= to && isWorkingDay(h))).size;
}

/** A weekday that is neither a Czech public holiday nor one of `extraHolidays`. */
export function isWorkingDay(date: string, extraHolidays: readonly string[] = []): boolean {
  return !isWeekend(date) && !isCzechHoliday(date) && !extraHolidays.includes(date);
}

/** Why a day is no working day (isWorkingDay), in a word or two; null for a working day. */
export function dayOffWord(date: string, extraHolidays: readonly string[] = []): string | null {
  if (isWeekend(date)) return weekday(date) === 6 ? "Saturday" : "Sunday";
  return isWorkingDay(date, extraHolidays) ? null : "public holiday";
}

/** The first working day after `date`. */
export function nextWorkingDay(date: string, extraHolidays: readonly string[] = []): string {
  let d = addDays(date, 1);
  while (!isWorkingDay(d, extraHolidays)) d = addDays(d, 1);
  return d;
}

/** The last working day before `date`. */
export function previousWorkingDay(date: string, extraHolidays: readonly string[] = []): string {
  let d = addDays(date, -1);
  while (!isWorkingDay(d, extraHolidays)) d = addDays(d, -1);
  return d;
}

/**
 * The day `n` working days after `date` (n ≥ 0): the n-th working day after it, whatever day
 * `date` is - Saturday + 1 is Monday, as Friday + 1 is. n = 0 is `date` itself when it is a
 * working day, else the next working day (the first day anything can be done).
 *
 * Counted from `date` itself, not from the working day a weekend rolls forward to: rolled first,
 * Saturday + 1 was Tuesday, one day past "the next working day" (nextWorkingDay), so a window of
 * "1 working day" reached further on a Saturday than the cockpit's URGENT window (n20). A caller
 * whose clock only starts on the next working day (a wait begun on a weekend) rolls `date`
 * forward itself.
 */
export function addWorkingDays(date: string, n: number, extraHolidays: readonly string[] = []): string {
  if (!Number.isInteger(n) || n < 0) throw new Error("Working days to add must be a whole number, 0 or more");
  if (n === 0) return isWorkingDay(date, extraHolidays) ? date : nextWorkingDay(date, extraHolidays);
  let d = date;
  for (let i = 0; i < n; i++) d = nextWorkingDay(d, extraHolidays);
  return d;
}

/**
 * The working day an order placed at `at` counts from. `at` is an instant, or a Prague date and
 * "HH:MM" wall-clock time. An order on a working day up to and including the `cutoff` minute
 * ("HH:MM", Prague time) starts that day; one after the cut-off, or on a non-working day, starts
 * the next working day.
 */
export function effectiveStartDate(
  at: Date | { date: string; time: string },
  cutoff: string,
  extraHolidays: readonly string[] = [],
): string {
  const date = at instanceof Date ? businessDay(at) : at.date;
  const minutes = at instanceof Date ? businessMinutes(at) : hhmmToMinutes(at.time);
  if (isWorkingDay(date, extraHolidays) && minutes <= hhmmToMinutes(cutoff)) return date;
  return nextWorkingDay(date, extraHolidays);
}

function hhmmToMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Not a time of day (HH:MM): ${time}`);
  return Number(m[1]) * 60 + Number(m[2]);
}
