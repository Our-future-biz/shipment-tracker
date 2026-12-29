import { describe, expect, it, vi } from "vitest";

// The sheet reader names its upload errors with Encore's APIError; a unit test has no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { RailBand, RailLayout } from "../interfaces/interfaces";
import { Findings, ambiguousReading, bandCode, convertRail, findingTotals, parsePrice, postcodeRange, postcodeRanges, usualPriceOf } from "../lib/railConvert";
import type { CellValue, Sheet } from "../lib/sheet";

const band = (column: string, label: string, minLengthFt: number, maxLengthFt: number, maxGrossTonnes: number | null): RailBand => ({
  column,
  label,
  minLengthFt,
  maxLengthFt,
  maxGrossTonnes,
});

// A small price list laid out like an operator's real one: title and terms above the headings,
// Via/Depot in one column, seven container/weight bands, a notice column and row validity.
const BANDS = [
  band("E", "20' 0<14 t", 20, 20, 14),
  band("F", "20'<25 t", 20, 20, 25),
  band("G", "20'<32 t", 20, 20, 32),
  band("H", "21'-29' 0<32 t", 21, 29, 32),
  band("I", "30' 0<34 t", 30, 30, 34),
  band("J", "40' 0<27 t", 40, 40, 27),
  band("K", "40'<34 t", 40, 40, 34),
];

const LAYOUT: RailLayout = {
  sheet: "Road",
  headerRow: 3,
  firstDataRow: 4,
  lastDataRow: null,
  columns: { country: "A", postcode: "B", place: "C", region: "O", via: "D", emptyDepot: "D", note: "L", validFrom: "M", validTo: "N" },
  bands: BANDS,
  currency: "EUR",
  validFrom: "2026-01-01",
  validTo: "2026-12-31",
  defaultCountry: "CZ",
  conditions: [],
  links: [],
  name: "Hamburg – Czechia",
};

const JAN1 = new Date(Date.UTC(2026, 0, 1));
const DEC31 = new Date(Date.UTC(2026, 11, 31));
const prices = (...amounts: (CellValue | undefined)[]) =>
  Object.fromEntries(amounts.map((a, i) => [BANDS[i]!.column, a]).filter(([, a]) => a !== undefined));

const sheetOf = (rows: Record<number, Record<string, CellValue | undefined>>): Sheet => {
  const map = new Map<number, Record<string, CellValue>>();
  for (const [rowNo, cells] of Object.entries(rows)) {
    map.set(Number(rowNo), Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== undefined)) as Record<string, CellValue>);
  }
  return { name: "Road", rowCount: Math.max(...map.keys()), rows: map, links: [] };
};

const ROW_OK = { A: "CZ", B: "36235", C: "Abertamy", D: "Usti/Usti", ...prices(746, 866, 944, 1046, 1095, 1060, 1184), M: JAN1, N: DEC31 };

describe("bandCode", () => {
  it("names a band by its lengths and weight", () => {
    expect(BANDS.map(bandCode)).toEqual(["20ft-14t", "20ft-25t", "20ft-32t", "21-29ft-32t", "30ft-34t", "40ft-27t", "40ft-34t"]);
    expect(bandCode(band("A", "40'", 40, 40, null))).toBe("40ft-any");
    expect(bandCode(band("A", "20' 32.5 t", 20, 20, 32.5))).toBe("20ft-32.5t");
  });
});

describe("postcodeRange", () => {
  it("covers a postcode, a 1xxxx area, or the range a note names", () => {
    expect(postcodeRange("36235", "")).toEqual({ from: "36235", to: "36235" });
    expect(postcodeRange("362 35", "")).toEqual({ from: "36235", to: "36235" });
    expect(postcodeRange("1xxxx", "")).toEqual({ from: "10000", to: "19999" });
    expect(postcodeRange("11000", "ZIP 10000-19900")).toEqual({ from: "10000", to: "19900" });
    expect(postcodeRange("", "PSČ 300 00 – 326 00")).toEqual({ from: "30000", to: "32600" });
    expect(postcodeRange("A-1010", "")).toBeNull();
    expect(postcodeRange("", "")).toBeNull();
  });
});

