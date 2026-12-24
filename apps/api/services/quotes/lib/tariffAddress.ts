import { COUNTRIES } from "../../../lib/geo/countries";
import { foldDiacritics as fold } from "../../../lib/db/textSearch";

// Where a tariff is asked to price to, read from the quote's texts: the postcode and the country of
// a Pickup or Delivery Address, and the town and country of a place of Origin / Destination. The
// drawers of Pricing read them the same way (twin: apps/web/src/app/sales/_lib/tariffAddress.ts).

// The code a place of Origin / Destination is written with (lib/places.ts): a UN/LOCODE, an ocean
// terminal's (its port's UN/LOCODE and the SMDG code) or an inland terminal's ("DE-IT116"), all
// starting with the country.
const PLACE_CODE = /\s*\(([A-Z]{2})(?:[A-Z0-9]{3}(?:[A-Z0-9]{2,6})?|(-(?:DP|IT|RR)[0-9]{1,4}))\)\s*$/;

// Three and two digits, with or without a space between.
const POSTCODE = /(?:^|\D)(\d{3}) ?(\d{2})(?!\d)/g;

// Where an address's postcode stands: at the start of a part of it, with or without the country's
// mark ("SK-811 01"), and before the town.
const PART_START = /(?:^|[,;:\n])\s*(?:[A-Za-z]{1,3}[- ]\s?)?$/;
const TOWN_AFTER = /^\s+\p{L}/u;

/**
 * The 5 digits of the postcode in an address; null when it has none. A hall or a street can hold five
 * digits too ("Hala 101 10, 60200 Brno"), so the one written before the town goes first, then the last.
 */
export function addressPostcodeDigits(address: string | undefined): string | null {
  const text = address ?? "";
  const found = [...text.matchAll(POSTCODE)].map((m) => {
    const end = m.index + m[0].length;
    const start = text.lastIndexOf(m[1]!, end - 1);
    return { digits: `${m[1]}${m[2]}`, startsPart: PART_START.test(text.slice(0, start)), beforeTown: TOWN_AFTER.test(text.slice(end)) };
  });
  const best = found.filter((p) => p.startsPart && p.beforeTown).at(-1) ?? found.filter((p) => p.beforeTown).at(-1) ?? found.at(-1);
  return best?.digits ?? null;
}

// How the countries haulage goes to are written besides their name in lib/countries.ts: in Czech,
// German and their own language, and as ISO and vehicle codes.
const WRITTEN: Record<string, string[]> = {
  CZ: ["czechia", "czech republic", "cesko", "ceska republika", "cr", "tschechien", "tschechische republik", "cze"],
  SK: ["slovakia", "slovak republic", "slovensko", "slovenska republika", "sr", "slowakei", "svk"],
  DE: ["germany", "nemecko", "deutschland", "deu", "ger", "d", "brd"],
  AT: ["austria", "rakousko", "osterreich", "oesterreich", "aut", "a"],
  PL: ["poland", "polsko", "polska", "polen", "pol"],
  HU: ["hungary", "madarsko", "magyarorszag", "ungarn", "hun", "h"],
  SI: ["slovenia", "slovinsko", "slovenija", "slowenien", "svn", "slo"],
  HR: ["croatia", "chorvatsko", "hrvatska", "kroatien", "hrv"],
  IT: ["italy", "italie", "italia", "italien", "ita", "i"],
  FR: ["france", "francie", "frankreich", "fra", "f"],
  NL: ["netherlands", "the netherlands", "nizozemsko", "holandsko", "holland", "nederland", "niederlande", "nld"],
  BE: ["belgium", "belgie", "belgique", "belgien", "bel", "b"],
  LU: ["luxembourg", "lucembursko", "luxemburg", "lux", "l"],
  CH: ["switzerland", "svycarsko", "schweiz", "suisse", "svizzera", "che"],
  LI: ["liechtenstein", "lichtenstejnsko", "lie", "fl"],
  DK: ["denmark", "dansko", "danmark", "danemark", "dnk"],
  SE: ["sweden", "svedsko", "sverige", "schweden", "swe", "s"],
  NO: ["norway", "norsko", "norge", "norwegen", "nor", "n"],
  FI: ["finland", "finsko", "suomi", "finnland", "fin"],
  ES: ["spain", "spanelsko", "espana", "spanien", "esp", "e"],
  PT: ["portugal", "portugalsko", "prt", "p"],
  GB: ["great britain", "united kingdom", "uk", "velka britanie", "spojene kralovstvi", "england", "anglie", "gbr"],
  IE: ["ireland", "irsko", "irland", "irl"],
  RO: ["romania", "rumunsko", "rumanien", "rou"],
  BG: ["bulgaria", "bulharsko", "bulgarien", "bgr"],
  RS: ["serbia", "srbsko", "srbija", "serbien", "srb"],
  BA: ["bosnia and herzegovina", "bosnia", "bosna a hercegovina", "bosna", "bosnien", "bih"],
  UA: ["ukraine", "ukrajina", "ukr"],
  TR: ["turkey", "turecko", "turkiye", "turkei", "tur"],
  GR: ["greece", "recko", "griechenland", "hellas", "grc"],
  EE: ["estonia", "estonsko", "eesti", "estland", "est"],
  LV: ["latvia", "lotyssko", "latvija", "lettland", "lva"],
  LT: ["lithuania", "litva", "lietuva", "litauen", "ltu"],
};
const HAULAGE_COUNTRY = new Map(Object.entries(WRITTEN).flatMap(([code, names]) => names.map((name) => [name, code] as const)));
const ANY_COUNTRY = new Map(COUNTRIES.flatMap((c) => [[fold(c.name), c.code] as const, [c.code.toLowerCase(), c.code] as const]));

