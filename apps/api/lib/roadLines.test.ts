import { describe, expect, it } from "vitest";
import { chargeCodeOf, customerLabel, customerLines, fuelLabel } from "./roadLines";

// The road price lines as the customer reads them (Owl Council 3, S3), with their charge codes (F8).

const line = (code: string, label: string, amount: number, over: Record<string, unknown> = {}) => ({ code, label, qty: 1, unit: "shipment", unitPrice: amount, amount, ...over });

describe("the customer's words", () => {
  it("says what is paid for, not the engine's notes", () => {
    expect(customerLabel(line("FREIGHT", "Freight D1, zone 3, 0–500 kg — charged at the 500–1000 kg price (break-point, cheaper)", 4000), "D1")).toBe("Road transport (next working day)");
    expect(customerLabel(line("FUEL", "Fuel surcharge 12 % (index 2026-10; 2026-11 not set)", 480, { unit: "base", qty: 4000, unitPrice: 0.12 }), "D1")).toBe("Fuel surcharge 12 %");
    expect(customerLabel(line("TAIL_LIFT", "Tail lift — minimum", 300), null)).toBe("Tail lift");
    expect(customerLabel(line("DISCOUNT", "Customer discount −5 %", -220, { unit: "base", unitPrice: -0.05 }), null)).toBe("Discount 5 %");
    // "Agreed price" is our word for how it was priced: the customer's invoice says what is paid for (Test Council S12-13; it pinned "Agreed price").
    expect(customerLabel(line("AGREED", "Agreed price", 5000), null)).toBe("Road transport");
    expect(customerLabel(line("AGREED", "Agreed price", 5000), "D2")).toBe("Road transport (2 working days)");
  });

  it("reads in Czech and English on a domestic lane (Test Council S12-Q4)", () => {
    expect(customerLabel(line("FREIGHT", "Freight D1, zone 3", 4000), "D1", true)).toBe("Silniční doprava (následující pracovní den) / Road transport (next working day)");
    expect(customerLabel(line("FUEL", "Fuel surcharge 12.5 % (index 2026-12)", 500, { unit: "base", qty: 4000, unitPrice: 0.125 }), "D1", true)).toBe("Palivový příplatek 12,5 % / Fuel surcharge 12.5 %");
    expect(customerLabel(line("TOLL", "Toll", 300), null, true)).toBe("Mýtné / Road toll");
    expect(customerLabel(line("DISCOUNT", "Customer discount −5 %", -220, { unit: "base", unitPrice: -0.05 }), null, true)).toBe("Sleva 5 % / Discount 5 %");
    expect(customerLabel(line("AGREED", "Agreed price", 5000), "EXP_1200", true)).toBe("Silniční doprava (Expres do 12:00) / Road transport (Express by 12:00)");
    expect(fuelLabel("12.5", true)).toBe("Palivový příplatek 12,5 % / Fuel surcharge 12.5 %");
    expect(fuelLabel("12.5")).toBe("Fuel surcharge 12.5 %");
    // A line the quote worded already (its code is a charge code) keeps its text.
    expect(customerLabel(line("road_fuel", "Palivový příplatek 10 % / Fuel surcharge 10 %", 400), "D1", true)).toBe("Palivový příplatek 10 % / Fuel surcharge 10 %");
    // Every surcharge the engine names has its Czech words.
    for (const code of ["FUEL", "TOLL", "ADR", "TAIL_LIFT", "AVIZACE", "TIME_WINDOW", "B2C", "WAITING_TIME", "REDELIVERY", "INSURANCE", "REMOTE_AREA", "NON_STACKABLE"]) {
      expect(customerLabel(line(code, code, 100), null, true)).toMatch(/^.+ \/ .+$/);
    }
  });

  it("folds an uplift into the freight, the total the same", () => {
    const lines = [line("FREIGHT", "Freight", 4000), line("FUEL", "Fuel 10 %", 400, { unit: "base", qty: 4000, unitPrice: 0.1 }), line("DISCOUNT", "Customer uplift +3 %", 132, { unit: "base", unitPrice: 0.03 })];
    const shown = customerLines(lines, "EXP_1000");
    expect(shown.map((l) => [l.label, l.amount])).toEqual([
      ["Road transport (Express by 10:00)", 4132],
      ["Fuel surcharge 10 %", 400],
    ]);
    expect(shown.reduce((n, l) => n + l.amount, 0)).toBe(4532);
  });

  it("charge codes: each surcharge its own, a charge code kept, the rest road freight", () => {
    expect(["FUEL", "TOLL", "WAITING_TIME", "FREIGHT", "road_fuel", "AGREED"].map(chargeCodeOf)).toEqual(["road_fuel", "road_toll", "waiting_time", "road_freight", "road_fuel", "road_freight"]);
  });
});
