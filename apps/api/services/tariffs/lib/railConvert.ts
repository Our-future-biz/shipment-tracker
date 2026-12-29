import { isRealYmd } from "../../../lib/businessDate";
import type { ColumnLetter, FindingLevel, RailBand, RailLayout, RailRateRow, TariffFinding } from "../interfaces/interfaces";
import { isTariffCurrency, priceCurrency, splitPrice } from "./cellCurrency";
import { readInlandCountry } from "./countryNames";
import { type CellValue, type Sheet, cellText, isErrorCell } from "./sheet";
import { roundCents } from "./money";

// A rail tariff's sheet turned into rows of prices by its layout, and checked. Every row is
// converted by code, never retyped by the AI, so a figure can only be what the sheet says.

/** A band's code, the key of its prices: "20ft-14t", "21-29ft-32t", "40ft-any". */
export function bandCode(b: RailBand): string {
  const length = b.minLengthFt === b.maxLengthFt ? `${b.minLengthFt}ft` : `${b.minLengthFt}-${b.maxLengthFt}ft`;
  const weight = b.maxGrossTonnes === null ? "any" : `${Number(b.maxGrossTonnes.toFixed(3))}t`;
  return `${length}-${weight}`;
}

const POSTCODE = String.raw`\d{3}\s?\d{2}(?!\d)`;
const POSTCODE_RANGE = String.raw`${POSTCODE}\s*[-–—]\s*${POSTCODE}`;
// A figure with a unit or a currency is no postcode: "ZIP 10000-19900, 24000 kg max".
const NO_UNIT = String.raw`(?!\s*[-–—]\s*\d)(?!\s*(?:kgs?|t|to|tons?|tonnes?|km|m3|m³|cbm|lbs?|eur|euro|czk|kč|usd|pln|huf|gbp)(?![a-zà-ž]))(?!\s*[€$£%])`;
// "ZIP 10000-19900", and any more ranges or postcodes listed after it: "…, 25000-25999 and 27300".
const NOTE_POSTCODES = new RegExp(
  String.raw`(?:ZIP|PSČ|PSC|PLZ|postcodes?|postal codes?)\s*:?\s*(${POSTCODE_RANGE}(?:\s*(?:[,;+&/]|and|und|a|or|oder|nebo)\s*${POSTCODE}(?:\s*[-–—]\s*${POSTCODE})?${NO_UNIT})*)`,
  "gi",
);

interface PostcodeRange {
  from: string;
  to: string;
}

// Every postcode range a note names; one that runs backwards names none.
function noteRanges(note: string): PostcodeRange[] {
  return [...note.matchAll(NOTE_POSTCODES)]
    .flatMap(([, list]) => [...list!.matchAll(new RegExp(`(${POSTCODE})(?:\\s*[-–—]\\s*(${POSTCODE}))?`, "g"))])
    .map(([, from, to]) => ({ from: from!.replace(/\s/g, ""), to: (to ?? from!).replace(/\s/g, "") }))
    .filter((range) => range.from <= range.to);
}

/**
 * The postcodes a row covers: a 5-digit postcode itself, "1xxxx" all of 10000–19999. A note naming
 * ranges ("ZIP 10000-19900, 25000-25999") wins: the tariff uses it to say a city's price covers its
 * whole area. Empty when neither says any.
 */
export function postcodeRanges(postcode: string, note: string): PostcodeRange[] {
  const inNote = noteRanges(note);
  if (inNote.length) return inNote;
  const p = postcode.replace(/\s/g, "");
  if (/^\d{5}$/.test(p)) return [{ from: p, to: p }];
  if (/^\d{1,4}x+$/i.test(p) && p.length === 5) return [{ from: p.replace(/x/gi, "0"), to: p.replace(/x/gi, "9") }];
  return [];
}

/** The first range of postcodes a row covers (see postcodeRanges); null when there is none. */
export const postcodeRange = (postcode: string, note: string): PostcodeRange | null => postcodeRanges(postcode, note)[0] ?? null;

// Countries with 5-digit postcodes: only there has a shorter number lost its leading zeros (01067
// Dresden becomes 1067). An Austrian 1010 is whole.
const FIVE_DIGIT_POSTCODES = new Set("CZ SK DE PL FR IT ES FI EE HR BA RS ME MC SM VA UA TR SE GR".split(" "));

// What stands in a price cell for "no price here", as opposed to a price that cannot be read.
const NO_PRICE = new Set([
  ...["", "-", "–", "—", "n/a", "na", "n.a.", "on request", "upon request"],
  ...["na dotaz", "na dotaz.", "na vyžádání", "na požádání", "na poptávku", "dle dohody", "dle dotazu", "individuálně", "auf anfrage", "a. a.", "a.a."],
]);

