import { CARRIER_PORT_NAMES, carrierCodeWhere } from "../../../lib/geo/carrierPorts";
import { fold, resolveCountryCode } from "../../../lib/geo/format";
import { placesWithEnglishName } from "../../../lib/geo/placeAliases";
import { subdivisionOf, type Subdivision } from "../../../lib/geo/subdivisions";
import type { OceanPlace } from "../interfaces/interfaces";

// The ports a shipping line's tariff names in one cell, and which UN/LOCODE place a name means. A
// cell can name several ports ("HAM / WVN / RTM", "Koper; Trieste", "HAM, BRV") and carry remarks
// ("Nansha (in t/s via PKG/SIN)", "RTM in t/s via ANR", "Apapa (Lagos - Nigeria)*"). Pure.

/** One port of a cell: its name for matching, the country the cell names with it, and its remarks. */
export interface PortToken {
  name: string;
  /** ISO code; null when the cell names none */
  country: string | null;
  note: string;
  /**
   * The US state or Canadian province named with it ("Savannah, GA"). The same two letters can be a
   * country's code too (GA is Gabon): then both are given, and the place list says which one is meant.
   */
  state?: Subdivision;
  /** What stands between it and its country and is no port: its district or province, left out ("Fuzhou, Fujian") */
  left?: string[];
}

/** Whether a name between a port (`head`) and its country is a port of its own: "Shanghai" in "Ningbo, Shanghai, China". */
export type IsPort = (head: string, name: string) => boolean;

/** The longest port name kept: a cell with a whole remark in it is cut, so a user can still pick it a place. */
export const MAX_PORT_NAME = 200;

// Stand-ins while a cell is split: the slash of "t/s", and a slash, semicolon or comma inside a remark.
const TS = "\u0000";
const SL = "\u0001";
const SC = "\u0002";
const CM = "\u0003";
const restore = (text: string) => text.replaceAll(TS, "/").replaceAll(SL, "/").replaceAll(SC, ";").replaceAll(CM, ",");
const VIA = new RegExp(`\\s+(?:in\\s+)?t${TS}s\\s+via\\s+(.+)$`, "i");

// Two letters that in a remark mean something of the trade, not a country: container yard, general
// purpose, bill of lading, transit time.
const NO_COUNTRY_IN_REMARK = new Set(["CY", "GP", "BL", "TT"]);

type Where = Pick<PortToken, "country" | "state">;

// The country or state a part means; null for any other text.
function whereOf(part: string): Where | null {
  const country = resolveCountryCode(part);
  const state = subdivisionOf(part) ?? undefined;
  return country || state ? { country, state } : null;
}

// A country or state named in a remark: "(Ghana)", "(Lagos - Nigeria)", "(CA)". Not in one on the way there ("via Singapore").
function whereInNote(note: string): Where | null {
  if (/^(?:in\s+)?(?:t\/s\s+)?via\b/i.test(note)) return null;
  for (const part of note.split(/\s*[-–,]\s*/)) {
    const code = part.trim().toUpperCase();
    if (NO_COUNTRY_IN_REMARK.has(code)) continue;
    const country = resolveCountryCode(part);
    const state = code.length === 2 ? (subdivisionOf(code) ?? undefined) : undefined;
    if (country || state) return { country, state };
  }
  return null;
}

// Ports named as their country or state: after a comma they are a port of their own ("Busan, Singapore").
const PORTS_NAMED_AS_COUNTRY = new Set(["singapore", "hong kong", "new york", "quebec"]);

// A comma part that says where the port before it is: "Germany", "DE", "GA"; not the next port of a list.
function whereAfter(name: string, part: string): Where | null {
  const written = fold(part);
  return PORTS_NAMED_AS_COUNTRY.has(written) && written !== fold(name) ? null : whereOf(part);
}

