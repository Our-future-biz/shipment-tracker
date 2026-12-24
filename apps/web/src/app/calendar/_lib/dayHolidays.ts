import { byName, occurrences, rowCountry, type HolidayItem, type Occurrence } from "../public-holidays/_lib/holidays";
import { czechHolidays, holidayKey } from "./calendar";

// What the year calendar shows on a day: every country's holiday, so users see where to expect one
// (owner, 17 Nov 2026). The Czech national holidays are worked out here (lib calendar); the other
// countries' - national and regional - come from the company's World Holidays list (Calendar →
// Public Holidays). A Czech row in that list on a day the Czech calendar already has is not shown twice.

export const CZECH = { code: "CZ", name: "Czech Republic" } as const;

export interface DayHoliday {
  countryCode: string;
  country: string;
  name: string;
  kind: "National" | "Regional";
  /** The regions of a regional holiday, as the list gives them */
  regions: string;
}

/** A country's flag from its two-letter code ("" for anything else). */
export function flagOf(code: string): string {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return "";
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

const isCzech = (code: string) => code.trim().toUpperCase() === CZECH.code;

/**
 * The holidays of each day of `year`, keyed as lib calendar's holidayKey (y-m-d, m 1-based): the
 * Czech ones first, then the list's by country. A holiday of several days is on each of them; only
 * the days in `year` are kept.
 */
export function yearHolidays(year: number, items: HolidayItem[]): Map<string, DayHoliday[]> {
  const days = new Map<string, DayHoliday[]>();
  const add = (k: string, h: DayHoliday) => days.set(k, [...(days.get(k) ?? []), h]);

  // By law: a listed Czech day on one of these is not shown twice. Two listed on another day both are.
  const statutory = czechHolidays(year);
  for (const [k, name] of statutory) add(k, { countryCode: CZECH.code, country: CZECH.name, name, kind: "National", regions: "" });

  for (const o of occurrences(items)) {
    const from = new Date(`${o.start}T00:00:00`);
    const to = new Date(`${o.end || o.start}T00:00:00`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) continue;
    // Only the days in `year` are walked, so a typo end date years away costs nothing.
    const first = new Date(year, 0, 1);
    const last = new Date(year, 11, 31);
    const end = to > last ? last : to;
    for (let d = new Date(from < first ? first : from); d <= end; d.setDate(d.getDate() + 1)) {
      const k = holidayKey(year, d.getMonth(), d.getDate());
      // The Czech calendar names the national holiday already.
      if (isCzech(o.countryCode) && o.kind === "National" && statutory.has(k)) continue;
      add(k, { countryCode: o.countryCode.trim().toUpperCase(), country: o.country, name: o.name, kind: o.kind, regions: o.regions });
    }
  }

  for (const [k, list] of days) {
    days.set(
      k,
      [...list].sort((a, b) => Number(isCzech(b.countryCode)) - Number(isCzech(a.countryCode)) || byName(a.country, b.country) || byName(a.name, b.name)),
    );
  }
  return days;
}

/** Whether the day is a Czech public holiday (shown red, as weekends). */
export const isCzechHoliday = (list: readonly DayHoliday[] | undefined) => !!list?.some((h) => isCzech(h.countryCode) && h.kind === "National");

/**
 * The day's holidays in the countries chosen - every country's for null, none besides the Czech
 * Republic's for [] (_lib/countryChoice chosenCountries, mock council R21); the Czech ones always.
 */
export function shownHolidays(list: readonly DayHoliday[] | undefined, countries: readonly string[] | null): DayHoliday[] {
  if (!list) return [];
  if (countries === null) return [...list];
  return list.filter((h) => isCzech(h.countryCode) || countries.includes(h.country));
}

/**
 * The countries the calendar shows for a user who has picked none: the company's own countries
 * (Settings → Countries) as the list names them, else Germany - beside the Czech Republic, always
 * shown. "All" put a dot on almost every day and a hover list taller than the screen (user council M19).
 */
export function defaultCountries(companyCodes: readonly string[], items: HolidayItem[]): string[] {
  const named = (codes: readonly string[]) => {
    const wanted = new Set(codes.map((c) => c.trim().toUpperCase()).filter((c) => c && c !== CZECH.code));
    return [...new Set(items.filter((h) => wanted.has(h.knownCode)).map(rowCountry).filter(Boolean))].sort(byName);
  };
  const company = named(companyCodes);
  if (company.length) return company;
  const germany = named(["DE"]);
  // Not on the list either: a name that matches nothing, so only the Czech holidays show rather than all.
  return germany.length ? germany : ["Germany"];
}

/** What a screen reader says of a day with holidays: "24 December: Czech Republic, Christmas Eve; …". */
export const dayLabel = (day: string, list: readonly DayHoliday[]) =>
  `${day}: ${list.map((h) => `${h.country}, ${h.name}${h.kind === "Regional" ? ` (regional${h.regions ? `: ${h.regions}` : ""})` : ""}`).join("; ")}`;

/** The countries of the list, for the filter (the Czech Republic is always shown, so not offered). */
export function listCountries(items: HolidayItem[]): string[] {
  return [...new Set(items.filter((h) => !isCzech(h.knownCode)).map(rowCountry).filter(Boolean))].sort(byName);
}

const isoDay = (key: string) => key.split("-").map((part) => part.padStart(2, "0")).join("-");

/**
 * The holidays of a period (yyyy-mm-dd) for the Today / This Week cards: those of the countries chosen
 * (null for every one) and always the Czech ones, the days set by law among them, as on the year
 * calendar (the owner, 24 Dec 2026).
 */
export function periodHolidays(items: HolidayItem[], countries: readonly string[] | null, from: string, to: string): Occurrence[] {
  const years = [...new Set([from, to].map((day) => Number(day.slice(0, 4))))];
  const statutory = new Map(years.flatMap((year) => [...czechHolidays(year)].map(([key, name]) => [isoDay(key), name] as const)));
  const byLaw = [...statutory].map(
    ([day, name]): Occurrence => ({ key: `cz-${day}`, id: "", country: CZECH.name, countryCode: CZECH.code, kind: "National", name, start: day, end: day, regions: "" }),
  );
  const listed = occurrences(items.filter((h) => countries === null || isCzech(h.knownCode) || countries.includes(rowCountry(h)))).filter(
    // The law's own day, listed again.
    (o) => !(isCzech(o.countryCode) && o.kind === "National" && o.start === o.end && statutory.has(o.start)),
  );
  return [...byLaw, ...listed]
    .filter((o) => o.start <= to && o.end >= from)
    .sort((a, b) => a.start.localeCompare(b.start) || Number(isCzech(b.countryCode)) - Number(isCzech(a.countryCode)) || byName(a.country, b.country));
}
