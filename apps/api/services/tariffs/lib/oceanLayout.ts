import { z } from "zod";
import { countryName, resolveCountryCode } from "../../../lib/geo/format";
import type { OceanLayout } from "../interfaces/interfaces";
import { asArray, conditionList, countryCode, isRecord, isoDate, letter, linkList, parseLayout, rowNumber, sheetName, tidyConditions, tidyLinks, writtenCurrencyCode } from "./layoutSchema";

// The layout of a shipping line's tariff file, checked the same way whether the AI proposed it or a
// user corrected it: letters and codes upper case, dates real, every table with its ports and a
// currency, each surcharge with its basis and the tables it belongs to. Pure.

const country = countryCode("CN").refine((code) => countryName(code) !== null, "must be a country that exists, e.g. CN (the United Kingdom is GB)");

const locode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}[A-Z0-9]{3}$/, "must be a UN/LOCODE, e.g. DEHAM");

const currency = writtenCurrencyCode("USD");

// The most port codes and names a tariff's own key can list.
const MAX_PORT_CODES = 300;
// The most surcharges and terms: far more than a rate document has. A file with more is refused, not
// cut: a surcharge left out would be missing from every offer.
const MAX_SURCHARGES = 200;
const MAX_CONDITIONS = 200;
// With the limits noted in it (nameWithLimits); the tariff's own name for it is cut at 200.
const MAX_SURCHARGE_NAME = 5000;

const equipment = z.enum(["20DC", "40DC", "40HC", "20RF", "40RF"]);

const table = z
  .object({
    label: z.string().trim().min(1).max(100),
    sheet: sheetName,
    headerRow: rowNumber,
    firstDataRow: rowNumber,
    lastDataRow: rowNumber.nullable(),
    pol: letter.nullable(),
    polFixed: z.string().trim().min(1).max(500).nullable(),
    pod: letter,
    via: letter.nullable(),
    currency: letter.nullable(),
    currencyFixed: currency.nullable(),
    prices: z.array(z.object({ column: letter, equipment, label: z.string().trim().min(1).max(100) })).min(1).max(10),
    note: letter.nullable(),
    podCountries: z.array(country).max(60),
  })
  .refine((t) => t.firstDataRow > t.headerRow, { message: "must come after the headings row", path: ["firstDataRow"] })
  .refine((t) => t.lastDataRow === null || t.lastDataRow >= t.firstDataRow, { message: "comes before the first rate row", path: ["lastDataRow"] })
  .refine((t) => t.pol !== null || t.polFixed !== null, { message: "is missing: say which column holds the Ports of Loading, or what they are", path: ["pol"] })
  .refine((t) => t.currency !== null || t.currencyFixed !== null, { message: "is missing: say which column holds the currency, or what it is", path: ["currency"] })
  .refine((t) => new Set(t.prices.map((p) => p.column)).size === t.prices.length, { message: "name the same column twice", path: ["prices"] })
  .refine((t) => new Set(t.prices.map((p) => p.equipment)).size === t.prices.length, { message: "are for the same container twice", path: ["prices"] });

const surcharge = z.object({
  name: z.string().trim().min(1).max(MAX_SURCHARGE_NAME),
  code: z.string().trim().min(1).max(20),
  amount: z.number().min(0).max(1_000_000),
  currency,
  basis: z.enum(["teu", "container", "bl", "booking"]),
  equipment: z.array(z.enum(["dry", "reefer"])).max(2),
  tables: z.array(z.number().int().min(0)).max(40),
  countries: z.array(country).max(80),
  exceptCountries: z.array(country).max(80),
  ports: z.array(locode).max(80),
  exceptPorts: z.array(locode).max(80),
  condition: z.enum(["always", "dangerous", "manual_booking"]),
  charge: z.enum(["fcl_baf", "ams_ens", "fcl_documentation", "other"]),
});

const layoutSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    validFrom: isoDate.nullable(),
    validTo: isoDate.nullable(),
    tables: z.array(table).min(1).max(40),
    portCodes: z
      .record(z.string().trim().min(1).max(100), locode)
      .refine((codes) => Object.keys(codes).length <= MAX_PORT_CODES, `list more than ${MAX_PORT_CODES} port codes`),
    surcharges: z.array(surcharge).max(MAX_SURCHARGES, `list more than ${MAX_SURCHARGES} surcharges`),
    conditions: conditionList(MAX_CONDITIONS),
    links: linkList,
  })
  .refine((l) => !l.validFrom || !l.validTo || l.validTo >= l.validFrom, { message: "is before Valid from", path: ["validTo"] })
  .refine((l) => l.surcharges.every((s) => s.tables.every((i) => i < l.tables.length)), { message: "name a rate table the layout does not have", path: ["surcharges"] });