// A port's text without its remarks, and the remarks.
function withoutNotes(raw: string): { text: string; notes: string[] } {
  const notes: string[] = [];
  let text = raw.replace(/\*+/g, " ").trim();
  text = text.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    notes.push(restore(inner.trim()));
    return " ";
  });
  const via = VIA.exec(text);
  if (via) {
    notes.push(`in t/s via ${restore(via[1]!.trim())}`);
    text = text.slice(0, via.index);
  }
  return { text: text.replace(/\s+/g, " ").trim(), notes };
}

const nameOf = (text: string) => restore(text).slice(0, MAX_PORT_NAME).trim();

/**
 * The ports of a part of a cell between ";": one with its district and country after commas
 * ("Fuqing, Fuzhou, Fujian, China"), or a list ("HAM, BRV"). The parts up to a country or state are
 * ports of it when every one after the first is a port ("Ningbo, Shanghai, China"), else the first
 * one's address, and what is left out is named. Parts no country follows are a port each - a district
 * among them is then seen as a port to pick, where a second port taken for a district would be lost.
 */
function portsOf(part: string, isPort: IsPort): PortToken[] {
  const ports: PortToken[] = [];
  // The ports the last country or state was said of.
  let named: PortToken[] = [];
  let open: { text: string; notes: string[] }[] = [];
  let closed = false;
  const port = (name: string, where: Where | null, notes: string[]) => {
    const said = where ?? notes.map(whereInNote).find((w) => w !== null) ?? null;
    const token: PortToken = { name: nameOf(name), country: said?.country ?? null, note: notes.filter(Boolean).join("; "), ...(said?.state ? { state: said.state } : {}) };
    ports.push(token);
    return token;
  };
  for (const piece of part.split(",").map(withoutNotes)) {
    if (!piece.text) {
      // A remark alone belongs to the port before it.
      if (open.length) open[open.length - 1]!.notes.push(...piece.notes);
      continue;
    }
    const where = open.length ? whereAfter(open[0]!.text, piece.text) : closed ? whereAfter(ports[ports.length - 1]!.name, piece.text) : null;
    if (where && open.length) {
      const [head, ...between] = open.map((p) => nameOf(p.text));
      const others = [...new Set(between)].filter((name) => fold(name) !== fold(head!));
      if (others.length && others.every((name) => isPort(head!, name))) named = open.map((p) => port(p.text, where, [...p.notes, ...piece.notes]));
      else {
        const token = port(open[0]!.text, where, [...open, piece].flatMap((p) => p.notes));
        if (others.length) token.left = others;
        named = [token];
      }
      open = [];
      closed = true;
    } else if (where && closed) {
      // "Savannah, GA, US", "Itajai, SC, Brazil": the last one names the country, a state stays when it is that country's.
      for (const token of named) {
        const state = token.state ?? where.state;
        token.country = where.country ?? token.country;
        if (state && (!token.country || state.countryCode === token.country)) token.state = state;
        else delete token.state;
      }
    } else {
      open.push(piece);
      closed = false;
    }
  }
  for (const piece of open) port(piece.text, null, piece.notes);
  return ports;
}

const namesCountry = (part: string) => part.split(",").slice(1).some((p) => whereOf(withoutNotes(p).text) !== null);

/**
 * The ports a cell names. Ports are split at ";", at "/" ("t/s" and slashes in brackets are no
 * split) but where the slash is within one port's name before its country ("Ingeniero White/Bahia
 * Blanca, Argentina"), and at a comma no country follows ("HAM, BRV"). A remark in brackets or
 * "in t/s via …" goes to the note; the country after a comma, or in a remark, to the country. The
 * place list says which names before a shared country are ports (`isPort`); without it none is, and
 * they are given as left out.
 */
export function splitPorts(cell: string, isPort: IsPort = () => false): PortToken[] {
  const inRemark = (m: string) => m.replaceAll("/", SL).replaceAll(";", SC).replaceAll(",", CM);
  const protectedText = cell
    .replace(/\bt\/s\b/gi, `t${TS}s`)
    .replace(/\([^)]*\)/g, inRemark)
    .replace(new RegExp(`t${TS}s\\s+via\\s[^/;]*`, "gi"), (m) => m.replaceAll(",", CM));
  return protectedText
    .split(";")
    .flatMap((part) => {
      const slashed = part.split("/");
      return slashed.every((p) => p.includes(",")) || !namesCountry(part) ? slashed : [part];
    })
    .flatMap((p) => portsOf(p, isPort));
}

