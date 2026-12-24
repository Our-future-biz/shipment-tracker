import type {
  CollectionAreaRow,
  CollectionData,
  CollectionDistanceRow,
  CollectionLayout,
  CollectionMatrix,
  CollectionRateRow,
  CollectionRegionRow,
  ColumnLetter,
  TariffFinding,
} from "../interfaces/interfaces";
import { priceCurrency } from "./cellCurrency";
import { readInlandCountry } from "./countryNames";
import { Findings, ambiguousReading, parsePrice, postcodeRange, usualPriceOf } from "./railConvert";
import { zoneKey } from "./collectionPricing";
import { type CellValue, type Sheet, cellText, isErrorCell } from "./sheet";

// A collections tariff's file turned into data by its layout, and checked: the price tables row by
// row, and the tariff's own postcode → region list, distances or postcode areas. Every figure is
// read by code, never retyped by the AI.

// The rows a table covers: from its first data row to its last (or the end), the empty ones left out.
function tableRows(sheet: Sheet, firstDataRow: number, lastDataRow: number | null): [number, Record<ColumnLetter, CellValue>][] {
  const last = lastDataRow ?? sheet.rowCount;
  return [...sheet.rows.entries()].filter(([rowNo]) => rowNo >= firstDataRow && rowNo <= last).sort(([a], [b]) => a - b);
}

// A number in a text: digits, their thousands apart by a space or an apostrophe, or . and , in it.
const NUMBER = String.raw`\d{1,3}(?:(?:[^\S\r\n]|')\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*`;
const FIRST_NUMBER = new RegExp(`-?(?:${NUMBER})`);
// "31 - 50 kg", "0,1 m3 – 0,2 m3", "od 31 do 50", "31 bis 50".
const RANGE = new RegExp(`(${NUMBER})\\s*(?:kg|km|m3|m³|cbm)?\\s*(?:[-–—…]|\\.\\.+|až|do|to|bis|until)\\s*(${NUMBER})`, "i");