// A surcharge's four limits and how its name says one that could not be read as a code.
const LIMITS = [
  { key: "ports", says: "only for ports" },
  { key: "exceptPorts", says: "not for ports" },
  { key: "countries", says: "only for countries" },
  { key: "exceptCountries", says: "not for countries" },
] as const;
export type SurchargeLimit = (typeof LIMITS)[number]["key"];

const limitNote = (key: SurchargeLimit, names: readonly string[]) => {
  const listed = names.map((n) => n.replace(/[[\];]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40));
  return names.length ? ` [${LIMITS.find((l) => l.key === key)!.says}: ${listed.join("; ")}]` : "";
};

/**
 * A surcharge's name without the limits noted in it, and those limits. A limit the AI wrote by a
 * name the app does not know ("only for ports: Atlantis") is kept in the surcharge's name in square
 * brackets: dropped, the surcharge would be charged everywhere and nobody would know.
 */
export function surchargeLimits(name: string): { name: string; unread: Partial<Record<SurchargeLimit, string[]>> } {
  const unread: Partial<Record<SurchargeLimit, string[]>> = {};
  let rest = name;
  for (const { key, says } of LIMITS) {
    rest = rest.replace(new RegExp(`\\s*\\[${says}: ([^\\]]*)\\]`, "gi"), (_, list: string) => {
      const names = list.split(";").map((n) => n.trim()).filter(Boolean);
      if (names.length) unread[key] = [...(unread[key] ?? []), ...names];
      return "";
    });
  }
  return { name: rest.trim(), unread };
}

/** A surcharge's name with the limits that are still not read noted in it. */
export function nameWithLimits(name: string, unread: Partial<Record<SurchargeLimit, string[]>>): string {
  return `${name.slice(0, 200)}${LIMITS.map(({ key }) => limitNote(key, unread[key] ?? [])).join("")}`;
}

// The countries of an AI's list, by code or name, and what is written there that is no country.
function countriesIn(input: unknown): { known: string[]; unread: string[] } {
  const written = asArray(input).map((c) => String(c ?? "").trim()).filter(Boolean);
  const read = written.map((text) => ({ text, code: resolveCountryCode(text) }));
  return { known: [...new Set(read.flatMap((c) => c.code ?? []))], unread: read.filter((c) => !c.code).map((c) => c.text) };
}

// A port list holds UN/LOCODEs as written in capitals; a name such as "Lagos" is no code.
function portsIn(input: unknown): { known: string[]; unread: string[] } {
  const written = asArray(input).map((c) => String(c ?? "").trim()).filter(Boolean);
  const isCode = (c: string) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(c);
  return { known: [...new Set(written.filter(isCode))], unread: written.filter((c) => !isCode(c)) };
}

// An AI's surcharge with its limits as codes; those that are none stay noted in its name.
function withLimits<T extends Record<string, unknown>>(s: T) {
  const read = { ports: portsIn(s.ports), exceptPorts: portsIn(s.exceptPorts), countries: countriesIn(s.countries), exceptCountries: countriesIn(s.exceptCountries) };
  const unread = Object.fromEntries(Object.entries(read).flatMap(([key, { unread: names }]) => (names.length ? [[key, names]] : [])));
  const known = Object.fromEntries(Object.entries(read).map(([key, { known: codes }]) => [key, codes]));
  const name = String(s.name ?? "").trim();
  return { ...s, ...known, name: Object.keys(unread).length ? nameWithLimits(name || String(s.code ?? "Surcharge"), unread) : name };
}

/**
 * The AI's answer made fit for checking where it only falls short in small things: missing lists
 * as empty, missing columns as none, port codes that are no UN/LOCODE dropped, countries by name as
 * their codes, terms and links as for rail, a missing name filled in; a surcharge's limits that are
 * no codes are noted in its name. What it says about sheets, rows, columns and amounts is left.
 */