/**
 * The ways a port name may be written in the place list: as it is, without "City" or "-shi", and
 * in one word ("Hai Phong" → "Haiphong", "Cebu City" → "Cebu", "Hitachinaka-shi" → "Hitachinaka").
 */
export function nameVariants(name: string): string[] {
  const plain = name.replace(/\s+city$/i, "").replace(/-shi$/i, "").trim();
  return [...new Set([name, plain, plain.replace(/\s+/g, "")].filter((v) => v.length >= 2))];
}

/** The countries a port may be listed under: a tariff writes Hong Kong and Macao as China. */
export function countriesFor(countries: readonly string[]): string[] {
  return countries.includes("CN") ? [...new Set([...countries, "HK", "MO"])] : [...countries];
}

// A place's name as compared: without what follows a comma or stands in brackets ("Nagoya, Aichi" → "nagoya").
const placeName = (name: string) => fold(name.replace(/\s*\(.*\)\s*$/, "").split(",")[0]!);
// What a place's brackets hold: another name of it ("Jawaharlal Nehru (Nhava Sheva)").
const bracketNames = (name: string) => [...name.matchAll(/\(([^)]*)\)/g)].map((m) => fold(m[1]!));
// A port's own name without the word that only says it is a port or a city: "Shekou Pt" is Shekou,
// "Ho Chi Minh City" Ho Chi Minh. Any other word makes another place: "Antwerp Churchill Terminal".
// What stands in brackets or after a slash says where it is ("Suape Pt / Ipojuca").
const portName = (name: string) => fold(name.replace(/\([^)]*\)/g, " ").split("/")[0]!).replace(/ (?:pt|port|harbour|city)$/, "");

const codesOf = (list: readonly OceanPlace[]) => [...new Set(list.map((c) => c.code))];

/** Where the file says a port name is: its country, its state, else the countries of its table; nothing when it does not say. */
export interface PortWhere {
  /** ISO code named with the port */
  country?: string | null;
  state?: Subdivision;
  /** The countries of its table, empty for any */
  countries?: readonly string[];
}

const SHORT_CODE = /^[A-Z]{3}$/;

/** Whether a name is only a port's short code ("SIN", "GOA"): a place that happens to be called so is not the one meant. */
export const isShortCode = (name: string) => SHORT_CODE.test(name.trim());

/**
 * The place a name means among the place list's candidates, in the allowed countries: the one place
 * of exactly that name (in any of its ways of writing; case, accents and punctuation aside); else
 * the one whose name is that but for "Pt" or "City"; else before a comma or bracket ("Nagoya,
 * Aichi"); else within brackets. With no country to go by, a name that two countries have is left.
 * Null when none or several could be meant, or when the name only starts another place's: a user picks.
 */
export function placeFor(name: string, countries: readonly string[], candidates: readonly OceanPlace[]): OceanPlace | null {
  if (isShortCode(name)) return null;
  const allowedCountries = countriesFor(countries);
  const allowed = candidates.filter((c) => !allowedCountries.length || allowedCountries.includes(c.countryCode));
  const names = new Set(nameVariants(name).map(fold));
  const ways = [
    (c: OceanPlace) => names.has(fold(c.name)),
    (c: OceanPlace) => names.has(portName(c.name)),
    (c: OceanPlace) => names.has(placeName(c.name)),
    (c: OceanPlace) => bracketNames(c.name).some((n) => names.has(n)),
  ];
  if (!allowedCountries.length && new Set(allowed.filter((c) => ways.some((same) => same(c))).map((c) => c.countryCode)).size > 1) return null;
  for (const same of ways) {
    const matching = allowed.filter(same);
    if (codesOf(matching).length === 1) return matching[0]!;
    if (matching.length) return null;
  }
  return null;
}