describe("postcodeRanges", () => {
  it("reads every range a note names", () => {
    expect(postcodeRanges("11000", "ZIP 10000-19900, 250 00 – 259 99 and 27300")).toEqual([
      { from: "10000", to: "19900" },
      { from: "25000", to: "25999" },
      { from: "27300", to: "27300" },
    ]);
    expect(postcodeRanges("", "ZIP 10000-19900; PSČ 30000-32600")).toHaveLength(2);
    expect(postcodeRanges("60200", "ZIP 19900-10000")).toEqual([{ from: "60200", to: "60200" }]);
    // A weight or a price after the range is no postcode.
    for (const note of ["ZIP 10000-19900, 24000 kg max", "ZIP 10000-19900, 24000 CZK", "ZIP 10000-19900 + 12000 €"]) expect(postcodeRanges("", note), note).toEqual([{ from: "10000", to: "19900" }]);
  });
});

describe("parsePrice", () => {
  const amount = (v: CellValue, usual?: number) => {
    const cell = parsePrice(v, usual);
    return cell.kind === "price" ? cell.amount : cell.kind;
  };

  it("reads three digits after one separator as thousands, unless the figure or the table's usual price says otherwise", () => {
    expect(amount("946,500")).toBe(946_500);
    expect(amount("946,500", 900)).toBe(946.5);
    expect(amount("946.500", 900)).toBe(946.5);
    expect(amount("946.500", 800_000)).toBe(946_500);
    expect(amount("1,046", 946.5)).toBe(1046);
    expect(amount("-1,046", 946.5)).toBe(-1046);
    expect(amount("0,850")).toBe(0.85);
    expect(amount("0.850")).toBe(0.85);
    expect(amount("1,046,500")).toBe(1_046_500);
    expect(amount("1.046,500")).toBe(1046.5);
  });

  it("takes no container heading for a price, and knows Czech and German for on request", () => {
    expect(["20'", "40' HC", "20 DC", "100 kr"].map((v) => amount(v))).toEqual(["text", "text", "text", "text"]);
    expect(["na dotaz", "Na dotaz", "auf Anfrage", "on request", "n/a"].map((v) => amount(v))).toEqual(["none", "none", "none", "none", "none"]);
  });

  it("takes a table's usual price from those that read one way only", () => {
    expect(usualPriceOf(["946,500", "900,50", 1100, "on request", 0, undefined])).toBe(1000.25);
    expect(usualPriceOf(["946,500", "20'", undefined])).toBeNull();
  });

  it("says of every price that reads two ways how it was read", () => {
    expect(ambiguousReading("1,046", 946.5)).toContain('"1,046" as 1046');
    expect(ambiguousReading("946,500", 900)).toContain('"946,500" as 946.50');
    expect(["0,850", "1.046,50", "1.046,-", "1,046,500", 1046].map((v) => ambiguousReading(v, null))).toEqual([null, null, null, null, null]);
  });
});

describe("Findings", () => {
  it("keeps the same problem of two tables apart by its message", () => {
    const found = new Findings();
    found.add("warning", "price_missing", "CZ: no price in column C", 4, "C");
    found.add("warning", "price_missing", "SK: no price in column C", 9, "C");
    found.add("warning", "price_missing", "SK: no price in column C", 10, "C");
    expect(found.list().map((f) => [f.message, f.rows])).toEqual([
      ["CZ: no price in column C", [4]],
      ["SK: no price in column C", [9, 10]],
    ]);
  });
});

