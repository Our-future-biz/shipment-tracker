// A cut-off on a day nobody is at the warehouse (Council Outlay 19, K15): a Saturday, a Sunday or a Czech public
// holiday. Warned of, never refused - a carrier's cut-off can be such a day - with the working day before offered:
// cargo that must be in by the cut-off is in earlier, never later. The days are the API's (lib/workingDays): the
// fixed dates of zákon 245/2000 Sb., Good Friday and Easter Monday. Pure.

import { addDays } from "@/lib/date";

const FIXED_HOLIDAYS = ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"];

/** Easter Sunday (Gregorian, anonymous algorithm). */
function easterSunday(year: number): string {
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

/** What kind of day off this is - "a Saturday", "a Sunday", "a public holiday" - or null for a working day. */
export function dayOffWord(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (Number.isNaN(weekday)) return null;
  const easter = easterSunday(Number(day.slice(0, 4)));
  if (FIXED_HOLIDAYS.includes(day.slice(5)) || day === addDays(easter, -2) || day === addDays(easter, 1)) return "a public holiday";
  return weekday === 6 ? "a Saturday" : weekday === 0 ? "a Sunday" : null;
}

/** A cut-off on a day off: what the day is, and the working day before it to move to. Null for a working day or no day. */
export function cutoffDayOff(day: string | null | undefined): { word: string; moveTo: string } | null {
  const word = day ? dayOffWord(day) : null;
  if (!day || !word) return null;
  let moveTo = addDays(day, -1);
  // Christmas with a weekend before it is five days off at most.
  for (let i = 0; i < 10 && dayOffWord(moveTo); i++) moveTo = addDays(moveTo, -1);
  return { word, moveTo };
}
