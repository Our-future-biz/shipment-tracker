import type { interfaces } from "@/lib/api/client";
import { currencyProblem, isCountryCode, isLocode, quoted, rowProblem, termsProblems } from "./commonLayoutForm";

// Pure helpers of the "How the file was read" form of a shipping line's tariff draft: what each
// choice means, the blank parts the form adds, the lists typed as text (countries, ports, port
// codes), and the layout as it is sent.

type Layout = interfaces.OceanLayout;
type Table = interfaces.OceanTable;
type PriceColumn = interfaces.OceanPriceColumn;
type Surcharge = interfaces.OceanSurcharge;

export const BASIS_OPTIONS: { value: interfaces.OceanSurchargeBasis; label: string }[] = [
  { value: "teu", label: "per TEU" },
  { value: "container", label: "per container" },
  { value: "bl", label: "per B/L" },
  { value: "booking", label: "per booking" },
];

export const CONDITION_OPTIONS: { value: interfaces.OceanSurchargeCondition; label: string }[] = [
  { value: "always", label: "Always" },
  { value: "dangerous", label: "Dangerous goods only" },
  { value: "manual_booking", label: "Manual booking / B/L only" },
];

export const CHARGE_OPTIONS: { value: interfaces.OceanSurchargeCharge; label: string }[] = [
  { value: "fcl_baf", label: "BAF line" },
  { value: "ams_ens", label: "AMS line" },
  { value: "fcl_documentation", label: "B/L fee line" },
  { value: "other", label: "A line of its own" },
];

export const EQUIPMENT_KIND_OPTIONS: { value: "dry" | "reefer"; label: string }[] = [
  { value: "dry", label: "Dry" },
  { value: "reefer", label: "Reefer" },
];

const isLetter = (s: string | null | undefined) => !!s && /^[A-Za-z]{1,3}$/.test(s.trim());

// The most of each a layout has (the server's limits, services/tariffs/lib/oceanLayout).
export const MAX_TABLES = 40;
export const MAX_SURCHARGES = 200;
const MAX_CONDITIONS = 200;
const MAX_PORT_CODES = 300;
const MAX_TABLE_COUNTRIES = 60;
const MAX_SURCHARGE_CODES = 80;
const MAX_SURCHARGE_AMOUNT = 1_000_000;

/** ["CN", "HK"] → "CN, HK" */
export const codesText = (codes: readonly string[]) => codes.join(", ");

/**
 * "cn, hk; tw" → ["CN", "HK", "TW"]: a list of codes, each once. A word that is no code stays in the list and
 * oceanLayoutProblems names it: a surcharge "only for China" whose China just went would be for every country.
 */
export function parseCodes(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean).map((s) => s.toUpperCase()))];
}

/** {"HAM": "DEHAM"} → "HAM = DEHAM", one per line; a line kept without a code as it was typed. */
export const portCodesText = (codes: Record<string, string>) =>
  Object.entries(codes)
    .map(([written, code]) => (code ? `${written} = ${code}` : written))
    .join("\n");

/** "HAM = DEHAM" lines → {"HAM": "DEHAM"}. A line that is not one stays too ("HAM: DEHAM" with no code), for oceanLayoutProblems to name. */
export function parsePortCodes(text: string): Record<string, string> {
  const codes: Record<string, string> = {};
  for (const line of text.split(/\n/)) {
    const at = line.lastIndexOf("=");
    const written = (at < 0 ? line : line.slice(0, at)).trim();
    const code = at < 0 ? "" : line.slice(at + 1).trim().toUpperCase();
    if (written || code) codes[written] = code;
  }
  return codes;
}

/** A new rate table below the last one on its sheet; its price columns are added one by one. */
export function newTable(layout: Layout, firstSheet: string): Table {
  const last = layout.tables.at(-1);
  return {
    label: "",
    sheet: last?.sheet ?? firstSheet,
    headerRow: (last?.lastDataRow ?? last?.firstDataRow ?? 0) + 2,
    firstDataRow: (last?.lastDataRow ?? last?.firstDataRow ?? 0) + 3,
    lastDataRow: null,
    pol: last?.pol ?? null,
    polFixed: last?.pol ? null : (last?.polFixed ?? ""),
    pod: last?.pod ?? "",
    via: null,
    currency: null,
    currencyFixed: last?.currencyFixed ?? "USD",
    prices: [],
    note: null,
    podCountries: [],
  };
}