describe("convertRail", () => {
  const codesOf = (rows: Record<number, Record<string, CellValue | undefined>>, over: Partial<RailLayout> = {}, sheet: Partial<Sheet> = {}) => {
    const result = convertRail({ ...sheetOf(rows), ...sheet }, { ...LAYOUT, ...over });
    return { rows: result.rows, codes: result.findings.map((f) => f.code), findings: result.findings };
  };

  it("reads every price row: terminals split, postcode range, dates and prices by band", () => {
    const sheet = sheetOf({
      1: { A: "Rail/Road Price List 2026" },
      2: { A: "ALLIN RATE including road tolls" },
      3: { A: "Country", B: "PLZ", C: "Destination", D: "Via/Depot", E: "20' 0<14 t", L: "Notice", M: "Valid from", N: "Valid till", O: "Region" },
      4: ROW_OK,
      5: {},
      6: { A: "CZ", B: "11000", C: "Praha", D: "Praha/Praha", ...prices(560, 679, 719, 822, 850, 875, 941), L: "ZIP 10000-19900", M: "01.01.2026", N: "2026-12-31", O: "Praha" },
      7: { A: "cz", B: "1xxxx", C: "Praha CFS", D: "Praha", ...prices("460", "1 046", "1.046,50", "1,046.50", "1046 EUR", "€ 1046", "-") },
    });
    const { rows, findings } = convertRail(sheet, LAYOUT);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      rowNo: 4,
      country: "CZ",
      postcode: "36235",
      postcodeFrom: "36235",
      postcodeTo: "36235",
      place: "Abertamy",
      region: "",
      via: "Usti",
      emptyDepot: "Usti",
      note: "",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      prices: { "20ft-14t": 746, "20ft-25t": 866, "20ft-32t": 944, "21-29ft-32t": 1046, "30ft-34t": 1095, "40ft-27t": 1060, "40ft-34t": 1184 },
    });
    expect(rows[1]).toMatchObject({ place: "Praha", postcodeFrom: "10000", postcodeTo: "19900", note: "ZIP 10000-19900", region: "Praha", validFrom: "2026-01-01" });
    expect(rows[2]).toMatchObject({
      country: "CZ",
      postcodeFrom: "10000",
      postcodeTo: "19999",
      via: "Praha",
      emptyDepot: "Praha",
      validFrom: null,
      prices: { "20ft-14t": 460, "20ft-25t": 1046, "20ft-32t": 1046.5, "21-29ft-32t": 1046.5, "30ft-34t": 1046, "40ft-27t": 1046 },
    });
    // "-" is no price: only the band-empty note, nothing worse.
    expect(findings.map((f) => f.code)).toEqual(["band_empty"]);
    expect(findings[0]).toMatchObject({ level: "warning", column: "K", count: 1, rows: [7] });
  });

  it("splits via and depot only when one column holds both", () => {
    const layout = { ...LAYOUT, columns: { ...LAYOUT.columns, emptyDepot: "P" } };
    const { rows } = convertRail(sheetOf({ 4: { ...ROW_OK, D: "Praha", P: "Melnik" } }), layout);
    expect(rows[0]).toMatchObject({ via: "Praha", emptyDepot: "Melnik" });
  });

  it("takes the default country when the sheet has none", () => {
    const layout = { ...LAYOUT, columns: { ...LAYOUT.columns, country: null }, defaultCountry: "SK" };
    expect(convertRail(sheetOf({ 4: ROW_OK }), layout).rows[0]!.country).toBe("SK");
  });

  it("flags text prices, duplicates, heavier-cheaper rows and odd postcodes, keeping the rows", () => {
    const sheet = sheetOf({
      4: ROW_OK,
      5: ROW_OK,
      6: { ...ROW_OK, C: "Adamov", B: "AT-1010", ...prices(746, 700, 944, "on demand", 1095, 1060, 1184) },
    });
    const { rows, findings } = convertRail(sheet, LAYOUT);
    expect(rows).toHaveLength(3);
    expect(rows[2]!.prices).not.toHaveProperty("21-29ft-32t");
    const byCode = Object.fromEntries(findings.map((f) => [f.code, f]));
    expect(byCode.duplicate_row).toMatchObject({ level: "warning", count: 1, rows: [5] });
    expect(byCode.heavier_cheaper).toMatchObject({ level: "warning", count: 1, rows: [6] });
    expect(byCode.price_not_number).toMatchObject({ level: "warning", column: "H", rows: [6] });
    expect(byCode.postcode_unreadable).toMatchObject({ level: "warning", column: "B", rows: [6] });
    expect(findingTotals(findings)).toEqual({ errors: 0, warnings: 4 });
  });

  it("errors on prices without a place and below zero; reads 0 as no price; skips footnotes and headings", () => {
    const sheet = sheetOf({
      4: ROW_OK,
      5: { ...ROW_OK, C: undefined },
      6: { ...ROW_OK, C: "Zvole", ...prices(0, 866, 944, 1046, 1095, 1060, 1184) },
      7: { A: "Prices are without VAT" },
      8: { ...ROW_OK, C: "Brno", ...prices(-5, 866, 944, 1046, 1095, 1060, 1184) },
      9: { C: "Region Jihomoravsky" },
    });
    const { rows, findings } = convertRail(sheet, LAYOUT);
    expect(rows.map((r) => r.rowNo)).toEqual([4, 6, 8]);
    expect(rows[1]!.prices).not.toHaveProperty("20ft-14t");
    const byCode = Object.fromEntries(findings.map((f) => [f.code, f]));
    expect(byCode.place_missing).toMatchObject({ level: "error", rows: [5] });
    expect(byCode.price_zero).toMatchObject({ level: "warning", column: "E", rows: [6] });
    expect(byCode.price_not_positive).toMatchObject({ level: "error", column: "E", rows: [8] });
    expect(byCode.row_without_prices).toMatchObject({ level: "warning", rows: [9] });
    expect(findings[0]!.level).toBe("error");
    expect(findingTotals(findings).errors).toBe(2);
  });

  it("reads only to the last price row when one is set", () => {
    const sheet = sheetOf({ 4: ROW_OK, 5: { ...ROW_OK, C: "Brno" }, 7: { E: 12, F: "*" } });
    const { rows, findings } = convertRail(sheet, { ...LAYOUT, lastDataRow: 5 });
    expect(rows.map((r) => r.rowNo)).toEqual([4, 5]);
    expect(findings.filter((f) => f.level === "error")).toEqual([]);
  });

  it("errors when two price columns are set to the same container and weight", () => {
    const { findings } = convertRail(sheetOf({ 4: ROW_OK }), { ...LAYOUT, bands: [...LAYOUT.bands, { ...LAYOUT.bands[0]!, column: "L" }] });
    expect(findings.find((f) => f.code === "band_duplicate")).toMatchObject({ level: "error", column: "L", message: expect.stringContaining("E and L") });
  });

  it("reads prices written with ',-', keeps a postcode's leading zero and refuses days that do not exist", () => {
    const sheet = sheetOf({ 4: { ...ROW_OK, B: 1067, E: "1.046,-", M: "31.04.2026" } });
    const { rows, findings } = convertRail(sheet, LAYOUT);
    expect(rows[0]).toMatchObject({ postcode: "01067", postcodeFrom: "01067", validFrom: null, prices: expect.objectContaining({ "20ft-14t": 1046 }) });
    expect(findings.find((f) => f.code === "date_unreadable")).toMatchObject({ rows: [4] });
  });

  it("warns on unreadable dates and rows dated outside the tariff's validity", () => {
    const sheet = sheetOf({
      4: { ...ROW_OK, M: "soon" },
      5: { ...ROW_OK, C: "Brno", N: new Date(Date.UTC(2027, 5, 30)) },
      6: { ...ROW_OK, C: "Zlin", M: 46023 },
    });
    const { rows, findings } = convertRail(sheet, LAYOUT);
    expect(rows[0]!.validFrom).toBeNull();
    expect(rows[2]!.validFrom).toBe("2026-01-01");
    const byCode = Object.fromEntries(findings.map((f) => [f.code, f]));
    expect(byCode.date_unreadable).toMatchObject({ column: "M", rows: [4] });
    expect(byCode.row_validity_outside).toMatchObject({ rows: [5] });
  });

  it("warns on a price far from its band's usual level", () => {
    const rows: Record<number, Record<string, CellValue>> = {};
    for (let r = 4; r < 14; r++) rows[r] = { ...ROW_OK, C: `Place ${r}` };
    rows[10] = { ...ROW_OK, C: "Typo", E: 7460 };
    const { findings } = convertRail(sheetOf(rows), LAYOUT);
    const outlier = findings.find((f) => f.code === "price_outlier");
    expect(outlier).toMatchObject({ level: "warning", column: "E", count: 1, rows: [10] });
  });

  it("errors when nothing is read, no price column is set or the start date is missing", () => {
    const { rows, findings } = convertRail(sheetOf({ 1: { A: "Title" } }), { ...LAYOUT, bands: [], validFrom: null, validTo: null });
    expect(rows).toEqual([]);
    expect(findings.filter((f) => f.level === "error").map((f) => f.code).sort()).toEqual(["no_bands", "no_rows", "validity_missing"]);
    expect(findings.find((f) => f.code === "no_end_date")?.level).toBe("warning");
  });

  it("stops a price in another currency than the tariff's, written with it or shown by its cell's format", () => {
    const written = codesOf({ 4: { ...ROW_OK, E: "800 USD" }, 5: { ...ROW_OK, C: "Brno", E: "746 EUR" } });
    expect(written.findings).toEqual([expect.objectContaining({ level: "error", code: "price_currency", column: "E", rows: [4], message: expect.stringContaining("in USD, but the tariff is in EUR") })]);
    const formatted = codesOf({ 4: ROW_OK }, {}, { currencies: new Map([[4, { E: "CZK", F: "EUR" }]]) });
    expect(formatted.findings).toEqual([expect.objectContaining({ level: "error", code: "price_currency", column: "E" })]);
  });

  it("advises to change the tariff's currency only to one a tariff may be in", () => {
    const fixFor = (price: string) => codesOf({ 4: { ...ROW_OK, E: price } }).findings.find((f) => f.code === "price_currency")?.message;
    expect(fixFor("800 USD")).toContain("set the tariff's currency to USD");
    for (const code of ["BGN", "AED"]) {
      expect(fixFor(`500 ${code}`)).toContain(`the app can't convert ${code}`);
      expect(fixFor(`500 ${code}`)).not.toContain("set the tariff's currency");
    }
  });

  it("reads a country by its name or code, takes the default only for an empty cell and stops an unknown one", () => {
    const { rows, findings } = codesOf({
      4: { ...ROW_OK, A: "Slovensko" },
      5: { ...ROW_OK, A: "SVK", C: "Nitra" },
      6: { ...ROW_OK, A: undefined },
      7: { ...ROW_OK, A: "Neverland" },
    });
    expect(rows.map((r) => r.country)).toEqual(["SK", "SK", "CZ"]);
    expect(findings).toEqual([expect.objectContaining({ level: "error", code: "country_unknown", rows: [7], message: expect.stringContaining('"Neverland"') })]);
  });

  it("reads a price that reads two ways as the one closer to the table's others, always with a warning", () => {
    const priceOf = (E: string, others: Record<string, CellValue | undefined>) => {
      const { rows, findings } = codesOf({ 4: { A: "CZ", B: "36235", C: "Abertamy", E, ...others } });
      return [rows[0]!.prices["20ft-14t"], findings.find((f) => f.code === "price_ambiguous")?.message];
    };
    expect(priceOf("946,500", {})).toEqual([946_500, expect.stringContaining("as thousands")]);
    expect(priceOf("1,046", { F: "946,50" })).toEqual([1046, expect.stringContaining("as thousands")]);
    expect(priceOf("946,500", { F: "950,5" })).toEqual([946.5, expect.stringContaining("with decimals")]);
  });

  it("reads SR and CR as Czech price lists mean them, and no repeated heading in feet as prices", () => {
    const feet = Object.fromEntries(BANDS.map((b, i) => [b.column, ["20 ft", "40 ft.", "45 ft HC"][i % 3]!]));
    const { rows } = codesOf({ 4: { ...ROW_OK, A: "SR" }, 5: { ...ROW_OK, A: "ČR", C: "Brno" }, 6: { ...ROW_OK, A: "CR", C: "Zlin" }, 7: { A: "CZ", C: "Destination", ...feet } });
    expect(rows.map((r) => [r.place, r.country])).toEqual([["Abertamy", "SK"], ["Brno", "CZ"], ["Zlin", "CZ"]]);
  });

  it("leaves out the headings of a second table, repeated headings and places priced on request", () => {
    const heading = Object.fromEntries(BANDS.map((b) => [b.column, b.label]));
    const onRequest = Object.fromEntries(BANDS.map((b) => [b.column, "na dotaz"]));
    const { rows, findings } = codesOf({ 4: ROW_OK, 5: { A: "Country", C: "Destination", ...heading }, 6: { C: "POD", E: "20'", F: "40'" }, 7: { A: "CZ", C: "Zlin", ...onRequest } });
    expect(rows.map((r) => r.rowNo)).toEqual([4]);
    expect(findings).toEqual([expect.objectContaining({ code: "row_without_prices", rows: [5, 6, 7] })]);
  });

  it("stops a place that is an Excel error, and reads one elsewhere as empty", () => {
    const { rows, findings } = codesOf({ 4: { ...ROW_OK, C: "#REF!" }, 5: { ...ROW_OK, D: "#N/A" } });
    expect(rows.map((r) => [r.rowNo, r.via])).toEqual([[5, ""]]);
    expect(findings.map((f) => [f.level, f.code, f.count])).toEqual([
      ["error", "place_error", 1],
      ["warning", "cell_error", 1],
    ]);
  });

  it("gives a row once for each postcode range of its note", () => {
    const { rows, codes } = codesOf({ 4: { ...ROW_OK, L: "ZIP 36000-36299, 43000-43999" } });
    expect(rows.map((r) => [r.rowNo, r.postcodeFrom, r.postcodeTo])).toEqual([
      [4, "36000", "36299"],
      [4, "43000", "43999"],
    ]);
    expect(codes).toEqual([]);
  });

  it("gives leading zeros back only where postcodes have 5 digits", () => {
    const { rows, codes } = codesOf({ 4: { ...ROW_OK, A: "DE", B: 1067 }, 5: { ...ROW_OK, A: "AT", B: 1010 } });
    expect(rows.map((r) => [r.postcode, r.postcodeFrom])).toEqual([
      ["01067", "01067"],
      ["1010", null],
    ]);
    expect(codes).toEqual(["postcode_unreadable"]);
  });

  it("takes a row for repeated by its postcodes and days, not by how they are written", () => {
    expect(codesOf({ 4: { ...ROW_OK, B: 60200 }, 5: { ...ROW_OK, B: "602 00" } }).codes).toEqual(["duplicate_row"]);
    // One after the other: to the end of June, from July on.
    expect(codesOf({ 4: { ...ROW_OK, N: "30.06.2026" }, 5: { ...ROW_OK, M: "01.07.2026" } }).codes).toEqual([]);
    expect(codesOf({ 4: { ...ROW_OK, C: "Brno" }, 5: { ...ROW_OK, C: "Brno-střed" }, 6: { ...ROW_OK, C: "Brnoky" } }).findings).toEqual([
      expect.objectContaining({ code: "similar_row", rows: [5] }),
    ]);
  });

  it("warns on a row that ends before it starts, and on crossed-out and commented prices", () => {
    expect(codesOf({ 4: { ...ROW_OK, M: "01.09.2026", N: "01.03.2026" } }).codes).toEqual(["row_validity_reversed"]);
    const marked = codesOf({ 4: ROW_OK }, {}, { crossedOut: new Map([[4, new Set(["E"])]]), commented: new Map([[4, new Set(["F", "C"])]]) });
    expect(marked.findings.map((f) => [f.code, f.column])).toEqual([
      ["price_crossed_out", "E"],
      ["price_comment", "F"],
    ]);
  });

  it("writes the usual level of prices to the cent", () => {
    const rows: Record<number, Record<string, CellValue>> = {};
    for (let r = 4; r < 9; r++) rows[r] = { ...ROW_OK, C: `Place ${r}`, E: 1010.15 };
    rows[9] = { ...ROW_OK, C: "Typo", E: 10101.5 };
    expect(codesOf(rows).findings.find((f) => f.code === "price_outlier")!.message).toContain("(median 1,010.15)");
  });

  it("keeps the first 20 rows of a problem and counts them all", () => {
    const rows: Record<number, Record<string, CellValue>> = {};
    for (let r = 4; r < 34; r++) rows[r] = { ...ROW_OK, C: `Place ${r}`, K: undefined as never };
    const { findings } = convertRail(sheetOf(rows), LAYOUT);
    const empty = findings.find((f) => f.code === "band_empty")!;
    expect(empty.count).toBe(30);
    expect(empty.rows).toHaveLength(20);
  });
});
