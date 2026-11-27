import { describe, expect, it } from "vitest";
import { fuelRepriced } from "../lib/fuelAtBooking";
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
    expect(fuelRepriced(lines, byIndex, [] as never, "2026-12-03")).toMatchObject({ changed: false, note: expect.stringContaining("No fuel index") });
    // November has none: October's is used, and said.
    expect(fuelRepriced(lines, byIndex, months, "2026-11-10").note).toContain("not set");
  });
});