/**
 * The layout without one rate table. The surcharges keep naming the same tables; one that was only
 * for that table goes with it (with no table left it would be for every table).
 */
export function withoutTable(layout: Layout, index: number): Layout {
  return {
    ...layout,
    tables: layout.tables.filter((_, i) => i !== index),
    surcharges: layout.surcharges
      .filter((s) => !(s.tables.length && s.tables.every((i) => i === index)))
      .map((s) => ({ ...s, tables: s.tables.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)) })),
  };
}

/** A new price column for a container the table has no column for yet. */
export function newPriceColumn(table: Table): PriceColumn {
  const used = new Set(table.prices.map((p) => p.equipment));
  const equipment = (["20DC", "40DC", "40HC", "20RF", "40RF"] as const).find((e) => !used.has(e)) ?? "20DC";
  return { column: "", equipment, label: "" };
}

/** A new surcharge. Its amount is not a number until one is typed: a 0 put there went in front of the typed figure. */
export const newSurcharge = (): Surcharge => ({
  name: "",
  code: "",
  amount: Number.NaN,
  currency: "USD",
  basis: "teu",
  equipment: [],
  tables: [],
  countries: [],
  exceptCountries: [],
  ports: [],
  exceptPorts: [],
  condition: "always",
  charge: "other",
});

const upper = (s: string) => s.trim().toUpperCase();
const upperOrNull = (s: string | null) => (s && s.trim() ? upper(s) : null);

/**
 * The layout as sent: text trimmed, letters and codes upper case, a table's ports of loading as a
 * column or as text (not both), its currency as a column or a code, empty terms and links dropped,
 * and a surcharge's tables only those the layout has.
 */
export function cleanOceanLayout(layout: Layout): Layout {
  return {
    ...layout,
    name: layout.name.trim(),
    tables: layout.tables.map((t) => {
      const pol = upperOrNull(t.pol);
      const currency = upperOrNull(t.currency);
      return {
        ...t,
        label: t.label.trim(),
        pol,
        polFixed: pol ? null : (t.polFixed ?? "").trim() || null,
        pod: upper(t.pod),
        via: upperOrNull(t.via),
        currency,
        currencyFixed: currency ? null : upperOrNull(t.currencyFixed),
        note: upperOrNull(t.note),
        prices: t.prices.map((p) => ({ column: upper(p.column), equipment: p.equipment, label: p.label.trim() || p.equipment })),
        podCountries: parseCodes(t.podCountries.join(",")),
      };
    }),
    surcharges: layout.surcharges.map((s) => ({
      ...s,
      name: s.name.trim(),
      code: upper(s.code),
      currency: upper(s.currency),
      tables: s.tables.filter((i) => i < layout.tables.length),
    })),
    conditions: layout.conditions.map((c) => c.trim()).filter(Boolean),
    links: layout.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.label || l.url),
  };
}

/** Why a list of countries or ports cannot be sent, as the end of a sentence; null when it can. */
function codesProblem(codes: readonly string[], isCode: (code: string) => boolean, what: string, max: number): string | null {
  const wrong = codes.filter((c) => !isCode(c));
  if (wrong.length) return `${quoted(wrong)} ${wrong.length === 1 ? "is" : "are"} not ${what}`;
  return codes.length > max ? `at most ${max} codes in a list` : null;
}
const COUNTRY_WORDS = "a country code in use, e.g. CN or GB";
const PORT_WORDS = "a port's UN/LOCODE, e.g. DEHAM";