export type PriceCell = { kind: "price"; amount: number } | { kind: "none" } | { kind: "text" };

// "946,500": a thousands separator, or a decimal one with a third decimal. "0,850" can only be the latter.
const THREE_DIGITS = /^-?[1-9]\d{0,2}[.,]\d{3}$/;

// The two readings of a price text such as "946,500": 946500 and 946.5; null for any other cell.
function twoReadings(v: CellValue | undefined): { thousands: number; decimals: number } | null {
  const figure = typeof v === "string" ? splitPrice(v)?.figure : undefined;
  // The ",-" of "1.046,-" is the decimal separator, so the other one parts thousands.
  if (!figure || !THREE_DIGITS.test(figure) || /[.,][-–—]/.test(v as string)) return null;
  return { thousands: Number(figure.replace(/[.,]/, "")), decimals: Number(figure.replace(",", ".")) };
}

// The reading closer to the table's usual price, by ratio; thousands when the table has none.
function readsAsDecimals({ thousands, decimals }: { thousands: number; decimals: number }, usual: number | null): boolean {
  if (usual === null) return false;
  const distance = (n: number) => Math.abs(Math.log(Math.abs(n) / usual));
  return distance(decimals) < distance(thousands);
}

/** The usual price of a table: the median of those that read one way only; null when there is none. */
export function usualPriceOf(cells: Iterable<CellValue | undefined>): number | null {
  const amounts: number[] = [];
  for (const v of cells) {
    if (twoReadings(v)) continue;
    const cell = parsePrice(v);
    if (cell.kind === "price" && cell.amount > 0) amounts.push(cell.amount);
  }
  return amounts.length ? median(amounts) : null;
}

/**
 * How parsePrice read a price that reads two ways ("946,500" is 946,500 or 946.50), for its warning:
 * always given, as the table's other prices make one reading likely, never sure. Null for any other cell.
 */
export function ambiguousReading(v: CellValue | undefined, usual: number | null): string | null {
  const readings = twoReadings(v);
  if (!readings) return null;
  return readsAsDecimals(readings, usual) ? 'with decimals ("946,500" as 946.50, not 946500)' : 'as thousands ("1,046" as 1046, not 1.05)';
}

/**
 * A price as the tariff writes it: a number, or text such as "1 046", "1.046,50", "1,046.50",
 * "1046 EUR", "1.046,-". A single separator before three digits is read by `usual`, the table's
 * usual price (usualPriceOf); without it, as thousands.
 */
