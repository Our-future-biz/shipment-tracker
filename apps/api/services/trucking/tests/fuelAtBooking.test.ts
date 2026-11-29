import { describe, expect, it } from "vitest";
import { fuelLabel } from "../../../lib/roadLines";
import { QUOTE_PRICE_NOTE, fuelRepriced } from "../lib/fuelAtBooking";
import type { PriceLine } from "../interfaces/interfaces";

// A quote's fuel surcharge set again by the loading month's index at booking (Owl Council 3, D23 (b)).

const lines: PriceLine[] = [
  { code: "road_freight", label: "Road transport (next working day)", qty: 1, unit: "shipment", unitPrice: 10_000, amount: 10_000 },
  { code: "road_fuel", label: "Fuel surcharge 10 %", qty: 10_000, unit: "base", unitPrice: 0.1, amount: 1_000 },
];
const byIndex = { surcharges: [{ code: "FUEL", calc: "FUEL_INDEX", value: 0, min: null, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } } as never;
const months = [
  { month: "2026-10", percent: 10 },
  { month: "2026-12", percent: 12.5 },
] as never;

describe("the fuel line at booking", () => {
  it("is set by the index of the month of loading, on the same base", () => {
    const r = fuelRepriced(lines, byIndex, months, "2026-12-03");
    expect(r.changed).toBe(true);
    expect(r.lines[1]).toEqual({ code: "road_fuel", label: "Fuel surcharge 12.5 %", qty: 10_000, unit: "base", unitPrice: 0.125, amount: 1_250 });
    expect(r.lines[0]).toBe(lines[0]);
  });

  it("stays when the month is the quote's, the tariff's fuel is fixed, or no index is set", () => {
    expect(fuelRepriced(lines, byIndex, months, "2026-10-20").changed).toBe(false);
    const fixed = { surcharges: [{ code: "FUEL", calc: "PCT", value: 10, min: null, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } } as never;
    expect(fuelRepriced(lines, fixed, months, "2026-12-03").changed).toBe(false);
    const none = fuelRepriced(lines, byIndex, [] as never, "2026-12-03");
    expect(none).toMatchObject({ changed: false, notes: [expect.stringContaining("No fuel index")] });
    // November has none: October's is used, and said.
    expect(fuelRepriced(lines, byIndex, months, "2026-11-10").notes).toEqual([expect.stringContaining("not set")]);
    expect(fuelRepriced(lines, byIndex, months, "2026-12-03").notes).toEqual([]);
  });

  it("keeps a fuel line Sales changed by hand, and says so (Test Council S12-Q1)", () => {
    // An all-in price: the fuel set to 0 on the quote. It was put back to 2,500 by the index.
    const allIn = [lines[0]!, { ...lines[1]!, amount: 0 }];
    const r = fuelRepriced(allIn, byIndex, months, "2026-12-03");
    expect(r.changed).toBe(false);
    expect(r.lines).toEqual(allIn);
    expect(r.notes).toEqual([`${QUOTE_PRICE_NOTE}the fuel surcharge was changed by hand on the quote and is kept as quoted, not set by the fuel index of the month of loading`]);
    // A fixed amount typed over the 10 %
    expect(fuelRepriced([lines[0]!, { ...lines[1]!, amount: 800 }], byIndex, months, "2026-12-03").changed).toBe(false);
    // The tariff's rounding to its money step is no change by hand
    const rounded = [lines[0]!, { ...lines[1]!, qty: 10_004, amount: 1_000 }];
    expect(fuelRepriced(rounded, byIndex, months, "2026-12-03").lines[1]).toMatchObject({ amount: 1_251, unitPrice: 0.125 });
  });

  it("counts a customer's percentage discount again on the new subtotal (Test Council S12-11)", () => {
    // Freight 20,000 + fuel 10 % = 22,000, discount 10 % = -2,200. At 12.5 %: fuel 2,500, discount -2,250 -> 20,250, not 20,300.
    const discounted: PriceLine[] = [
      { code: "road_freight", label: "Road transport (next working day)", qty: 1, unit: "shipment", unitPrice: 20_000, amount: 20_000 },
      { code: "road_fuel", label: "Fuel surcharge 10 %", qty: 20_000, unit: "base", unitPrice: 0.1, amount: 2_000 },
      { code: "road_freight", label: "Sleva 10 % / Discount 10 %", qty: 22_000, unit: "base", unitPrice: -0.1, amount: -2_200 },
    ];
    const r = fuelRepriced(discounted, byIndex, months, "2026-12-03");
    expect(r.lines.map((l) => l.amount)).toEqual([20_000, 2_500, -2_250]);
    expect(r.lines[2]).toMatchObject({ qty: 22_500, unitPrice: -0.1 });
    expect(r.lines.reduce((n, l) => n + l.amount, 0)).toBe(20_250);
    // A discount Sales changed by hand stays as quoted
    const byHand = [discounted[0]!, discounted[1]!, { ...discounted[2]!, amount: -3_000 }];
    expect(fuelRepriced(byHand, byIndex, months, "2026-12-03").lines.map((l) => l.amount)).toEqual([20_000, 2_500, -3_000]);
  });

  it("never sets the fuel below the price list's minimum: a lower index gives the minimum line the engine charges, and the discount follows", () => {
    // 12 % of 5,000 = 600 quoted, above the minimum of 500. At 8 % it would be 400: the tariff charges its minimum, 500.
    const withMin = { surcharges: [{ code: "FUEL", calc: "FUEL_INDEX", value: 0, min: 500, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } } as never;
    const quoted: PriceLine[] = [
      { code: "road_freight", label: "Road transport (next working day)", qty: 1, unit: "shipment", unitPrice: 5_000, amount: 5_000 },
      { code: "road_fuel", label: "Fuel surcharge 12 %", qty: 5_000, unit: "base", unitPrice: 0.12, amount: 600 },
      { code: "road_freight", label: "Discount 10 %", qty: 5_600, unit: "base", unitPrice: -0.1, amount: -560 },
    ];
    const r = fuelRepriced(quoted, withMin, [{ month: "2026-12", percent: 8 }] as never, "2026-12-03");
    expect(r.changed).toBe(true);
    expect(r.lines[1]).toEqual({ code: "road_fuel", label: "Fuel surcharge", qty: 1, unit: "shipment", unitPrice: 500, amount: 500 });
    // The discount on the new subtotal 5,500, the same 100 less as the fuel.
    expect(r.lines[2]).toMatchObject({ qty: 5_500, amount: -550 });
    // In both languages on a domestic lane, without the rate as a minimum line reads.
    expect(fuelRepriced(quoted, withMin, [{ month: "2026-12", percent: 8 }] as never, "2026-12-03", (p) => fuelLabel(p, true)).lines[1]!.label).toBe("Palivový příplatek / Fuel surcharge");
    // An index that keeps it above the minimum is a percentage line as before.
    expect(fuelRepriced(quoted, withMin, [{ month: "2026-12", percent: 14 }] as never, "2026-12-03").lines[1]).toMatchObject({ unit: "base", unitPrice: 0.14, amount: 700 });
  });

  it("says when the fuel is the price list's minimum, and words the new line as asked (S12-11, S12-Q4)", () => {
    const atMinimum = [lines[0]!, { code: "road_fuel", label: "Fuel surcharge", qty: 1, unit: "shipment", unitPrice: 300, amount: 300 }];
    const r = fuelRepriced(atMinimum, byIndex, months, "2026-12-03");
    expect(r.changed).toBe(false);
    expect(r.notes).toEqual([expect.stringContaining("the price list's minimum")]);
    const bilingual = [lines[0]!, { ...lines[1]!, label: "Palivový příplatek 10 % / Fuel surcharge 10 %" }];
    expect(fuelRepriced(bilingual, byIndex, months, "2026-12-03", (p) => fuelLabel(p, true)).lines[1]!.label).toBe("Palivový příplatek 12,5 % / Fuel surcharge 12.5 %");
  });
});
