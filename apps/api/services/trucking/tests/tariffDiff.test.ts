import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { describeSurcharge, diffVersions, MAX_DIFF_CELLS, surchargeChanges } from "../lib/tariffDiff";
import type { TariffRate, TariffVersionInput, TariffVersionSummary } from "../interfaces/interfaces";

const input = (over: Partial<TariffVersionInput> = {}): TariffVersionInput => ({
  validFrom: "2026-11-01",
  validTo: null,
  factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
  rounding: { weightStepKg: 1, moneyStep: 0.01 },
  zones: [
    { code: "1", label: "Praha", postcodeFrom: "10000", postcodeTo: "19999", remote: false },
    { code: "2", label: "Rest", postcodeFrom: "20000", postcodeTo: "79999", remote: false },
  ],
  bands: [
    { id: "b1", basis: "KG", fromExcl: 0, toIncl: 100 },
    { id: "b2", basis: "KG", fromExcl: 100, toIncl: null },
  ],
  rates: [
    { serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount: 400, priceType: "FLAT" },
    { serviceLevel: "D1", zoneCode: "2", bandId: "b1", amount: 500, priceType: "FLAT" },
    { serviceLevel: "D1", zoneCode: "1", bandId: "b2", amount: 300, priceType: "PER_100KG" },
    { serviceLevel: "D1", zoneCode: "2", bandId: "b2", amount: 350, priceType: "PER_100KG" },
  ],
  minCharges: [{ serviceLevel: "D1", zoneCode: "1", amount: 350 }],
  surcharges: [{ code: "FUEL", calc: "PCT", value: 12, min: null, onBasePlusSurcharges: false }],
  notes: "",
  ...over,
});

const against = { id: "v1", versionNo: 1 } as TariffVersionSummary;
const rate = (r: Partial<TariffRate>): TariffRate => ({ serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount: 1, priceType: "FLAT", ...r });

