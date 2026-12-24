import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { CollectionLayout } from "../interfaces/interfaces";
import { convertCollection, numberIn, postcode5 } from "../lib/collectionConvert";
import { matrixFor, priceIn, volumeKg, zoneFor } from "../lib/collectionPricing";
import type { CellValue, Sheet } from "../lib/sheet";

const sheet = (name: string, rows: Record<number, Record<string, CellValue>>): Sheet => {
  const map = new Map(Object.entries(rows).map(([r, cells]) => [Number(r), cells]));
  return { name, rowCount: Math.max(...map.keys()), rows: map, links: [] };
};

// A TOPTRANS-like file: a CZ table (weight up to kg, volume up to m³, three distance zones), the
// postcode → region list and the distances between regions.
const PRICES = sheet("Ceník CZ-CZ", {
  13: { B: "do kg", C: "m3", E: "100 km", F: "200 km", G: "300 km" },
  14: { B: 5, C: 0.12, E: 160, F: 182, G: 226 },
  15: { B: 15, C: 0.2, E: 237, F: 277, G: 302 },
  16: { B: "do 30 kg", C: "0,3", E: "371", F: "436 Kč", G: 488 },
  17: { B: 150, C: 1.2, E: 1020, F: 1254, G: 1435 },
});
const ROUTING = sheet("Routing", {
  1: { A: "OBEC_NAZEV", B: "OBEC_PSC", C: "REGION_ID", D: "COUNTRY_ID" },
  2: { A: "Dobrovíz", B: "25261", C: 15, D: 1 },
  3: { A: "Brno", B: 60200, C: 58, D: 1 },
  4: { A: "Soľ", B: 9435, C: 175, D: 2 },
  5: { A: "Kovalovice", B: "25261", C: 59, D: 1 },
  6: { A: "nowhere", B: "abc", C: 1, D: 1 },
});
const DISTANCE = sheet("Distance", {
  1: { A: "ID_REGION1", B: "ID_REGION2", D: "DISTANCE" },
  2: { A: 15, B: 58, D: 206 },
  3: { A: 15, B: 15, D: 50 },
});

const LAYOUT: CollectionLayout = {
  name: "TOPTRANS",
  currency: "CZK",
  validFrom: "2026-01-01",
  validTo: null,
  zoneBy: "distance",
  matrices: [
    {
      label: "CZ → CZ",
      country: "CZ",
      sheet: "Ceník CZ-CZ",
      headerRow: 13,
      firstDataRow: 14,
      lastDataRow: null,
      weightTo: "B",
      volumeTo: "C",
      zones: ["E", "F", "G"].map((column, i) => ({ column, label: `${(i + 1) * 100} km`, kmTo: (i + 1) * 100, zone: null })),
    },
  ],
  kgPerCbm: null,
  regions: { sheet: "Routing", firstDataRow: 2, lastDataRow: null, postcode: "B", region: "C", country: "D", place: "A", countryCodes: { "1": "CZ", "2": "SK" }, defaultCountry: "CZ" },
  distances: { sheet: "Distance", firstDataRow: 2, lastDataRow: null, fromRegion: "A", toRegion: "B", km: "D" },
  sameRegionKm: 50,
  areas: null,
  surcharges: [{ kind: "oversize", label: "Oversize", overLengthCm: 350, percent: 50, amount: null }],
  conditions: [],
  links: [],
};

describe("numberIn and postcode5", () => {
  it("read numbers and postcodes as tariffs write them", () => {
    expect([numberIn(5), numberIn("do 5 kg"), numberIn("0,12 m3"), numberIn("1 500"), numberIn("x")]).toEqual([5, 5, 0.12, 1500, null]);
    // Of a range the end it goes up to: the most the row is for.
    expect([numberIn("31 - 50 kg"), numberIn("0,1 m3 – 0,2 m3", true), numberIn("od 31 do 50"), numberIn("1.001 kg - 1.500 kg"), numberIn("1 001–2 000"), numberIn("50-31"), numberIn("#DIV/0!")]).toEqual([50, 0.2, 50, 1500, 2000, null, null]);
    // Thousands as in prices; a number under 1 and a volume keep their decimals.
    expect([numberIn("1.250 km"), numberIn("1,250"), numberIn("1.250,5"), numberIn("0,500"), numberIn("1,250 m3", true), numberIn("1.234.567", true)]).toEqual([1250, 1250, 1250.5, 0.5, 1.25, 1234567]);
    expect([postcode5("252 61"), postcode5(60200), postcode5(9435), postcode5("abc"), postcode5(10), postcode5("")]).toEqual(["25261", "60200", "09435", null, null, null]);
  });
});

