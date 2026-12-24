import { addDays } from "@/lib/date";
import { foldIncludes } from "@/lib/fold";
import type { interfaces } from "@/lib/api/client";

export type HolidayItem = interfaces.HolidayItem;
export type HolidayRow = interfaces.HolidayRowInput;

// One dated holiday of a row: a row can hold a national holiday, a regional one, or both. The country
// is named and coded as the app does, whatever the list calls it.
export interface Occurrence {
  key: string;
  id: string;
  country: string;
  countryCode: string;
  kind: "National" | "Regional";
  name: string;
  start: string; // yyyy-mm-dd
  end: string;
  regions: string;
}

/** A holiday's last day: one that ends before it starts (saved before that was refused) is a typo, one day. */
export const lastDay = (start: string, end: string) => (end > start ? end : start);

/**
 * Whether the row's national holiday is one of its regions only: it names regions, and no regional
 * holiday they would belong to (the owner, 24 Dec 2026). Working days don't count it either.
 */
export const isRegionOnly = (h: Pick<HolidayItem, "nationalHoliday" | "regionalHoliday" | "regions">) => !!(h.nationalHoliday && h.regions.trim() && !h.regionalHoliday);

/** Two texts in English order, the app's language: the browser's own would put Czech "Ch" after "H". */
export const byName = (a: string, b: string) => a.localeCompare(b, "en");

export function occurrences(items: HolidayItem[]): Occurrence[] {
  const out: Occurrence[] = [];
  for (const h of items) {
    const where = { id: h.id, country: rowCountry(h), countryCode: h.knownCode || h.countryCode };
    const regionOnly = isRegionOnly(h);
    if (h.nationalHoliday && h.nationalStart) {
      out.push({
        key: `${h.id}-n`, ...where, kind: regionOnly ? "Regional" : "National",
        name: h.nationalHoliday, start: h.nationalStart, end: lastDay(h.nationalStart, h.nationalEnd), regions: regionOnly ? h.regions : "",
      });
    }
    if (h.regionalHoliday && h.regionalStart) {
      out.push({
        key: `${h.id}-r`, ...where, kind: "Regional",
        name: h.regionalHoliday, start: h.regionalStart, end: lastDay(h.regionalStart, h.regionalEnd), regions: h.regions,
      });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || byName(a.country, b.country));
}

// Holidays that touch the period from..to (yyyy-mm-dd, inclusive).
export const overlaps = (o: { start: string; end: string }, from: string, to: string) => o.start <= to && o.end >= from;

// Monday..Sunday of the week `today` (yyyy-mm-dd) is in.
export function weekOf(today: string): { from: string; to: string } {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  return { from: monday, to: addDays(monday, 6) };
}

/**
 * A holiday row's country as the filters name it: one name for each country, told by the server from the
 * row's code or name ("Germany" for "Deutschland" or DE), so rows from lists that call it differently are
 * found by one pick, on the Public Holidays page and the year calendar alike.
 */
export const rowCountry = (h: Pick<HolidayItem, "countryName">) => h.countryName;

/** "1 holiday", "12 holidays". */
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The list's countries, each once, in alphabetical order. */
export const listedCountries = (items: HolidayItem[]) => [...new Set(items.map(rowCountry).filter(Boolean))].sort(byName);

/**
 * The rows of the countries the user cares about (calendar/_lib/countryChoice chosenCountries): every
 * row for null; for [] - no country besides the Czech Republic, whose holidays the year calendar
 * always shows - the Czech rows (mock council R21).
 */
export const ofMyCountries = (items: HolidayItem[], mine: readonly string[] | null) => {
  if (mine === null) return items;
  if (!mine.length) return items.filter((h) => h.knownCode === "CZ");
  return items.filter((h) => mine.includes(rowCountry(h)));
};

export interface HolidayFilters {
  search: string;
  countries: readonly string[];
  kind: "all" | "national" | "regional";
  /** The period's first and last day (yyyy-mm-dd), "" for open */
  from: string;
  to: string;
}

/** Whether the row passes: the period is asked of the holidays of the chosen kind, not of the row's other one. */
export function passesFilters(h: HolidayItem, f: HolidayFilters): boolean {
  if (f.countries.length && !f.countries.includes(rowCountry(h))) return false;
  if (f.search.trim() && ![h.countryName, h.country, h.countryCode, h.nationalHoliday, h.regionalHoliday, h.regions].some((v) => foldIncludes(v, f.search))) return false;
  const regionOnly = isRegionOnly(h);
  const parts = [
    { kind: regionOnly ? "regional" : "national", name: h.nationalHoliday, start: h.nationalStart, end: h.nationalEnd },
    { kind: "regional", name: h.regionalHoliday, start: h.regionalStart, end: h.regionalEnd },
  ].filter((p) => (p.name || p.start) && (f.kind === "all" || p.kind === f.kind));
  if (!f.from && !f.to) return f.kind === "all" || parts.length > 0;
  return parts.some((p) => p.start && overlaps({ start: p.start, end: lastDay(p.start, p.end) }, f.from || "0000", f.to || "9999"));
}

const firstDate = (h: HolidayItem) => [h.nationalStart, h.regionalStart].filter(Boolean).sort()[0] ?? "9999";
/** The list by date, whichever kind of holiday the row holds, then by country. */
export const byFirstDate = (a: HolidayItem, b: HolidayItem) => firstDate(a).localeCompare(firstDate(b)) || byName(rowCountry(a), rowCountry(b));