describe("diffVersions", () => {
  it("is empty when there is nothing to compare with", () => {
    const d = diffVersions(input(), null, null);
    expect(d).toMatchObject({ against: null, changedCells: 0, addedCells: 0, cells: [], averageChangePercent: null, affectedOpenQuotes: null, affectedOpenConsignments: null });
  });

  it("finds nothing between a version and its copy with other band ids", () => {
    const prev = input();
    const next = input({
      bands: [
        { id: "x2", basis: "KG", fromExcl: 100, toIncl: null },
        { id: "x1", basis: "KG", fromExcl: 0, toIncl: 100 },
      ],
      rates: prev.rates.map((r) => ({ ...r, bandId: r.bandId === "b1" ? "x1" : "x2" })),
    });
    const d = diffVersions(next, prev, against);
    expect(d).toMatchObject({ against, changedCells: 0, addedCells: 0, removedCells: 0, unchangedCells: 5, averageChangePercent: 0, cells: [] });
    expect(d.surchargeChanges).toEqual([]);
  });

  it("counts changed, added and removed cells with their percents, largest change first", () => {
    const prev = input();
    const next = input({
      rates: [
        rate({ zoneCode: "1", bandId: "b1", amount: 440 }), // +10 %
        rate({ zoneCode: "2", bandId: "b1", amount: 400 }), // −20 %
        rate({ zoneCode: "1", bandId: "b2", amount: 300, priceType: "PER_100KG" }), // same
        rate({ serviceLevel: "D2", zoneCode: "1", bandId: "b1", amount: 380 }), // added
      ],
      minCharges: [{ serviceLevel: "D1", zoneCode: "1", amount: 385 }], // +10 %
    });
    const d = diffVersions(next, prev, against);
    expect(d).toMatchObject({
      changedCells: 3,
      addedCells: 1,
      removedCells: 1,
      unchangedCells: 1,
      maxIncreasePercent: 10,
      maxDecreasePercent: -20,
      levelsAdded: ["D2"],
      levelsRemoved: [],
    });
    // average over the cells priced in both: (10 − 20 + 0 + 10) / 4
    expect(d.averageChangePercent).toBe(0);
    expect(d.cells).toEqual([
      { serviceLevel: "D1", zoneCode: "2", bandLabel: "1–100 kg", before: 500, after: 400, changePercent: -20 },
      { serviceLevel: "D1", zoneCode: "1", bandLabel: "Minimum charge", before: 350, after: 385, changePercent: 10 },
      { serviceLevel: "D1", zoneCode: "1", bandLabel: "1–100 kg", before: 400, after: 440, changePercent: 10 },
      { serviceLevel: "D2", zoneCode: "1", bandLabel: "1–100 kg", before: null, after: 380, changePercent: null },
      { serviceLevel: "D1", zoneCode: "2", bandLabel: "over 100 kg (per 100 kg)", before: 350, after: null, changePercent: null },
    ]);
  });

  it("puts a change from 0 first, with no percent", () => {
    const prev = input({ rates: [rate({ amount: 0 }), rate({ zoneCode: "2", amount: 100 })], minCharges: [] });
    const next = input({ rates: [rate({ amount: 50 }), rate({ zoneCode: "2", amount: 200 })], minCharges: [] });
    const d = diffVersions(next, prev, against);
    expect(d.cells.map((c) => [c.zoneCode, c.changePercent])).toEqual([
      ["1", null],
      ["2", 100],
    ]);
    expect(d.averageChangePercent).toBe(100);
  });

  it("treats a changed price type as a removed and an added cell", () => {
    const prev = input({ rates: [rate({ amount: 400 })] });
    const next = input({ rates: [rate({ amount: 4, priceType: "PER_UNIT" })] });
    const d = diffVersions(next, prev, against);
    expect([d.changedCells, d.addedCells, d.removedCells]).toEqual([0, 1, 1]);
    expect(d.cells.map((c) => c.bandLabel)).toEqual(["1–100 kg (per unit)", "1–100 kg"]);
  });

  it("lists zones and levels added and removed", () => {
    const prev = input();
    const next = input({
      zones: [prev.zones[0], { code: "3", label: "New", postcodeFrom: "20000", postcodeTo: "79999", remote: false }],
      rates: [rate({ serviceLevel: "D2", amount: 1 })],
    });
    const d = diffVersions(next, prev, against);
    expect(d).toMatchObject({ zonesAdded: ["3"], zonesRemoved: ["2"], levelsAdded: ["D2"], levelsRemoved: ["D1"] });
  });

  it("returns at most 500 cells", () => {
    const bands = Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, basis: "KG" as const, fromExcl: i * 10, toIncl: i * 10 + 10 }));
    const zones = Array.from({ length: 20 }, (_, i) => ({ code: `Z${i}`, label: "", postcodeFrom: "10000", postcodeTo: "10000", remote: false }));
    const rates = (amount: number) => bands.flatMap((b) => zones.map((z) => rate({ zoneCode: z.code, bandId: b.id, amount })));
    const d = diffVersions(input({ bands, zones, rates: rates(110), minCharges: [] }), input({ bands, zones, rates: rates(100), minCharges: [] }), against);
    expect(d.changedCells).toBe(600);
    expect(d.cells).toHaveLength(MAX_DIFF_CELLS);
  });
});

describe("surcharge changes", () => {
  it("describes each calculation", () => {
    expect(describeSurcharge({ code: "FUEL", calc: "PCT", value: 12, min: null, onBasePlusSurcharges: false })).toBe("12 %");
    expect(describeSurcharge({ code: "FUEL", calc: "FUEL_INDEX", value: 0, min: 100, onBasePlusSurcharges: true })).toBe("fuel index of freight + surcharges, min 100");
    expect(describeSurcharge({ code: "B2C", calc: "PER_KG", value: 0.5, min: null, onBasePlusSurcharges: false })).toBe("0.5 per kg");
    expect(describeSurcharge({ code: "INSURANCE", calc: "PCT_OF_VALUE", value: 0.3, min: null, onBasePlusSurcharges: false })).toBe("0.3 % of the value");
  });

  it("lists new, changed and removed surcharges in plain English", () => {
    const changes = surchargeChanges(
      [
        { code: "FUEL", calc: "FUEL_INDEX", value: 0, min: null, onBasePlusSurcharges: false },
        { code: "ADR", calc: "FLAT", value: 350, min: null, onBasePlusSurcharges: false },
        { code: "B2C", calc: "FLAT", value: 150, min: null, onBasePlusSurcharges: false },
      ],
      [
        { code: "FUEL", calc: "PCT", value: 12, min: null, onBasePlusSurcharges: false },
        { code: "B2C", calc: "FLAT", value: 150, min: null, onBasePlusSurcharges: false },
        { code: "TOLL", calc: "PCT", value: 4, min: null, onBasePlusSurcharges: false },
      ],
    );
    expect(changes).toEqual(["Fuel surcharge: 12 % → fuel index", "ADR (dangerous goods): new, 350 flat", "Toll: removed"]);
  });
});