describe("convertCollection: prices that read two ways, or are marked in the file", () => {
  const read = (cells: Record<string, CellValue>, extra: Partial<Sheet> = {}) =>
    convertCollection([{ ...sheet("Ceník CZ-CZ", { 13: { B: "do kg" }, 14: { B: 5, C: 0.12, F: 182, G: 226, ...cells } }), ...extra }, ROUTING, DISTANCE], LAYOUT);
  const codes = (c: ReturnType<typeof read>) => c.findings.map((f) => f.code);

  const ambiguous = (c: ReturnType<typeof read>) => c.findings.find((f) => f.code === "price_ambiguous")?.message;

  it("takes the reading closer to the table's other prices, and says which", () => {
    const decimals = read({ E: "946,500" });
    expect(decimals.data.rates[0]!.prices[0]).toBe(946.5);
    expect(ambiguous(decimals)).toContain("with decimals");
    const thousands = read({ E: "1,046", F: "946,50" });
    expect(thousands.data.rates[0]!.prices[0]).toBe(1046);
    expect(ambiguous(thousands)).toContain("as thousands");
  });

  it("reads thousands when the table has no other price", () => {
    const converted = read({ E: "946,500", F: undefined as never, G: undefined as never });
    expect(converted.data.rates[0]!.prices[0]).toBe(946500);
    expect(ambiguous(converted)).toContain("as thousands");
  });

  it("warns of a crossed-out price and of a comment on one", () => {
    const at = new Map([[14, new Set(["F"])]]);
    expect(codes(read({ E: 160 }, { crossedOut: at, commented: at }))).toEqual(expect.arrayContaining(["price_crossed_out", "price_comment"]));
  });
});

describe("convertCollection: weights and km that read two ways", () => {
  const weights = (cells: CellValue[], prices: number[] = [80, 90, 95, 110, 130, 190]) => {
    const rows = Object.fromEntries(cells.map((b, i) => [14 + i, { B: b, C: 0.1 * (i + 1), E: prices[i]! }]));
    const { data, findings } = convertCollection([sheet("Ceník CZ-CZ", { 13: { B: "do kg" }, ...rows }), ROUTING, DISTANCE], LAYOUT);
    return { kg: data.rates.map((r) => r.weightToKg), warned: findings.some((f) => f.code === "weight_ambiguous"), findings };
  };

  it("reads a column of weights like its figures that read one way, and says so", () => {
    // As thousands, 25 kg would cost what 0.5 to 1,000 kg do: 90 instead of 190.
    expect(weights(["0,500", "1,000", "2,000", "5,000", "10,000", "30,000"])).toMatchObject({ kg: [0.5, 1, 2, 5, 10, 30], warned: true });
  });

  it("reads a column of weights the one way in which they grow, without a warning", () => {
    expect(weights(["500", "1.000", "2.500"])).toMatchObject({ kg: [500, 1000, 2500], warned: false });
  });

  it("warns when nothing says which way they read", () => {
    expect(weights(["1,000", "2,000", "5,000"]).warned).toBe(true);
    expect(weights(["1000", "2000", "5000"]).warned).toBe(false);
  });

  it("reads km too long for any road here with decimals, and says so", () => {
    const { data, findings } = convertCollection([PRICES, ROUTING, sheet("Distance", { 2: { A: 15, B: 58, D: "12,500" }, 3: { A: 15, B: 15, D: "9,250" } })], LAYOUT);
    expect(data.distances.map((d) => d.km)).toEqual([13, 9]);
    expect(findings).toContainEqual(expect.objectContaining({ level: "warning", code: "km_ambiguous", message: expect.stringContaining("with decimals") }));
  });

  it("reads no price from a cell with two of them", () => {
    const { data, findings } = convertCollection([sheet("Ceník CZ-CZ", { 13: { B: "do kg" }, 14: { B: 5, C: 0.12, E: "250\n280", F: 182, G: 226 } }), ROUTING, DISTANCE], LAYOUT);
    expect(data.rates[0]!.prices).toEqual([null, 182, 226]);
    expect(findings.some((f) => f.rows.includes(14))).toBe(true);
  });

  it("reads a list of 70,000 postcodes", () => {
    const rows = Object.fromEntries(Array.from({ length: 70_000 }, (_, i) => [i + 2, { B: String(10_000 + i), C: 15, D: 1 }]));
    const big: Sheet = { name: "Routing", rowCount: 70_001, rows: new Map(Object.entries(rows).map(([r, c]) => [Number(r), c])), links: [] };
    expect(convertCollection([PRICES, big, DISTANCE], LAYOUT).data.regions).toHaveLength(70_000);
  });
});