// The separators of a number read as those of a price: the last of two different ones is the decimal
// one, and one before exactly three digits stands for thousands ("1.250" is 1250) - but for a number
// under 1 ("0,125") and where `decimals` says the numbers are small, as volumes are.
function plainNumber(text: string, decimals: boolean): number | null {
  let s = text.replace(/[\s']/g, "");
  if (s.includes(".") && s.includes(",")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else {
    const thousands = /^-?[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*$/.exec(s);
    const several = (s.match(/[.,]/g) ?? []).length > 1;
    s = thousands && (several || !decimals) ? s.replace(/[.,]/g, "") : s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * A number as the tariff writes it: 5, "5", "do 5 kg", "0,12 m3", "1 500", "1.250"; of a range the
 * end it goes up to ("31 - 50 kg" is 50, the most the row is for). `decimals`: a separator before
 * three digits is a decimal one, as in a volume. Null when there is no number, or a range runs down.
 */
export function numberIn(v: CellValue | undefined, decimals = false): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  // "#DIV/0!" is no 0.
  if (typeof v !== "string" || isErrorCell(v)) return null;
  const range = RANGE.exec(v);
  if (range) {
    const [from, to] = [plainNumber(range[1]!, decimals), plainNumber(range[2]!, decimals)];
    return from !== null && to !== null && to > from ? to : null;
  }
  const match = FIRST_NUMBER.exec(v);
  return match ? plainNumber(match[0], decimals) : null;
}

// A number written with one separator before three digits: "1,250" is 1250 or 1.25.
const TWO_WAYS = /^-?[1-9]\d{0,2}([.,])\d{3}$/;
const figuresIn = (v: CellValue | undefined): string[] => (typeof v === "string" && !isErrorCell(v) ? [...v.matchAll(new RegExp(NUMBER, "g"))].map(([n]) => n.replace(/[\s']/g, "")) : []);
const readsTwoWays = (v: CellValue | undefined): boolean => figuresIn(v).some((n) => TWO_WAYS.test(n));

// What the other figures of a column say of the separator in "1,250": decimal in one with "0,500" or "12,5",
// thousands in one with "1,250.5" or "1.250,5"; null when they say nothing, or both.
function columnSeparator(cells: (CellValue | undefined)[]): "decimal" | "thousands" | null {
  const figures = cells.flatMap(figuresIn);
  const used = new Set(figures.flatMap((n) => TWO_WAYS.exec(n)?.[1] ?? []));
  const says = new Set<"decimal" | "thousands">();
  for (const n of figures) {
    const separators = n.match(/[.,]/g) ?? [];
    if (!separators.length || TWO_WAYS.test(n)) continue;
    const last = separators[separators.length - 1]!;
    if (separators.length === 1 && used.has(last)) says.add("decimal");
    if (separators.length > 1 && used.has(separators[0]!)) says.add("thousands");
  }
  return says.size === 1 ? [...says][0]! : null;
}

// How a column's "1,250" is read, for all its rows alike; `sure` when nothing else can be meant.
interface ColumnReading {
  decimals: boolean;
  sure: boolean;
}

/** Weights: they grow from row to row, so the reading in which they do; else what the column's other figures say; else thousands, as in prices. */
export function weightReading(cells: (CellValue | undefined)[]): ColumnReading {
  const grows = (decimals: boolean) => {
    const weights = cells.flatMap((v) => numberIn(v, decimals) ?? []);
    return weights.every((w, i) => i === 0 || w > weights[i - 1]!);
  };
  const [asDecimals, asThousands] = [grows(true), grows(false)];
  if (asDecimals !== asThousands) return { decimals: asDecimals, sure: true };
  return { decimals: columnSeparator(cells) === "decimal", sure: false };
}

// No haulage goes further than this, in km.
const FURTHEST_KM = 5000;

/** Distances: what the column's other figures say, no trip of 12,500 km, else the reading closer to the usual distance; else thousands. */
export function kmReading(cells: (CellValue | undefined)[]): ColumnReading {
  const said = columnSeparator(cells);
  if (said) return { decimals: said === "decimal", sure: false };
  const open = cells.filter(readsTwoWays);
  if (open.some((v) => (numberIn(v) ?? 0) > FURTHEST_KM)) return { decimals: true, sure: false };
  const known = cells.flatMap((v) => (readsTwoWays(v) ? [] : (numberIn(v) ?? []))).filter((km) => km > 0).sort((a, b) => a - b);
  const usual = known[Math.floor(known.length / 2)];
  const example = open.flatMap((v) => numberIn(v) ?? [])[0];
  if (!usual || !example) return { decimals: false, sure: false };
  return { decimals: Math.abs(Math.log(example / 1000 / usual)) < Math.abs(Math.log(example / usual)), sure: false };
}

const readAs = (decimals: boolean) => (decimals ? 'with decimals ("1,250" as 1.25, not 1250)' : 'as thousands ("1,250" as 1250, not 1.25)');

/** A postcode as 5 digits: 11000, "110 00", and 9435 read as "09435" (a number loses its leading 0); null when it is none. */
export function postcode5(v: CellValue | undefined): string | null {
  const digits = (typeof v === "number" ? String(v) : cellText(v)).replace(/\s/g, "");
  return /^\d{4,5}$/.test(digits) ? digits.padStart(5, "0") : null;
}

// A cell as the text of a code: numbers without decimals ("5", not "5.0"), text trimmed.
const codeText = (v: CellValue | undefined) => (typeof v === "number" && Number.isInteger(v) ? String(v) : cellText(v));

// A table's name in the findings: its label, and where it is when another table has the same one.
const ownNameOf = (m: CollectionMatrix, all: CollectionMatrix[]) => (all.some((o) => o !== m && o.label === m.label) ? `${m.label} (sheet "${m.sheet}", from row ${m.firstDataRow})` : m.label);

// A column used for two things gives figures from the wrong one, and nothing else would show it.
function checkColumns(what: string, columns: [use: string, column: ColumnLetter | null][], found: Findings): void {
  const uses = new Map<ColumnLetter, string>();
  for (const [use, column] of columns) {
    if (!column) continue;
    const first = uses.get(column);
    if (first === undefined) uses.set(column, use);
    else found.add("error", "column_used_twice", `${what}: column ${column} is set both as ${first} and as ${use}; give each its own`, undefined, column);
  }
}

// What the tables of a layout cannot be together: every consignment would be priced from the first of two.
function checkTables(layout: CollectionLayout, found: Findings): void {
  layout.matrices.forEach((m, i) => {
    const name = ownNameOf(m, layout.matrices);
    checkColumns(name, [["the weight", m.weightTo], ["the volume", m.volumeTo], ...m.zones.map((z): [string, ColumnLetter] => [`the prices of ${z.label}`, z.column])], found);
    const first = layout.matrices.findIndex((o) => o.country === m.country);
    if (first < i) {
      found.add("error", "matrix_country_twice", `${name}: ${ownNameOf(layout.matrices[first]!, layout.matrices)} is for ${m.country} too, and only the first of them would ever price; remove one or change its country`);
    }
    if (layout.zoneBy !== "postcode") return;
    const codes = new Set<string>();
    for (const z of m.zones) {
      const code = zoneKey(z.zone ?? "");
      if (codes.has(code)) found.add("error", "zone_twice", `${name}: two price columns are for zone ${z.zone}, and only the first of them would ever price; give each its own zone`, undefined, z.column);
      codes.add(code);
    }
  });
  const d = layout.zoneBy === "distance" ? layout.distances : null;
  if (d) checkColumns("Distance list", [["the first region", d.fromRegion], ["the second region", d.toRegion], ["the km", d.km]], found);
}

function readRates(sheets: Sheet[], layout: CollectionLayout, found: Findings): CollectionRateRow[] {
  const rates: CollectionRateRow[] = [];
  layout.matrices.forEach((m, matrix) => {
    const sheet = sheets.find((s) => s.name === m.sheet);
    if (!sheet) return;
    const name = ownNameOf(m, layout.matrices);
    let last = 0;
    let rows = 0;
    const lines = tableRows(sheet, m.firstDataRow, m.lastDataRow);
    // Tells whether "1,046" is 1046 or 1.046: the reading closer to the table's other prices.
    const usual = usualPriceOf(lines.flatMap(([, cells]) => m.zones.map((z) => cells[z.column])));
    const weights = weightReading(lines.map(([, cells]) => cells[m.weightTo]));
    for (const [rowNo, cells] of lines) {
      const weightCell = cells[m.weightTo];
      const priceCells = m.zones.map((z) => cells[z.column]);
      if (weightCell === undefined && priceCells.every((c) => c === undefined)) continue;
      const weight = numberIn(weightCell, weights.decimals);
      if (weight === null || weight <= 0) {
        found.add("error", "weight_not_number", `${name}: the weight in column ${m.weightTo} is not a number of kg`, rowNo, m.weightTo);
        continue;
      }
      if (weight <= last) found.add("error", "weight_not_increasing", `${name}: the weights must grow from row to row`, rowNo, m.weightTo);
      if (!weights.sure && readsTwoWays(weightCell)) {
        found.add("warning", "weight_ambiguous", `${name}: a weight in column ${m.weightTo} with one separator before three digits was read ${readAs(weights.decimals)}; check it in the file`, rowNo, m.weightTo);
      }
      last = Math.max(last, weight);
      const volume = m.volumeTo ? numberIn(cells[m.volumeTo], true) : null;
      if (m.volumeTo && (volume === null || volume <= 0)) found.add("warning", "volume_missing", `${name}: a row has no volume in column ${m.volumeTo}, so volume cannot count as its weight`, rowNo, m.volumeTo);
      const prices = m.zones.map((z, i): number | null => {
        const cell = parsePrice(priceCells[i], usual);
        if (cell.kind === "none") {
          found.add("warning", "price_missing", `${name}: no price in column ${z.column} (${z.label})`, rowNo, z.column);
          return null;
        }
        if (cell.kind === "text") {
          found.add("error", "price_not_number", `${name}: the price in column ${z.column} (${z.label}) is not a number`, rowNo, z.column);
          return null;
        }
        if (cell.amount <= 0) {
          found.add("error", "price_not_positive", `${name}: a price in column ${z.column} (${z.label}) is 0 or less`, rowNo, z.column);
          return null;
        }
        // One currency holds for the whole tariff: a price in another would be offered as that amount of it.
        const currency = priceCurrency(sheet, rowNo, z.column);
        if (currency && currency !== layout.currency) {
          found.add("error", "price_currency", `${name}: prices in column ${z.column} (${z.label}) are in ${currency}, the tariff in ${layout.currency}`, rowNo, z.column);
          return null;
        }
        const where = `${name}: a price in column ${z.column} (${z.label})`;
        const reading = ambiguousReading(priceCells[i], usual);
        if (reading) {
          found.add("warning", "price_ambiguous", `${where} with one separator before three digits was read ${reading}; check it in the file`, rowNo, z.column);
        }
        if (sheet.crossedOut?.get(rowNo)?.has(z.column)) {
          found.add("warning", "price_crossed_out", `${where} is crossed out in the file, but counts as any other; check whether it still holds`, rowNo, z.column);
        }
        if (sheet.commented?.get(rowNo)?.has(z.column)) {
          found.add("warning", "price_comment", `${where} has a comment on the cell, which is not read; check in the file what it says`, rowNo, z.column);
        }
        return cell.amount;
      });
      rates.push({ matrix, rowNo, weightToKg: weight, volumeToCbm: volume !== null && volume > 0 ? volume : null, prices });
      rows += 1;
    }
    if (!rows) found.add("error", "no_rates", `${name}: no price rows found between row ${m.firstDataRow} and ${m.lastDataRow ?? "the end"}`);
  });
  return rates;
}

// The country a row of a list names: null, with a finding, for one that cannot be read as a country -
// it must not quietly become the default one. An empty cell takes the default.
function rowCountry(cell: CellValue | undefined, codes: Map<string, string>, defaultCountry: string): string | null {
  const text = codeText(cell);
  if (!text) return defaultCountry;
  return codes.get(text.toUpperCase()) ?? readInlandCountry(text);
}

function readRegions(sheets: Sheet[], layout: CollectionLayout, found: Findings): CollectionRegionRow[] {
  const t = layout.regions;
  const sheet = t && sheets.find((s) => s.name === t.sheet);
  if (!t || !sheet) return [];
  const codes = new Map(Object.entries(t.countryCodes).map(([k, v]) => [k.trim().toUpperCase(), v]));
  const regions: CollectionRegionRow[] = [];
  let unknownCountry = false;
  for (const [rowNo, cells] of tableRows(sheet, t.firstDataRow, t.lastDataRow)) {
    const postcode = postcode5(cells[t.postcode]);
    const region = codeText(cells[t.region]);
    if (!postcode || !region) {
      found.add("warning", "region_row_unreadable", "Postcode → region list: a row without a 5-digit postcode or a region is left out", rowNo);
      continue;
    }
    const country = rowCountry(t.country ? cells[t.country] : undefined, codes, t.defaultCountry);
    if (!country) {
      unknownCountry = true;
      found.add("error", "country_unknown", `Postcode → region list: the country in column ${t.country} is not a known one; correct it in the file, or say under Country codes what it stands for`, rowNo, t.country!);
      continue;
    }
    regions.push({ rowNo, postcode, region, country, place: t.place ? cellText(cells[t.place]) : "" });
  }
  if (!regions.length && !unknownCountry) found.add("error", "no_regions", "The postcode → region list has no rows: zones by distance cannot be found");
  // A postcode listed again in another region: counted once, at the sheet row where that happens.
  const firstRegion = new Map<string, string>();
  const reported = new Set<string>();
  for (const r of regions) {
    // The same 5 digits are two places in two countries.
    const key = `${r.country}|${r.postcode}`;
    const first = firstRegion.get(key);
    if (first === undefined) firstRegion.set(key, r.region);
    else if (first !== r.region && !reported.has(key)) {
      reported.add(key);
      found.add("warning", "postcode_in_two_regions", "Some postcodes are in more than one region; the first row of each is used, as the tariff's own calculator does", r.rowNo, t.postcode);
    }
  }
  return regions;
}

function readDistances(sheets: Sheet[], layout: CollectionLayout, found: Findings): CollectionDistanceRow[] {
  const t = layout.distances;
  const sheet = t && sheets.find((s) => s.name === t.sheet);
  if (!t || !sheet) return [];
  const distances: CollectionDistanceRow[] = [];
  const seen = new Map<string, number>();
  const rows = tableRows(sheet, t.firstDataRow, t.lastDataRow);
  const { decimals } = kmReading(rows.map(([, cells]) => cells[t.km]));
  for (const [rowNo, cells] of rows) {
    const fromRegion = codeText(cells[t.fromRegion]);
    const toRegion = codeText(cells[t.toRegion]);
    const km = numberIn(cells[t.km], decimals);
    if (!fromRegion || !toRegion || km === null || km < 0) {
      found.add("warning", "distance_row_unreadable", "Distance list: a row without both regions and a number of km is left out", rowNo);
      continue;
    }
    if (readsTwoWays(cells[t.km])) found.add("warning", "km_ambiguous", `Distance list: km with one separator before three digits were read ${readAs(decimals)}; check them in the file`, rowNo, t.km);
    // A pair listed again: its first row counts, and only that one is kept, so the same km is found every time.
    const pair = JSON.stringify([fromRegion, toRegion]);
    const first = seen.get(pair);
    if (first !== undefined) {
      if (first !== Math.round(km)) found.add("warning", "distance_twice", "Distance list: some pairs of regions are listed again with other km; the first row of each is used", rowNo, t.km);
      continue;
    }
    seen.set(pair, Math.round(km));
    distances.push({ fromRegion, toRegion, km: Math.round(km) });
  }
  if (!distances.length) found.add("error", "no_distances", "The distance list has no rows: zones by distance cannot be found");
  return distances;
}

// The postcodes one cell of the areas covers: a postcode, "1xxxx", or its first digits alone ("10" is
// 10000–10999). `digits`: how many digits the column's short numbers have at most - a
// shorter one has lost its leading zero in Excel, or not, so it is not guessed at.
function areaRange(v: CellValue | undefined, digits: number): { from: string; to: string } | null {
  const whole = postcode5(v);
  if (whole) return { from: whole, to: whole };
  const text = codeText(v).replace(/\s/g, "");
  if (!/^\d{1,3}$/.test(text)) return postcodeRange(text, "");
  if (typeof v === "number" && text.length < digits) return null;
  return { from: text.padEnd(5, "0"), to: text.padEnd(5, "9") };
}

function readAreas(sheets: Sheet[], layout: CollectionLayout, found: Findings): CollectionAreaRow[] {
  const t = layout.areas;
  const sheet = t && sheets.find((s) => s.name === t.sheet);
  if (!t || !sheet) return [];
  const areas: CollectionAreaRow[] = [];
  let unknownCountry = false;
  const rows = tableRows(sheet, t.firstDataRow, t.lastDataRow);
  const digits = rows
    .flatMap(([, cells]) => [cells[t.postcodeFrom], t.postcodeTo ? cells[t.postcodeTo] : undefined])
    .reduce<number>((most, v) => (typeof v === "number" && v < 1000 ? Math.max(most, String(v).length) : most), 0);
  for (const [rowNo, cells] of rows) {
    const zone = codeText(cells[t.zone]);
    const from = areaRange(cells[t.postcodeFrom], digits);
    const to = t.postcodeTo ? areaRange(cells[t.postcodeTo], digits) : from;
    if (!zone || !from || !to || to.to < from.from) {
      found.add("warning", "area_row_unreadable", "Postcode areas: a row without a postcode range and a zone is left out", rowNo);
      continue;
    }
    const country = rowCountry(t.country ? cells[t.country] : undefined, new Map(), t.defaultCountry);
    if (!country) {
      unknownCountry = true;
      found.add("error", "country_unknown", `Postcode areas: the country in column ${t.country} is not a known one; correct it in the file`, rowNo, t.country!);
      continue;
    }
    areas.push({ rowNo, postcodeFrom: from.from, postcodeTo: to.to, zone, country });
  }
  if (!areas.length && !unknownCountry) found.add("error", "no_areas", "The postcode areas have no rows: zones by postcode cannot be found");
  return areas;
}

// The countries of a list that no price table is for, each with how many of its postcodes (or areas) are there.
function checkCountries(rows: { rowNo: number; country: string; key: string }[], what: [one: string, many: string], priced: Set<string>, column: ColumnLetter | null, found: Findings): void {
  const missing = new Map<string, { firstRow: number; keys: Set<string> }>();
  for (const { rowNo, country, key } of rows) {
    if (priced.has(country)) continue;
    const at = missing.get(country) ?? { firstRow: rowNo, keys: new Set<string>() };
    at.keys.add(key);
    missing.set(country, at);
  }
  for (const [country, { firstRow, keys }] of missing) {
    const count = keys.size === 1 ? `1 ${what[0]} is` : `${keys.size.toLocaleString("en-US")} ${what[1]} are`;
    found.add("warning", "country_without_table", `${count} in ${country}, which has no price table: nothing is offered there`, firstRow, column ?? undefined);
  }
}

// The lists must name each other: a country no price table is for, a zone no price column is for, or a region without any distance, is
// a postcode that never gets a price - each reported once, at its first row.
function checkLists(layout: CollectionLayout, data: Omit<CollectionData, "rates">, found: Findings): void {
  const zones = new Map(layout.matrices.map((m) => [m.country, new Set(m.zones.map((z) => zoneKey(z.zone ?? "")))]));
  const priced = new Set(zones.keys());
  checkCountries(data.regions.map((r) => ({ ...r, key: r.postcode })), ["postcode", "postcodes"], priced, layout.regions?.country ?? null, found);
  checkCountries(data.areas.map((a) => ({ ...a, key: `${a.postcodeFrom}-${a.postcodeTo}` })), ["postcode area", "postcode areas"], priced, layout.areas?.country ?? null, found);
  const missing = new Set<string>();
  for (const a of data.areas) {
    const known = zones.get(a.country);
    const key = `${a.country}|${zoneKey(a.zone)}`;
    if (!known || known.has(zoneKey(a.zone)) || missing.has(key)) continue;
    missing.add(key);
    found.add("warning", "zone_without_column", "Postcode areas: some zones have no price column in the table of their country, so their postcodes get no price", a.rowNo, layout.areas!.zone);
  }
  if (!data.distances.length) return;
  const reached = new Set(data.distances.flatMap((d) => [d.fromRegion, d.toRegion]));
  for (const r of data.regions) {
    if (!priced.has(r.country) || reached.has(r.region)) continue;
    reached.add(r.region);
    found.add("warning", "region_without_distance", "Postcode → region list: some regions are not in the distance list, so their postcodes get no price", r.rowNo, layout.regions!.region);
  }
}

/** Everything the file holds by the layout, and what the checks found. */
export function convertCollection(sheets: Sheet[], layout: CollectionLayout): { data: CollectionData; findings: TariffFinding[] } {
  const found = new Findings();
  if (!layout.validFrom) found.add("error", "validity_missing", "The tariff's start date is missing: set the date it is valid from.");
  if (!layout.validTo) found.add("warning", "no_end_date", "The tariff has no end date: it prices until a newer version replaces it.");
  checkTables(layout, found);
  const rates = readRates(sheets, layout, found);
  const byDistance = layout.zoneBy === "distance";
  const regions = byDistance ? readRegions(sheets, layout, found) : [];
  const distances = byDistance ? readDistances(sheets, layout, found) : [];
  const areas = byDistance ? [] : readAreas(sheets, layout, found);
  // A table for a country nobody in the list is in can never be used.
  const countries = new Set([...regions.map((r) => r.country), ...areas.map((a) => a.country)]);
  for (const m of layout.matrices) {
    if (countries.size && !countries.has(m.country)) found.add("warning", "matrix_country_unused", `${ownNameOf(m, layout.matrices)}: no postcode of the tariff is in ${m.country}, so the table is never used`);
  }
  checkLists(layout, { regions, distances, areas }, found);
  return { data: { rates, regions, distances, areas }, findings: found.list() };
}
