import { COUNTRIES, flagOf } from "@/lib/countries";
import { countryMatches, countryRank } from "@/lib/places";

/** Every country as a Select option: code as value, flag + name shown (search it with COUNTRY_SEARCH). */
export const COUNTRY_OPTIONS = COUNTRIES.map((country) => ({
  value: country.code,
  label: (
    <span className="flex items-center gap-2">
      <span aria-hidden>{flagOf(country.code)}</span>
      <span className="truncate">{country.name}</span>
    </span>
  ),
}));

interface CountryOption {
  value?: string | number | null;
}

const codeOf = (option: CountryOption | undefined) => String(option?.value ?? "");

/**
 * The search of a SearchSelect whose options have country codes as values: by name, code or everyday name ("Turkey"),
 * without regard to accents, the nearest first - so "de" and Enter picks Germany, not Bangladesh.
 */
export const COUNTRY_SEARCH = {
  filterOption: (input: string, option?: CountryOption) => countryMatches(codeOf(option), input),
  filterSort: (a: CountryOption, b: CountryOption, { searchValue }: { searchValue: string }) =>
    countryRank(codeOf(a), searchValue) - countryRank(codeOf(b), searchValue),
};