/** What keeps the form from being sent, in words; empty when it can be. The server checks the rest. */
export function oceanLayoutProblems(layout: Layout): string[] {
  const problems: string[] = [];
  const add = (p: string) => !problems.includes(p) && problems.push(p);
  if (!layout.name.trim()) add("The layout needs a name");
  if (layout.validFrom && layout.validTo && layout.validTo < layout.validFrom) add("The validity ends before it starts");
  if (!layout.tables.length) add("Add at least one rate table");
  if (layout.tables.length > MAX_TABLES) add(`At most ${MAX_TABLES} rate tables`);

  for (const t of layout.tables) {
    const name = t.label.trim() || "A rate table";
    if (!t.label.trim()) add("Every rate table needs a name");
    if (!t.sheet) add(`${name}: choose its sheet`);
    const row = rowProblem([t.headerRow, t.firstDataRow, t.lastDataRow]);
    if (row) add(`${name}: ${row}`);
    if (!(t.firstDataRow > t.headerRow)) add(`${name}: the first rate row must come after the headings row`);
    if (t.lastDataRow !== null && t.lastDataRow < t.firstDataRow) add(`${name}: the last rate row comes before the first`);
    if (!isLetter(t.pol) && !(t.polFixed ?? "").trim()) add(`${name}: choose the column of the Ports of Loading, or type them`);
    if (!isLetter(t.pod)) add(`${name}: choose the column of the Ports of Discharge`);
    if (!isLetter(t.currency)) {
      const typed = (t.currencyFixed ?? "").trim();
      if (!/^[A-Za-z]{3}$/.test(typed)) add(`${name}: choose the currency column, or type the currency (e.g. USD)`);
      else {
        const currency = currencyProblem(typed, "USD");
        if (currency) add(`${name}: ${currency}`);
      }
    }
    const countries = codesProblem(t.podCountries, isCountryCode, COUNTRY_WORDS, MAX_TABLE_COUNTRIES);
    if (countries) add(`${name}, Port of Discharge countries: ${countries}`);
    if (!t.prices.length) add(`${name}: add at least one price column`);
    if (t.prices.some((p) => !isLetter(p.column))) add(`${name}: every price column needs its column`);
    const chosen = t.prices.map((p) => p.column.trim().toUpperCase()).filter(Boolean);
    if (new Set(chosen).size !== chosen.length) add(`${name}: a column is used for two prices`);
    if (new Set(t.prices.map((p) => p.equipment)).size !== t.prices.length) add(`${name}: two price columns are for the same container`);
  }

  const portCodes = Object.entries(layout.portCodes);
  const wrongLines = portCodes.filter(([written, code]) => !written || !isLocode(code)).map(([written, code]) => (code ? `${written} = ${code}` : written).trim());
  if (wrongLines.length) add(`Port codes: ${quoted(wrongLines)} not read; write a line as HAM = DEHAM`);
  if (portCodes.length > MAX_PORT_CODES) add(`At most ${MAX_PORT_CODES} port codes`);

  if (layout.surcharges.length > MAX_SURCHARGES) add(`At most ${MAX_SURCHARGES} surcharges`);
  for (const s of layout.surcharges) {
    const name = s.code.trim() || s.name.trim() || "A surcharge";
    if (!s.name.trim() || !s.code.trim()) add("Every surcharge needs a name and a code");
    if (Number.isNaN(s.amount)) add(`${name}: type the amount`);
    else if (!(s.amount >= 0 && s.amount <= MAX_SURCHARGE_AMOUNT)) add(`${name}: the amount is from 0 to 1,000,000`);
    const currency = currencyProblem(s.currency, "USD");
    if (currency) add(`${name}: ${currency}`);
    for (const list of [s.countries, s.exceptCountries]) {
      const problem = codesProblem(list, isCountryCode, COUNTRY_WORDS, MAX_SURCHARGE_CODES);
      if (problem) add(`${name}: ${problem}`);
    }
    for (const list of [s.ports, s.exceptPorts]) {
      const problem = codesProblem(list, isLocode, PORT_WORDS, MAX_SURCHARGE_CODES);
      if (problem) add(`${name}: ${problem}`);
    }
    const both = [...s.countries.filter((c) => s.exceptCountries.includes(c)), ...s.ports.filter((p) => s.exceptPorts.includes(p))];
    if (both.length) add(`${name}: ${both.join(", ")} is both in "only for" and in "except"`);
  }
  termsProblems(layout, MAX_CONDITIONS).forEach(add);
  return problems;
}