describe("convertCollection", () => {
  const { data, findings } = convertCollection([PRICES, ROUTING, DISTANCE], LAYOUT);

  it("reads every weight row with its volume and prices by zone", () => {
    expect(data.rates).toEqual([
      { matrix: 0, rowNo: 14, weightToKg: 5, volumeToCbm: 0.12, prices: [160, 182, 226] },
      { matrix: 0, rowNo: 15, weightToKg: 15, volumeToCbm: 0.2, prices: [237, 277, 302] },
      { matrix: 0, rowNo: 16, weightToKg: 30, volumeToCbm: 0.3, prices: [371, 436, 488] },
      { matrix: 0, rowNo: 17, weightToKg: 150, volumeToCbm: 1.2, prices: [1020, 1254, 1435] },
    ]);
  });

  it("reads the postcode list with countries by the tariff's codes, a number postcode padded to 5 digits", () => {
    expect(data.regions.map((r) => [r.postcode, r.region, r.country, r.place])).toEqual([
      ["25261", "15", "CZ", "Dobrovíz"],
      ["60200", "58", "CZ", "Brno"],
      ["09435", "175", "SK", "Soľ"],
      ["25261", "59", "CZ", "Kovalovice"],
    ]);
    expect(data.distances).toEqual([
      { fromRegion: "15", toRegion: "58", km: 206 },
      { fromRegion: "15", toRegion: "15", km: 50 },
    ]);
  });

  it("warns of a row it cannot read, a postcode in two regions, and a table no postcode is in", () => {
    expect(findings.map((f) => [f.level, f.code, f.count])).toEqual([
      ["warning", "no_end_date", 1],
      ["warning", "region_row_unreadable", 1],
      ["warning", "postcode_in_two_regions", 1],
      // Soľ, in Slovakia: only Czechia has a table.
      ["warning", "country_without_table", 1],
      // Region 59 (Kovalovice): no distance leads to it.
      ["warning", "region_without_distance", 1],
    ]);
    // The sheet row where 252 61 comes again in another region, not the postcode.
    expect(findings.find((f) => f.code === "postcode_in_two_regions")!.rows).toEqual([5]);
    const sk = convertCollection([PRICES, ROUTING, DISTANCE], { ...LAYOUT, matrices: [{ ...LAYOUT.matrices[0]!, label: "CZ → PL", country: "PL" }] });
    expect(sk.findings.map((f) => f.code)).toContain("matrix_country_unused");
  });

  it("stops approval when weights do not grow or a price is no number", () => {
    const bad = sheet("Ceník CZ-CZ", { 13: { B: "do kg" }, 14: { B: 15, E: 160, F: 182, G: 226 }, 15: { B: 5, E: "on request?", F: 1, G: 1 } });
    const { findings: f } = convertCollection([bad, ROUTING, DISTANCE], LAYOUT);
    expect(f.filter((x) => x.level === "error").map((x) => x.code)).toEqual(["weight_not_increasing", "price_not_number"]);
  });

  it("reads postcode areas, a prefix such as 1xxxx as its range", () => {
    const areas = sheet("Zones", { 1: { A: "PSČ", B: "Zone" }, 2: { A: "1xxxx", B: 1 }, 3: { A: "60200", B: 3 } });
    const { data: d } = convertCollection([PRICES, areas], {
      ...LAYOUT,
      zoneBy: "postcode",
      regions: null,
      distances: null,
      areas: { sheet: "Zones", firstDataRow: 2, lastDataRow: null, postcodeFrom: "A", postcodeTo: null, zone: "B", country: null, defaultCountry: "CZ" },
    });
    expect(d.areas).toEqual([
      { rowNo: 2, postcodeFrom: "10000", postcodeTo: "19999", zone: "1", country: "CZ" },
      { rowNo: 3, postcodeFrom: "60200", postcodeTo: "60200", zone: "3", country: "CZ" },
    ]);
  });

  const codes = (sheets: Sheet[], over: Partial<CollectionLayout> = {}) => convertCollection(sheets, { ...LAYOUT, validTo: "2026-12-31", ...over }).findings.map((f) => [f.level, f.code, f.count]);
  const AREAS_LAYOUT: Partial<CollectionLayout> = {
    zoneBy: "postcode",
    regions: null,
    distances: null,
    matrices: [{ ...LAYOUT.matrices[0]!, zones: ["E", "F", "G"].map((column, i) => ({ column, label: `Zone ${"ABC"[i]}`, kmTo: null, zone: "ABC"[i]! })) }],
    areas: { sheet: "Zones", firstDataRow: 2, lastDataRow: null, postcodeFrom: "A", postcodeTo: null, zone: "B", country: "C", defaultCountry: "CZ" },
  };

  it("reports a missing start or end of the validity", () => {
    const found = codes([PRICES, ROUTING, DISTANCE], { validFrom: null, validTo: null });
    expect(found).toContainEqual(["error", "validity_missing", 1]);
    expect(found).toContainEqual(["warning", "no_end_date", 1]);
  });

  it("stops approval of prices in another currency than the tariff's, and takes none of them", () => {
    const usd = sheet("Ceník CZ-CZ", { 13: { B: "do kg" }, 14: { B: 5, C: 0.12, E: "160 USD", F: "182 Kč", G: 226 } });
    const { data: d, findings: f } = convertCollection([usd, ROUTING, DISTANCE], LAYOUT);
    expect(d.rates[0]!.prices).toEqual([null, 182, 226]);
    expect(f.find((x) => x.code === "price_currency")).toMatchObject({ level: "error", column: "E", rows: [14], message: expect.stringContaining("USD") });
    const byFormat = { ...PRICES, currencies: new Map([[15, { F: "EUR" }]]) };
    expect(convertCollection([byFormat, ROUTING, DISTANCE], LAYOUT).findings.find((x) => x.code === "price_currency")).toMatchObject({ column: "F", rows: [15] });
  });

  it("knows a country by its name or code, and stops approval of one it does not know", () => {
    const zones = sheet("Zones", { 2: { A: "81101", B: "A", C: "Slovensko" }, 3: { A: "82101", B: "A", C: "SVK" }, 4: { A: "11000", B: "A" }, 5: { A: "83101", B: "A", C: 7 } });
    const { data: d, findings: f } = convertCollection([PRICES, zones], { ...LAYOUT, ...AREAS_LAYOUT });
    expect(d.areas.map((a) => [a.postcodeFrom, a.country])).toEqual([["81101", "SK"], ["82101", "SK"], ["11000", "CZ"]]);
    expect(f.find((x) => x.code === "country_unknown")).toMatchObject({ level: "error", rows: [5], column: "C" });

    const routing = sheet("Routing", { 2: { B: "81101", C: 15, D: "Slovakia" }, 3: { B: "60200", C: 58, D: 3 } });
    const byDistance = convertCollection([PRICES, routing, DISTANCE], LAYOUT);
    expect(byDistance.data.regions.map((r) => r.country)).toEqual(["SK"]);
    expect(byDistance.findings.find((x) => x.code === "country_unknown")).toMatchObject({ level: "error", rows: [3] });
  });

  it("reads areas written by their first digits, and leaves out one without a postcode or with a lost zero", () => {
    const zones = sheet("Zones", { 2: { A: 10, B: "A" }, 3: { A: "250", B: "B" }, 4: { B: "C" }, 5: { A: 1, B: "C" } });
    const { data: d, findings: f } = convertCollection([PRICES, zones], { ...LAYOUT, ...AREAS_LAYOUT });
    expect(d.areas.map((a) => [a.postcodeFrom, a.postcodeTo, a.zone])).toEqual([
      ["10000", "10999", "A"],
      ["25000", "25099", "B"],
    ]);
    expect(f.find((x) => x.code === "area_row_unreadable")).toMatchObject({ count: 2, rows: [4, 5] });
    const fromTo = convertCollection([PRICES, sheet("Zones", { 2: { A: 10, B: "A", D: 19 } })], { ...LAYOUT, ...AREAS_LAYOUT, areas: { ...AREAS_LAYOUT.areas!, postcodeTo: "D" } });
    expect(fromTo.data.areas).toMatchObject([{ postcodeFrom: "10000", postcodeTo: "19999" }]);
  });

  it("warns of a zone no price column is for, whatever its letters' case", () => {
    const zones = sheet("Zones", { 2: { A: "11000", B: "a" }, 3: { A: "60200", B: "D" }, 4: { A: "61200", B: "D" } });
    const found = codes([PRICES, zones], AREAS_LAYOUT);
    expect(found).toEqual([["warning", "zone_without_column", 1]]);
  });

  it("warns once of each country that has no price table, by distance and by postcode area", () => {
    const messages = (sheets: Sheet[], over: Partial<CollectionLayout>) =>
      convertCollection(sheets, { ...LAYOUT, validTo: "2026-12-31", ...over }).findings.filter((f) => f.code === "country_without_table").map((f) => [f.level, f.message, f.count, f.rows, f.column]);
    const zones = sheet("Zones", { 2: { A: "11000", B: "A", C: "CZ" }, 3: { A: "811xx", B: "A", C: "SK" }, 4: { A: "821xx", B: "B", C: "SK" }, 5: { A: "10115", B: "A", C: "DE" } });
    expect(messages([PRICES, zones], AREAS_LAYOUT)).toEqual([
      ["warning", "2 postcode areas are in SK, which has no price table: nothing is offered there", 1, [3], "C"],
      ["warning", "1 postcode area is in DE, which has no price table: nothing is offered there", 1, [5], "C"],
    ]);
    // A postcode listed twice is one.
    const routing = sheet("Routing", { 2: { B: "25261", C: 15, D: 1 }, 3: { B: "81101", C: 58, D: 2 }, 4: { B: "81101", C: 58, D: 2 }, 5: { B: "82101", C: 58, D: 2 } });
    expect(messages([PRICES, routing, DISTANCE], {})).toEqual([["warning", "2 postcodes are in SK, which has no price table: nothing is offered there", 1, [3], "D"]]);
  });

  it("stops approval of two columns for one zone, two tables for one country, and a column used twice", () => {
    const m = AREAS_LAYOUT.matrices![0]!;
    const zones = sheet("Zones", { 2: { A: "11000", B: "A" } });
    expect(codes([PRICES, zones], { ...AREAS_LAYOUT, matrices: [{ ...m, zones: [m.zones[0]!, { ...m.zones[1]!, zone: "a" }] }] })).toEqual([["error", "zone_twice", 1]]);
    expect(codes([PRICES, zones], { ...AREAS_LAYOUT, matrices: [m, { ...m, label: "Express" }] })).toEqual([["error", "matrix_country_twice", 1]]);
    expect(codes([PRICES, zones], { ...AREAS_LAYOUT, matrices: [{ ...m, volumeTo: "B" }] })).toContainEqual(["error", "column_used_twice", 1]);
    expect(codes([PRICES, ROUTING, DISTANCE], { distances: { ...LAYOUT.distances!, km: "B" } })).toContainEqual(["error", "column_used_twice", 1]);
    expect(codes([PRICES, ROUTING, DISTANCE], { distances: { ...LAYOUT.distances!, toRegion: "A" } })).toContainEqual(["error", "column_used_twice", 1]);
  });

  it("keeps the first row of a pair of regions listed twice, and warns when the km differ", () => {
    const twice = sheet("Distance", { 2: { A: 15, B: 58, D: 206 }, 3: { A: 15, B: 58, D: "1.250 km" }, 4: { A: 58, B: 15, D: 210 }, 5: { A: 58, B: 15, D: 210 } });
    const { data: d, findings: f } = convertCollection([PRICES, ROUTING, twice], LAYOUT);
    expect(d.distances).toEqual([
      { fromRegion: "15", toRegion: "58", km: 206 },
      { fromRegion: "58", toRegion: "15", km: 210 },
    ]);
    expect(f.find((x) => x.code === "distance_twice")).toMatchObject({ level: "warning", count: 1, rows: [3] });
  });

  it("keeps the findings of two tables with the same columns apart", () => {
    const m = LAYOUT.matrices[0]!;
    const bad = (name: string, row: number) => sheet(name, { 13: { B: "do kg" }, [row]: { B: 5, C: 1, E: "x", F: 1, G: 1 } });
    const { findings: f } = convertCollection([bad("Ceník CZ-CZ", 14), bad("SK", 20), ROUTING, DISTANCE], {
      ...LAYOUT,
      matrices: [m, { ...m, label: "CZ → SK", country: "SK", sheet: "SK" }],
    });
    expect(f.filter((x) => x.code === "price_not_number").map((x) => [x.message.split(":")[0], x.rows])).toEqual([
      ["CZ → CZ", [14]],
      ["CZ → SK", [20]],
    ]);
  });
});