/**
 * The place a name means where the file says it is. Two letters that are both a state and a country
 * ("Los Angeles, CA", "Hamburg, DE") are read both ways: the one the place list has the port in counts.
 */
export function placeWhere(name: string, where: PortWhere, candidates: readonly OceanPlace[]): OceanPlace | null {
  const { country, state } = where;
  if (!state) return placeFor(name, country ? [country] : (where.countries ?? []), candidates);
  const inState = placeFor(name, [state.countryCode], candidates.filter((c) => c.subdivisionName === state.name));
  const inCountry = country ? placeFor(name, [country], candidates) : null;
  if (inState && inCountry && inState.code !== inCountry.code && country !== state.countryCode) return null;
  return inState ?? inCountry;
}

// Ports the trade names otherwise than the place list, or by a name a small town elsewhere has too.
const PORT_NAMES: Readonly<Record<string, string>> = {
  antwerp: "BEANR",
  flushing: "NLVLI",
  genoa: "ITGOA",
  naples: "ITNAP",
  venice: "ITVCE",
  leghorn: "ITLIV",
  lisbon: "PTLIS",
  oporto: "PTOPO",
  seville: "ESSVQ",
  dunkirk: "FRDKK",
  marseilles: "FRMRS",
  gothenburg: "SEGOT",
  copenhagen: "DKCPH",
  salonica: "GRSKG",
  constantza: "ROCND",
  algiers: "DZALG",
  hamad: "QAHMD",
  "hamad port": "QAHMD",
  aqaba: "JOAQJ",
  dammam: "SADMM",
  "khalifa port": "AEKHL",
  "port qasim": "PKBQM",
  bombay: "INBOM",
  calcutta: "INCCU",
  madras: "INMAA",
  cochin: "INCOK",
  jnpt: "INNSA",
  chittagong: "BDCGP",
  rangoon: "MMRGN",
  "port klang": "MYPKG",
  "port kelang": "MYPKG",
  "ho chi minh": "VNSGN",
  saigon: "VNSGN",
  danang: "VNDAD",
  sihanoukville: "KHKOS",
  pusan: "KRPUS",
  inchon: "KRINC",
  "tin can": "NGTIN",
  tincan: "NGTIN",
  "tin can island": "NGTIN",
};

/**
 * The code of a port the tariffs write by its English or trade name ("Antwerp" → BEANR, "Genoa" →
 * ITGOA), in the country the file says; null when it is no such name. One of the places the pickers
 * find by their English name (lib/geo/placeAliases) only counts with a country to go by.
 */
export function namedPortCode(name: string, where: PortWhere): string | null {
  const countries = where.state ? [where.state.countryCode, ...(where.country ? [where.country] : [])] : where.country ? [where.country] : [...(where.countries ?? [])];
  const inCountry = (code: string) => !countries.length || countriesFor(countries).includes(code.slice(0, 2));
  const own = PORT_NAMES[fold(name)];
  if (own && inCountry(own)) return own;
  return countries.length ? (placesWithEnglishName(name).find(inCountry) ?? null) : null;
}

/** A candidate as the place search names it: a carrier code as its port ("Fuzhou, carrier code for Fuzhou port CNFZH"), not as the city's airport. */
export function candidateShown(place: OceanPlace): OceanPlace {
  const name = CARRIER_PORT_NAMES[place.code];
  return name ? { ...place, name, subdivisionName: carrierCodeWhere(place.code) ?? place.subdivisionName } : place;
}

/** The code a tariff's own port codes give a name ("HAM" → "DEHAM", "Koper" → "SIKOP"), case aside; null when none. */
export function portCodeFor(name: string, portCodes: Record<string, string>): string | null {
  const key = fold(name);
  if (!key) return null;
  for (const [written, code] of Object.entries(portCodes)) if (fold(written) === key) return code;
  return null;
}