// A text as the tables above name countries: no accents, case, brackets or closing dot ("Č.R." is "cr").
const plain = (text: string) => fold(text).replace(/[().]/g, "").replace(/\s+/g, " ").trim();

const countryOf = (text: string): string | null => HAULAGE_COUNTRY.get(plain(text)) ?? ANY_COUNTRY.get(plain(text)) ?? null;

// A name found inside a longer text: the words of a full name only, as a code there can be anything ("Hala D").
const isName = (text: string) => plain(text).length > 3;

/**
 * The country written in an address, ISO 3166-1 alpha-2: its last part ("…, 10115 Berlin, Germany"),
 * else the end of it ("Berlin Germany"), the mark before the postcode ("SK-811 01"), or another part
 * of it that is a country's name ("…, Germany, gate 4"). Null when it names none.
 */
export function addressCountry(address: string | undefined): string | null {
  const parts = (address ?? "").split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
  const last = parts.at(-1);
  if (!last) return null;
  // One letter is a hall or a gate, not a country, unless it marks the postcode ("Hala 5, D").
  const whole = plain(last).length > 1 ? countryOf(last) : null;
  if (whole) return whole;
  const words = last.split(/\s+/);
  for (const n of [3, 2, 1]) {
    const end = words.slice(-n).join(" ");
    const named = words.length > n && isName(end) ? HAULAGE_COUNTRY.get(plain(end)) : undefined;
    if (named) return named;
  }
  const digits = addressPostcodeDigits(address);
  const mark = digits && new RegExp(`(?:^|[,;\\s])([A-Z]{1,3})(-\\s?| )${digits.slice(0, 3)} ?${digits.slice(3)}(?!\\d)`).exec(address!);
  const marked = mark && (mark[1]!.length > 1 || mark[2]!.startsWith("-")) ? countryOf(mark[1]!) : null;
  if (marked) return marked;
  const named = parts.filter((p) => isName(p) && countryOf(p)).at(-1);
  return named ? countryOf(named) : null;
}

/** The country of a stored place of Origin / Destination, "Brno (CZBRQ)" → "CZ"; null when it carries no code. */
export const placeCountry = (place: string | undefined): string | null => PLACE_CODE.exec(place ?? "")?.[1] ?? null;

/**
 * The town of a stored place, "Brno (CZBRQ)" → "Brno". An inland terminal is named before its town
 * ("Praha Uhrineves, Praha 10 (CZ-IT326)"): tariffs name the town, without its district, "Praha".
 */
export function placeTown(place: string | undefined): string {
  const code = PLACE_CODE.exec(place ?? "");
  const name = (place ?? "").replace(PLACE_CODE, "").trim();
  return code?.[2] ? name.slice(name.lastIndexOf(",") + 1).replace(/\s+\d+$/, "").trim() || name : name;
}