describe("pricing", () => {
  const { data } = convertCollection([PRICES, ROUTING, DISTANCE], LAYOUT);
  const at = (consignment: { weightKg: number | null; cbm: number | null; longestCm: number | null }, km = 206) =>
    priceIn(LAYOUT, data.rates, 0, zoneFor(LAYOUT, 0, { km }), consignment, km);

  it("counts a volume as the weight of the first row it fits, by the tariff's own column", () => {
    expect([volumeKg(data.rates, null, 0.05), volumeKg(data.rates, null, 0.12), volumeKg(data.rates, null, 0.5), volumeKg(data.rates, null, 2)]).toEqual([5, 5, 150, Infinity]);
    expect(volumeKg([{ matrix: 0, weightToKg: 100, volumeToCbm: null, prices: [] }], 250, 0.5)).toBe(125);
  });

  it("prices the heavier of the real weight and the volume, in the zone the distance falls in", () => {
    expect(at({ weightKg: 120, cbm: 0.3, longestCm: 120 })).toMatchObject({ ok: true, zoneLabel: "300 km", chargeableKg: 120, chargeableBy: "weight", bandLabel: "up to 150 kg", price: 1435, total: 1435 });
    expect(at({ weightKg: 3, cbm: 0.18, longestCm: null }, 50)).toMatchObject({ ok: true, zoneLabel: "100 km", chargeableKg: 15, chargeableBy: "volume", price: 237 });
  });

  it("adds the oversize surcharge for a piece over its length, in whole units like the table", () => {
    expect(at({ weightKg: 120, cbm: 0.3, longestCm: 360 })).toMatchObject({ price: 1435, surcharges: [{ label: "Oversize", amount: 718 }], total: 2153 });
  });

  it("adds % and flat surcharges always", () => {
    const layout = { ...LAYOUT, surcharges: [{ kind: "percent" as const, label: "Fuel", overLengthCm: null, percent: 10, amount: null }, { kind: "flat" as const, label: "Toll", overLengthCm: null, percent: null, amount: 25 }] };
    expect(priceIn(layout, data.rates, 0, 0, { weightKg: 4, cbm: null, longestCm: null }, 50)).toMatchObject({ price: 160, surcharges: [{ amount: 16 }, { amount: 25 }], total: 201 });
  });

  it("refuses a consignment over the heaviest row or the largest volume, or with neither weight nor volume", () => {
    expect(at({ weightKg: 151, cbm: null, longestCm: null })).toEqual({ ok: false, reason: "too_heavy", chargeableKg: 151, maxKg: 150 });
    expect(at({ weightKg: 10, cbm: 5, longestCm: null })).toEqual({ ok: false, reason: "too_big" });
    expect(at({ weightKg: null, cbm: null, longestCm: null })).toEqual({ ok: false, reason: "no_weight" });
  });

  it("does not price a volume alone at the lightest row when the tariff counts no volume as weight", () => {
    const byWeightOnly = [{ matrix: 0, weightToKg: 50, volumeToCbm: null, prices: [100] }];
    expect(priceIn({ ...LAYOUT, kgPerCbm: null }, byWeightOnly, 0, 0, { weightKg: null, cbm: 2, longestCm: null }, 50)).toEqual({ ok: false, reason: "no_weight" });
    expect(priceIn({ ...LAYOUT, kgPerCbm: 250 }, byWeightOnly, 0, 0, { weightKg: null, cbm: 0.1, longestCm: null }, 50)).toMatchObject({ ok: true, chargeableKg: 25, chargeableBy: "volume" });
  });

  it("says that a table has no rows, not that the consignment is too heavy for it", () => {
    expect(priceIn(LAYOUT, [], 0, 0, { weightKg: 20, cbm: null, longestCm: null }, 50)).toEqual({ ok: false, reason: "no_rows" });
  });

  it("finds the table by country and the zone by km or code", () => {
    expect([matrixFor(LAYOUT, "CZ"), matrixFor(LAYOUT, "SK")]).toEqual([0, -1]);
    expect([zoneFor(LAYOUT, 0, { km: 100 }), zoneFor(LAYOUT, 0, { km: 101 }), zoneFor(LAYOUT, 0, { km: 301 })]).toEqual([0, 1, -1]);
  });
});