describe("a buy-price rise (Owl Council 3, D17, H5)", () => {
  it("names the prices that go up and the surcharges new or changed; a cut, a removed surcharge or a first version is none", async () => {
    const { priceRise } = await import("../lib/tariffDiff");
    const v = (amount: number, surcharges: unknown[] = []) =>
      ({
        validFrom: "2026-11-01",
        validTo: null,
        factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
        rounding: { weightStepKg: 1, moneyStep: 0.01 },
        zones: [{ code: "1", label: "CZ", postcodeFrom: "10000", postcodeTo: "79999", remote: false }],
        bands: [{ id: "b1", basis: "KG", fromExcl: 0, toIncl: null }],
        rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount, priceType: "PER_UNIT" }],
        minCharges: [],
        surcharges,
        notes: "",
      }) as never;
    const toll = { code: "TOLL", calc: "PCT", value: 5, min: null, onBasePlusSurcharges: false };
    expect(priceRise(v(5), null)).toEqual([]);
    expect(priceRise(v(4), v(5))).toEqual([]);
    expect(priceRise(v(5), v(4))).toEqual(["1 price up (at most +25 %)"]);
    expect(priceRise(v(5, [toll]), v(5))).toEqual([expect.stringContaining("new")]);
    expect(priceRise(v(5), v(5, [toll]))).toEqual([]);
  });

  // Test Council S7-20: a list with its bands or zones cut anew matched no old price, so no rise was seen.
  it("counts bands cut anew and postcodes moved between zones as a rise the second manager looks at", async () => {
    const { priceRise } = await import("../lib/tariffDiff");
    const before = input();
    // 0-100 kg becomes 0-110 kg, with dearer prices: no cell has the old key.
    const recut = input({
      bands: [
        { id: "b1", basis: "KG", fromExcl: 0, toIncl: 110 },
        { id: "b2", basis: "KG", fromExcl: 110, toIncl: null },
      ],
      rates: input().rates.map((r) => ({ ...r, amount: (r.amount ?? 0) * 1.2 })),
    });
    expect(priceRise(recut, before)).toEqual(["bands or zones cut anew: 4 prices with nothing to compare with in the list before (4 of its prices gone) — a rise cannot be ruled out"]);
    // Brno's postcodes moved from the cheap zone 1 to zone 2: every price is as before, the customer's place is dearer.
    const moved = input({
      zones: [
        { code: "1", label: "Praha", postcodeFrom: "10000", postcodeTo: "15999", remote: false },
        { code: "2", label: "Rest", postcodeFrom: "16000", postcodeTo: "79999", remote: false },
      ],
    });
    expect(priceRise(moved, before)).toEqual(["postcodes moved between zones (1, 2) — a place may now be in a dearer zone"]);
    // Prices only added on a new zone, or only taken away, are no re-cut.
    const added = input({ zones: [...input().zones, { code: "3", label: "SK", postcodeFrom: "80000", postcodeTo: "99999", remote: false }], rates: [...input().rates, rate({ zoneCode: "3", amount: 900 })] });
    expect(priceRise(added, before)).toEqual([]);
    expect(priceRise(input({ rates: input().rates.slice(0, 2) }), before)).toEqual([]);
    expect(priceRise(before, before)).toEqual([]);
  });

  // Review of system-26: each of these made the same shipment dearer with every price cell as it was, and was let through.
  it("counts the chargeable weight raised - a factor, or a weight step that rounds further up - as a rise; one lowered is none", async () => {
    const { priceRise } = await import("../lib/tariffDiff");
    const before = input();
    expect(priceRise(input({ factors: { kgPerLdm: 3000, kgPerCbm: 500, kgPerPalletPlace: 400 } }), before)).toEqual([
      "chargeable weight raised: 1 ldm = 1,750 → 3,000 kg, 1 cbm = 250 → 500 kg",
    ]);
    expect(priceRise(input({ rounding: { weightStepKg: 100, moneyStep: 0.01 } }), before)).toEqual(["weight rounded up in steps of 100 kg, not 1 kg"]);
    // Lower factors, or a step that divides the old one, never weigh a shipment more.
    expect(priceRise(input({ factors: { kgPerLdm: 1500, kgPerCbm: 200, kgPerPalletPlace: 300 } }), before)).toEqual([]);
    expect(priceRise(input({ rounding: { weightStepKg: 1, moneyStep: 0.01 } }), input({ rounding: { weightStepKg: 100, moneyStep: 0.01 } }))).toEqual([]);
    // A list priced by pallets alone, with no per-kg surcharge, is not weighed by them.
    const pallets = (factor: number) => input({ factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: factor }, bands: [{ id: "b1", basis: "PALLET", fromExcl: 0, toIncl: null }], rates: [rate({ amount: 900 })], minCharges: [], surcharges: [] });
    expect(priceRise(pallets(900), pallets(400))).toEqual([]);
  });

  it("counts a minimum charge put on a lane that was priced without one, never one on a new lane", async () => {
    const { priceRise } = await import("../lib/tariffDiff");
    const before = input({ minCharges: [] });
    expect(priceRise(input({ minCharges: [{ serviceLevel: "D1", zoneCode: "1", amount: 5000 }] }), before)).toEqual(["a minimum charge where there was none: D1 zone 1 (5,000)"]);
    const withZone3 = input({ minCharges: [{ serviceLevel: "D1", zoneCode: "3", amount: 5000 }], zones: [...input().zones, { code: "3", label: "SK", postcodeFrom: "80000", postcodeTo: "99999", remote: false }], rates: [...input().rates, rate({ zoneCode: "3", amount: 900 })] });
    expect(priceRise(withZone3, before)).toEqual([]);
  });

  it("counts a new narrower zone cut out of an old one as postcodes moved: the narrowest zone prices them", async () => {
    const { priceRise } = await import("../lib/tariffDiff");
    const before = input();
    const centre = input({
      zones: [...input().zones, { code: "1A", label: "Praha centre", postcodeFrom: "11000", postcodeTo: "11999", remote: false }],
      rates: [...input().rates, rate({ zoneCode: "1A", amount: 1600 }), rate({ zoneCode: "1A", bandId: "b2", amount: 1200, priceType: "PER_100KG" })],
    });
    expect(priceRise(centre, before)).toEqual(["postcodes moved between zones (1, 1A) — a place may now be in a dearer zone"]);
    // A zone renamed, same postcodes: the same.
    const renamed = input({ zones: [{ code: "P", label: "Praha", postcodeFrom: "10000", postcodeTo: "19999", remote: false }, input().zones[1]!], rates: input().rates.map((r) => (r.zoneCode === "1" ? { ...r, zoneCode: "P" } : r)), minCharges: [] });
    expect(priceRise(renamed, input({ minCharges: [] }))).toEqual(["postcodes moved between zones (P, 1) — a place may now be in a dearer zone"]);
  });

  it("finds a rise hidden behind a version that took a zone out for a day: what the baseline leaves out is compared with the last version that had it", async () => {
    const { priceRise, riseBaseline, riseFallbacks } = await import("../lib/tariffDiff");
    const a = input({ validFrom: "2026-01-01", validTo: "2026-11-30" });
    const oneDay = input({ validFrom: "2026-12-01", validTo: "2026-12-01", rates: input().rates.filter((r) => r.zoneCode !== "1"), minCharges: [] });
    const dearer = input({ validFrom: "2026-12-02", rates: input().rates.map((r) => (r.zoneCode === "1" ? { ...r, amount: (r.amount ?? 0) * 2 } : r)) });
    const activated = [
      { id: "A", validFrom: "2026-01-01", validTo: "2026-11-30", activatedAt: new Date("2026-01-01T08:00:00Z"), supersededAt: null, input: a },
      { id: "S1", validFrom: "2026-12-01", validTo: "2026-12-01", activatedAt: new Date("2026-11-29T08:00:00Z"), supersededAt: null, input: oneDay },
    ];
    const baseline = riseBaseline(activated, "2026-12-02");
    expect(baseline?.id).toBe("S1");
    // Against the one-day version alone nothing rises.
    expect(priceRise(dearer, baseline!.input)).toEqual([]);
    const fallbacks = riseFallbacks(activated, baseline);
    expect(fallbacks.map((v) => v.id)).toEqual(["A"]);
    expect(priceRise(dearer, baseline!.input, fallbacks.map((v) => v.input))).toEqual(["2 prices up (at most +100 %)"]);
    // Zone 1 back at its old prices: no rise.
    expect(priceRise(input({ validFrom: "2026-12-02" }), baseline!.input, fallbacks.map((v) => v.input))).toEqual([]);
    // A re-cut of the lane the one-day version left out is compared with the last list that priced it.
    const recut = input({
      validFrom: "2026-12-02",
      bands: [
        { id: "b1", basis: "KG", fromExcl: 0, toIncl: 110 },
        { id: "b2", basis: "KG", fromExcl: 110, toIncl: null },
      ],
    });
    expect(priceRise(recut, baseline!.input, fallbacks.map((v) => v.input))).toEqual([expect.stringMatching(/^bands or zones cut anew: 4 prices/)]);
  });
});
