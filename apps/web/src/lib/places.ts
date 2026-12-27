import { COUNTRIES, flagOf } from "./countries";
import { fold, foldIncludesWords } from "./fold";

// How places and countries are written into shipments and quotes (mirrors apps/api/lib/geo/format.ts):
//   place:        "Hamburg (DEHAM)"  — UN/LOCODE name + code from the location database
//                 "Shanghai Pudong International Airport (PVG)" — or, by air, an airport + IATA code
//                 "HHLA CONTAINER TERMINAL BURCHARDKAI (CTB) (DEHAMCTB)" — or, by sea, as Origin /
//                 Destination, an ocean terminal (CY): its port's UN/LOCODE + SMDG terminal code
//                 "Duisburg DIT (DE-IT116)" — or an inland terminal, under the app's own code:
//                 country, source (DP dry port, IT intermodal, RR US rail) and number
//   country:      "Germany (DE)"     — ISO name + code
//   country code: "DE"
// A value in any other form (older data, or what the AI could not match) is flagged.

export type GeoKind = "place" | "country" | "countryCode";

export const isGeoKind = (type: string | undefined): type is GeoKind =>
  type === "place" || type === "country" || type === "countryCode";

const PLACE_RE = /^.+ \(([A-Z]{2}[A-Z0-9]{3}(?:[A-Z0-9]{2,6})?|[A-Z]{3}|[A-Z]{2}-(?:DP|IT|RR)[0-9]{1,4})\)$/;
const COUNTRY_RE = /^.+ \(([A-Z]{2})\)$/;

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c.name]));

export const countryLabel = (code: string) => `${COUNTRY_BY_CODE.get(code) ?? code} (${code})`;

/** The stored value of a country for a field kind. */
export const countryValue = (code: string, kind: GeoKind) => (kind === "countryCode" ? code : countryLabel(code));

/** The ISO code inside a stored country value, else null. */
export function countryCodeOf(value: string, kind: GeoKind): string | null {
  const code = kind === "countryCode" ? value.trim() : COUNTRY_RE.exec(value.trim())?.[1];
  return code && COUNTRY_BY_CODE.has(code) ? code : null;
}

/** The code in brackets of a stored place ("Hamburg (DEHAM)" → "DEHAM"), else null. */
export function placeCodeOf(value: string | null | undefined): string | null {
  return PLACE_RE.exec((value ?? "").trim())?.[1] ?? null;
}

/** The country (two letters) a stored place or country names; null for an airport, whose IATA code has none, and for free text. */
export function countryOfValue(kind: GeoKind, value: string | null | undefined): string | null {
  if (kind !== "place") return countryCodeOf(value ?? "", kind);
  const code = placeCodeOf(value);
  return code && code.length > 3 ? code.slice(0, 2) : null;
}

/** A known country's flag; "" for any other code. */
export const countryFlag = (code: string | null | undefined): string => (code && COUNTRY_BY_CODE.has(code) ? flagOf(code) : "");

/**
 * What a machine reading takes as the Trade Direction of cargo going to a stored place: operations
 * run from the Czech Republic, so there is an import and anywhere else an export. Null when the
 * value doesn't say the country: not from the database, or an airport (its IATA code has none).
 * Twin of apps/api/services/extraction/lib/tradeDirection.ts.
 */
export function tradeDirectionTo(destination: string | null | undefined): "Import" | "Export" | null {
  const code = placeCodeOf(destination);
  if (!code || /^[A-Z]{3}$/.test(code)) return null;
  return code.startsWith("CZ") ? "Import" : "Export";
}

/** True when a non-empty value is not in the database's form, so the screen flags it. */
export function isUnmatched(kind: GeoKind, value: string | null | undefined): boolean {
  const v = (value ?? "").trim();
  if (!v) return false;
  if (kind === "place") return !PLACE_RE.test(v);
  return countryCodeOf(v, kind) === null;
}

// Everyday names the country pickers also find (the ISO names read "United States of America",
// "Viet Nam", "Korea, Republic of"…).
const COUNTRY_ALIASES: Record<string, readonly string[]> = {
  US: ["USA", "America"], GB: ["UK", "Britain", "Great Britain", "England", "Scotland", "Wales"], CZ: ["Czech Republic"], RU: ["Russia"],
  KR: ["South Korea", "Korea"], KP: ["North Korea"], VN: ["Vietnam"], TW: ["Taiwan"], IR: ["Iran"], SY: ["Syria"],
  LA: ["Laos"], MD: ["Moldova"], TZ: ["Tanzania"], BO: ["Bolivia"], VE: ["Venezuela"], CI: ["Ivory Coast"],
  NL: ["Holland"], TR: ["Turkey"], AE: ["UAE", "Emirates"], MK: ["Macedonia"], CV: ["Cape Verde"], SZ: ["Swaziland"],
  TL: ["East Timor"], MO: ["Macau"], VA: ["Vatican"], CD: ["DR Congo"], SK: ["Slovak Republic"],
};

const COUNTRY_NAMES = new Map(COUNTRIES.map((c) => [c.code, [c.name, ...(COUNTRY_ALIASES[c.code] ?? [])].map(fold)]));

/** True when typed text finds a country: by its name, its code or an everyday name, without regard to accents. */
export function countryMatches(code: string, query: string): boolean {
  const q = fold(query.trim());
  return !q || code.toLowerCase() === q || foldIncludesWords([countryLabel(code), ...(COUNTRY_NAMES.get(code) ?? [])].join(" "), q);
}

/** How near a found country is to the text, nearest first: its code, a whole name, a name that starts with it, a word that does, any other. */
export function countryRank(code: string, query: string): number {
  const q = fold(query.trim());
  if (!q || code.toLowerCase() === q) return 0;
  const names = COUNTRY_NAMES.get(code) ?? [];
  if (names.includes(q)) return 1;
  if (names.some((name) => name.startsWith(q))) return 2;
  return names.some((name) => name.includes(` ${q}`)) ? 3 : 4;
}

/** The country a search lists first, of those in `codes`; null when nothing is typed or found. */
export function nearestCountry(codes: readonly string[], query: string): string | null {
  if (!query.trim()) return null;
  const found = codes.filter((code) => countryMatches(code, query));
  return found.reduce<string | null>((best, code) => (best !== null && countryRank(best, query) <= countryRank(code, query) ? best : code), null);
}

export const UNMATCHED_HINT = "Not from the database yet. Double-click and pick it from the list.";

/** Quote and extraction fields (by label) holding places or countries. */
export const LABEL_GEO_FIELDS: Record<string, GeoKind> = {
  Origin: "place",
  POL: "place",
  POD: "place",
  Destination: "place",
  HUB: "place",
  CFS: "place",
  "Cargo Origin": "country",
  "Country code": "countryCode",
  "Country Code": "countryCode",
};
