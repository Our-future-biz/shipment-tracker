import { APIError } from "encore.dev/api";
import { countryName } from "../lib/countries";
import { holidayCountryPrefRepository } from "../repositories/holidayCountryPref.repository";

const MAX_COUNTRIES = 300;

// The page keeps two choices that are no country as marks: "*all countries" and this one, for the Czech
// holidays only (apps/web calendar/_lib/countryChoice). An empty list is a user who never picked.
const isMark = (name: string) => name.startsWith("*");
const ALL_COUNTRIES_MARK = "*all countries";
const NO_OTHER_COUNTRY_MARK = "*no other country";

/**
 * The countries as kept: each once, in alphabetical order, empty ones dropped. Each under the one name
 * the list's rows go by (lib/countries), so a pick kept as "Deutschland" or "SI" still finds its rows.
 */
export function cleanCountries(input: readonly string[]): string[] {
  const names = input.map((c) => c.trim()).filter(Boolean).map((c) => (isMark(c) ? c : countryName({ country: c, countryCode: "" })));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, "en"));
}

/**
 * What to keep when a page that showed `before` was changed to `next` while `kept` is kept now: the
 * page's change made to `kept`, so countries picked in another tab or browser since stay - also when
 * the page took out the last one it knew of. "All countries", picked here or there, is no list to add to.
 */
export function mergedCountries(kept: string[], before: string[], next: string[]): string[] {
  if (next.includes(ALL_COUNTRIES_MARK) || kept.includes(ALL_COUNTRIES_MARK)) return next;
  const [had, was, now] = [kept, before, next].map((list) => list.filter((c) => !isMark(c))) as [string[], string[], string[]];
  const merged = [...had.filter((c) => now.includes(c) || !was.includes(c)), ...now.filter((c) => !was.includes(c))];
  return merged.length ? cleanCountries(merged) : [NO_OTHER_COUNTRY_MARK];
}

// The countries whose holidays a user cares about (schemas/holidayCountryPref): theirs alone, kept on
// their account. Any name may be kept - one no longer in the World Holidays list simply shows nothing.
class MyCountriesService {
  async get(companyId: string, userId: string): Promise<string[]> {
    return cleanCountries(await holidayCountryPrefRepository.get(companyId, userId));
  }

  async set(companyId: string, userId: string, countries: readonly string[], before?: readonly string[]): Promise<string[]> {
    const clean = cleanCountries(countries);
    if (clean.length > MAX_COUNTRIES) throw APIError.invalidArgument(`Pick at most ${MAX_COUNTRIES} countries`);
    if (clean.some((c) => c.length > 100)) throw APIError.invalidArgument("A country name is too long");
    return holidayCountryPrefRepository.change(companyId, userId, (kept) => (before ? mergedCountries(cleanCountries(kept), cleanCountries(before), clean) : clean));
  }
}

export const myCountriesService = new MyCountriesService();