export function parsePrice(v: CellValue | undefined, usual: number | null = null): PriceCell {
  if (v === undefined) return { kind: "none" };
  if (typeof v === "number") return Number.isFinite(v) ? { kind: "price", amount: roundCents(v) } : { kind: "text" };
  if (typeof v !== "string") return { kind: "text" };
  if (NO_PRICE.has(v.replace(/\s+/g, " ").trim().toLowerCase())) return { kind: "none" };
  const readings = twoReadings(v);
  if (readings) return { kind: "price", amount: roundCents(readsAsDecimals(readings, usual) ? readings.decimals : readings.thousands) };
  let s = splitPrice(v)?.figure;
  if (s === undefined) return { kind: "text" };
  if (s.includes(".") && s.includes(",")) {
    // The last separator is the decimal one.
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else {
    // Repeated, a separator parts thousands: "1.046.500".
    const thousands = /^-?[1-9]\d{0,2}(?:,\d{3})+$/.test(s) || /^-?[1-9]\d{0,2}(?:\.\d{3})+$/.test(s);
    s = thousands ? s.replace(/[.,]/g, "") : s.replace(",", ".");
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { kind: "text" };
  return { kind: "price", amount: roundCents(Number(s)) };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// A date cell as YYYY-MM-DD: a date, an Excel day number, "2026-01-01" or "1.1.2026"; undefined when unreadable.
function parseDate(v: CellValue | undefined): string | null | undefined {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    // Excel counts days from 1899-12-30; only plausible tariff years are taken as dates.
    if (v < 30000 || v > 80000) return undefined;
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (!s) return null;
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const dotted = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(s);
  const ymd = isoDate ? `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}` : dotted ? `${dotted[3]}-${pad2(Number(dotted[2]))}-${pad2(Number(dotted[1]))}` : null;
  // "31.04.2026" is no day: the database would refuse it.
  return ymd && isRealYmd(ymd) ? ymd : undefined;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const MAX_FINDING_ROWS = 20;

// Problems collected one per kind, column and message (two tables on two sheets can use the same
// column), each with how many rows have it and the first few.
export class Findings {
  private readonly byKey = new Map<string, TariffFinding>();

  add(level: FindingLevel, code: string, message: string, row?: number, column?: ColumnLetter) {
    const key = `${code}|${column ?? ""}|${message}`;
    let finding = this.byKey.get(key);
    if (!finding) {
      finding = { level, code, message, count: 0, rows: [], ...(column ? { column } : {}) };
      this.byKey.set(key, finding);
    }
    finding.count += 1;
    if (row !== undefined && finding.rows.length < MAX_FINDING_ROWS) finding.rows.push(row);
  }

  list(): TariffFinding[] {
    // Errors first: they are what stops an approval.
    return [...this.byKey.values()].sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  }
}

const bandName = (b: RailBand) => `column ${b.column} (${b.label})`;

// Rows of the same place, postcodes and terminals, by the days they are valid: two that follow one
// another (to 31.12., from 01.01.) are both right, two valid on the same day repeat each other.
class RowsSeen {
  private readonly periods = new Map<string, [from: string, to: string][]>();

  /** Whether an earlier row of the key was valid on any of the same days; the row is remembered. */
  repeats(key: string, from: string | null, to: string | null): boolean {
    const own: [string, string] = [from ?? "", to ?? "9999"];
    const earlier = this.periods.get(key) ?? [];
    const repeated = earlier.some(([f, t]) => f <= own[1] && own[0] <= t);
    this.periods.set(key, earlier);
    earlier.push(own);
    return repeated;
  }
}

// "Brno" and "Brno-střed", "Praha" and "Praha 4": one name is the other with something added.
const samePlace = (a: string, b: string) => {
  const [short, long] = [a, b].map((n) => n.trim().toLowerCase()).sort((x, y) => x.length - y.length) as [string, string];
  return short !== long && long.startsWith(short) && !/^\p{L}/u.test(long.slice(short.length));
};

/** Every price row of the sheet by the layout, and what the checks found. */
export function convertRail(sheet: Sheet, layout: RailLayout): { rows: RailRateRow[]; findings: TariffFinding[] } {
  const found = new Findings();
  const { columns: col, bands } = layout;
  const codes = bands.map(bandCode);
  const rows: RailRateRow[] = [];
  // One of each sheet row, for the checks: a row covering several postcode ranges is in `rows` once for each.
  const checked: RailRateRow[] = [];
  const seen = new RowsSeen();
  const byPostcode = new Map<string, RailRateRow[]>();

  if (!bands.length) found.add("error", "no_bands", "No price column is set: say which columns hold the prices.");
  // Prices are kept by container length and weight: two columns read the same would overwrite each other.
  codes.forEach((code, i) => {
    const first = codes.indexOf(code);
    if (first < i) {
      found.add(
        "error",
        "band_duplicate",
        `Price columns ${bands[first]!.column} and ${bands[i]!.column} are set to the same container length and weight; give each its own, or remove one.`,
        undefined,
        bands[i]!.column,
      );
    }
  });
  if (!layout.validFrom) found.add("error", "validity_missing", "The tariff's start date is missing: set the date it is valid from.");
  if (!layout.validTo) found.add("warning", "no_end_date", "The tariff has no end date: it prices until a newer version replaces it.");

  const last = layout.lastDataRow ?? Infinity;
  const rowNos = [...sheet.rows.keys()].filter((r) => r >= layout.firstDataRow && r <= last).sort((a, b) => a - b);
  const usual = usualPriceOf(rowNos.flatMap((r) => bands.map((b) => sheet.rows.get(r)![b.column])));
  let unknownCountry: string | null = null;
  for (const rowNo of rowNos) {
    const cells = sheet.rows.get(rowNo)!;
    const text = (c: ColumnLetter | null) => {
      if (!c) return "";
      if (!isErrorCell(cells[c])) return cellText(cells[c]);
      found.add("warning", "cell_error", `Cells of column ${c} that hold an Excel error such as #REF! were read as empty; correct them in the file.`, rowNo, c);
      return "";
    };
    const cellsOfBands = bands.map((b) => parsePrice(cells[b.column], usual));
    const hasPrice = cellsOfBands.some((p) => p.kind === "price");

    if (hasPrice && isErrorCell(cells[col.place])) {
      found.add("error", "place_error", "Rows with prices whose place is an Excel error such as #REF!: correct the cells in the file and upload it again.", rowNo, col.place);
      continue;
    }
    const place = cellText(cells[col.place]);
    // A blank or separator row; a footnote under the prices has no price either.
    if (!place && !hasPrice) continue;
    if (!place) {
      found.add("error", "place_missing", "Rows with prices but no place: the place column is empty. If they are below the table, set the last price row.", rowNo, col.place);
      continue;
    }
    // A heading, a remark, a place priced on request, or the headings repeated between or under the prices.
    if (!hasPrice) {
      found.add("warning", "row_without_prices", "Rows with a place but no price in any price column were left out (a heading, a remark, or prices on request or not readable as numbers?).", rowNo);
      continue;
    }

    const prices: Record<string, number> = {};
    cellsOfBands.forEach((p, i) => {
      const band = bands[i]!;
      const column = band.column;
      if (p.kind === "text") {
        found.add("warning", "price_not_number", `Prices in ${bandName(band)} that are not a number; those rows have no price for it.`, rowNo, band.column);
      } else if (p.kind === "none") {
        found.add("warning", "band_empty", `Rows without a price in ${bandName(band)}; those places have no price for it.`, rowNo, band.column);
      } else if (p.amount === 0) {
        found.add("warning", "price_zero", `Prices of 0 in ${bandName(band)} were read as no price for those places.`, rowNo, band.column);
      } else if (p.amount < 0) {
        found.add("error", "price_not_positive", `Prices below zero in ${bandName(band)}.`, rowNo, band.column);
      } else {
        // Of two columns set to the same container and weight, the first keeps its own prices.
        prices[codes[i]!] ??= p.amount;
        const currency = priceCurrency(sheet, rowNo, column);
        if (currency && currency !== layout.currency) {
          const fix = isTariffCurrency(currency)
            ? `set the tariff's currency to ${currency} if all its prices are in it, or correct the file`
            : `the app can't convert ${currency}, so no tariff can be in it; correct the file`;
          found.add("error", "price_currency", `Prices in ${bandName(band)} are in ${currency}, but the tariff is in ${layout.currency}: ${fix}.`, rowNo, column);
        }
        const reading = ambiguousReading(cells[column], usual);
        if (reading) {
          found.add("warning", "price_ambiguous", `Prices in ${bandName(band)} with one separator before three digits were read ${reading}; check them in the file.`, rowNo, column);
        }
        if (sheet.crossedOut?.get(rowNo)?.has(column)) {
          found.add("warning", "price_crossed_out", `Prices in ${bandName(band)} with crossed-out text in the file; they count as any other. Check whether they still hold.`, rowNo, column);
        }
        if (sheet.commented?.get(rowNo)?.has(column)) {
          found.add("warning", "price_comment", `Prices in ${bandName(band)} with a comment on the cell, which is not read. Check in the file what it says.`, rowNo, column);
        }
      }
    });

    let via = text(col.via);
    let emptyDepot = col.emptyDepot === col.via ? via : text(col.emptyDepot);
    if (col.via && col.via === col.emptyDepot) {
      const [first, second] = via.split("/").map((s) => s.trim());
      via = first ?? "";
      emptyDepot = second ?? via;
    }

    const dates = [col.validFrom, col.validTo].map((c) => {
      if (!c) return null;
      const date = parseDate(cells[c]);
      if (date === undefined) found.add("warning", "date_unreadable", `Dates in column ${c} that could not be read; those rows take the tariff's dates.`, rowNo, c);
      return date ?? null;
    });
    const [validFrom, validTo] = dates as [string | null, string | null];

    const countryCell = col.country ? cellText(cells[col.country]) : "";
    const country = countryCell ? readInlandCountry(countryCell) : layout.defaultCountry;
    if (!country) {
      unknownCountry ??= countryCell;
      found.add("error", "country_unknown", `Countries in column ${col.country} that are not known, such as "${unknownCountry.slice(0, 50)}"; those rows were left out. Write them as 2-letter codes, e.g. CZ.`, rowNo, col.country ?? undefined);
      continue;
    }
    const postcodeCell = col.postcode ? cells[col.postcode] : undefined;
    const postcode =
      typeof postcodeCell === "number" && Number.isInteger(postcodeCell) && postcodeCell > 0 && postcodeCell < 100000 && FIVE_DIGIT_POSTCODES.has(country)
        ? String(postcodeCell).padStart(5, "0")
        : text(col.postcode);
    const note = text(col.note);
    const ranges = postcodeRanges(postcode, note);
    if (postcode && !ranges.length) found.add("warning", "postcode_unreadable", "Postcodes that are not 5 digits; those rows are found by place name only.", rowNo, col.postcode ?? undefined);

    const row: RailRateRow = {
      rowNo,
      country,
      postcode,
      postcodeFrom: ranges[0]?.from ?? null,
      postcodeTo: ranges[0]?.to ?? null,
      place,
      region: text(col.region),
      via,
      emptyDepot,
      note,
      validFrom,
      validTo,
      prices,
    };

    // By the postcodes a row covers, not as they are written: 60200 and "602 00" are the same.
    const covers = ranges.length ? ranges.map((r) => `${r.from}-${r.to}`).join(",") : postcode;
    const route = [country, covers, via, emptyDepot].join("|").toLowerCase();
    const [from, to] = [validFrom ?? layout.validFrom, validTo ?? layout.validTo];
    if (seen.repeats(`${route}|${place.toLowerCase()}`, from, to)) {
      found.add("warning", "duplicate_row", "Rows repeating an earlier row's place, postcode and terminals.", rowNo);
    } else if (ranges.length) {
      const alike = byPostcode.get(route) ?? [];
      const twin = alike.some((r) => samePlace(r.place, place) && r.validFrom === validFrom && r.validTo === validTo && JSON.stringify(r.prices) === JSON.stringify(prices));
      byPostcode.set(route, alike);
      alike.push(row);
      if (twin) found.add("warning", "similar_row", "Rows with the postcode, terminals and prices of an earlier row whose place is named almost the same (Brno, Brno-střed); offered once.", rowNo);
    }

    if (validFrom && validTo && validTo < validFrom) {
      found.add("warning", "row_validity_reversed", "Rows whose own validity ends before it starts; they price on no day.", rowNo);
    } else if (
      (validFrom && ((layout.validFrom && validFrom < layout.validFrom) || (layout.validTo && validFrom > layout.validTo))) ||
      (validTo && ((layout.validTo && validTo > layout.validTo) || (layout.validFrom && validTo < layout.validFrom)))
    ) {
      found.add("warning", "row_validity_outside", "Rows whose own dates fall outside the tariff's validity.", rowNo);
    }

    checked.push(row);
    rows.push(row, ...ranges.slice(1).map((r) => ({ ...row, postcodeFrom: r.from, postcodeTo: r.to })));
  }

  if (!rows.length) found.add("error", "no_rows", "No price rows were read: check the first price row and the place column.");
  checkHeavierCheaper(checked, bands, codes, found);
  checkOutliers(checked, bands, codes, found);
  return { rows, findings: found.list() };
}

// Within one container length, a heavier band should not cost less than a lighter one.
function checkHeavierCheaper(rows: RailRateRow[], bands: RailBand[], codes: string[], found: Findings) {
  const groups = new Map<string, number[]>();
  bands.forEach((b, i) => {
    const key = `${b.minLengthFt}-${b.maxLengthFt}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const ordered = [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => (bands[a]!.maxGrossTonnes ?? Infinity) - (bands[b]!.maxGrossTonnes ?? Infinity)));
  for (const row of rows) {
    const cheaper = ordered.some((g) => {
      const amounts = g.map((i) => row.prices[codes[i]!]).filter((a): a is number => a !== undefined);
      return amounts.some((a, i) => i > 0 && a < amounts[i - 1]!);
    });
    if (cheaper) found.add("warning", "heavier_cheaper", "Rows where a heavier container costs less than a lighter one of the same length.", row.rowNo);
  }
}

// A price far from the band's usual level is often a typo (a missing or extra digit).
function checkOutliers(rows: RailRateRow[], bands: RailBand[], codes: string[], found: Findings) {
  bands.forEach((band, i) => {
    const code = codes[i]!;
    const amounts = rows.map((r) => r.prices[code]).filter((a): a is number => a !== undefined);
    if (amounts.length < 5) return;
    const mid = median(amounts);
    for (const row of rows) {
      const a = row.prices[code];
      if (a !== undefined && (a > mid * 4 || a < mid / 4)) {
        found.add("warning", "price_outlier", `Prices in ${bandName(band)} far from its usual level (median ${roundCents(mid).toLocaleString("en-US")}); check for a typo.`, row.rowNo, band.column);
      }
    }
  });
}

/** How many problem rows there are of each level. */
export function findingTotals(findings: TariffFinding[]): { errors: number; warnings: number } {
  return findings.reduce(
    (t, f) => (f.level === "error" ? { ...t, errors: t.errors + f.count } : { ...t, warnings: t.warnings + f.count }),
    { errors: 0, warnings: 0 },
  );
}