export function tidyOceanLayout(input: unknown): unknown {
  if (!isRecord(input)) return input;
  const given = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  const name = String(input.name ?? "").trim();
  const portCodes = isRecord(input.portCodes)
    ? Object.fromEntries(
        Object.entries(input.portCodes)
          .map(([k, v]) => [k.trim(), String(v ?? "").trim().toUpperCase()] as const)
          .filter(([k, v]) => k && k.length <= 100 && /^[A-Z]{2}[A-Z0-9]{3}$/.test(v))
          .slice(0, MAX_PORT_CODES),
      )
    : {};
  return {
    ...input,
    name: (name || "Ocean tariff").slice(0, 200),
    portCodes,
    tables: asArray(input.tables).map((t) =>
      isRecord(t) ? { lastDataRow: null, pol: null, polFixed: null, via: null, currency: null, currencyFixed: null, note: null, ...given(t), podCountries: countriesIn(t.podCountries).known } : t,
    ),
    surcharges: asArray(input.surcharges)
      .filter(isRecord)
      .map((s) => withLimits({ equipment: [], tables: [], condition: "always", charge: "other", ...given(s) })),
    conditions: tidyConditions(input.conditions, MAX_CONDITIONS),
    links: tidyLinks(input.links),
  };
}

// The layout's fields as the form labels them, so a refusal names what the user sees ("Table 1:
// Port of Discharge column"), not its key (tables.0.pod).
const FIELDS: Record<string, string> = {
  name: "Name",
  validFrom: "Valid from",
  validTo: "Valid to",
  tables: "Rate tables",
  portCodes: "Port codes",
  surcharges: "Surcharges",
  conditions: "Conditions",
  links: "Links",
};
const TABLE_FIELDS: Record<string, string> = {
  label: "Table",
  sheet: "Sheet",
  headerRow: "Headings row",
  firstDataRow: "First rate row",
  lastDataRow: "Last rate row",
  pol: "Port of Loading column",
  polFixed: "Ports of Loading",
  pod: "Port of Discharge column",
  via: "Via column",
  currency: "Currency column",
  currencyFixed: "Currency",
  prices: "Price columns",
  note: "Note column",
  podCountries: "Port of Discharge countries",
};
const PRICE_FIELDS: Record<string, string> = { column: "column", equipment: "container", label: "heading" };
const SURCHARGE_FIELDS: Record<string, string> = {
  name: "Name",
  code: "Code",
  amount: "Amount",
  currency: "Currency",
  basis: "Basis",
  equipment: "Containers",
  tables: "Rate tables",
  countries: "Only for Port of Discharge countries",
  exceptCountries: "Except Port of Discharge countries",
  ports: "Only for Ports of Discharge",
  exceptPorts: "Except Ports of Discharge",
  condition: "When",
  charge: "Quote charge",
};

/** A layout's field as the user sees it: "Table 1: Price 2 column", "Link 1 address"; null for one the form does not have. */
export function oceanFieldName([field, key, part, index, priceField]: (string | number)[]): string | null {
  if (field === undefined) return null;
  if (typeof key === "number") {
    const nth = key + 1;
    if (field === "tables") {
      const name = `Table ${nth}`;
      if (part === undefined) return name;
      if (part === "prices" && typeof index === "number") return `${name}: Price ${index + 1}${priceField === undefined ? "" : ` ${PRICE_FIELDS[priceField] ?? priceField}`}`;
      return `${name}: ${TABLE_FIELDS[part] ?? part}`;
    }
    if (field === "surcharges") return part === undefined ? `Surcharge ${nth}` : `Surcharge ${nth}: ${SURCHARGE_FIELDS[part] ?? part}`;
    if (field === "links") return `Link ${nth}${part === "url" ? " address" : part === "label" ? " label" : ""}`;
    if (field === "conditions") return `Condition ${nth}`;
  }
  if (field === "portCodes" && key !== undefined) return `Port codes: ${key}`;
  return FIELDS[field] ?? null;
}

/** A layout as checked and tidied; one that does not hold is refused with the first problem found. */
export function parseOceanLayout(input: unknown): OceanLayout {
  return parseLayout(layoutSchema, input, oceanFieldName);
}

/** Whether the layout can be read from the file at all: every sheet it names is there and long enough. */
export function oceanLayoutProblem(layout: OceanLayout, sheets: { name: string; rowCount: number }[]): string | null {
  for (const t of layout.tables) {
    const sheet = sheets.find((s) => s.name === t.sheet);
    if (!sheet) return `The file has no sheet "${t.sheet}" (the rate table "${t.label}")`;
    if (t.firstDataRow > sheet.rowCount) return `Sheet "${t.sheet}" has only ${sheet.rowCount} rows (the rate table "${t.label}")`;
  }
  return null;
}
