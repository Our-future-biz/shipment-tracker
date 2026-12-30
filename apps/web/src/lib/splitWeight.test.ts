import { describe, expect, it } from "vitest";
import { splitFreight, splitWeightWords } from "./splitWeight";

const freight = (tons: number, cbm: number) => ({ tons, cbm, freightTon: Math.max(tons, cbm) });

describe("what a shipment weighs in a master job's split", () => {
  it("is its W/M, and on an air master job its chargeable weight (R3)", () => {
    expect(splitFreight(freight(0.5, 10), false).freightTon).toBe(10);
    // 10 m³ of air cargo weigh 1,666.7 kg, and 2,000 kg on 4 m³ weigh what they are.
    expect(splitFreight(freight(0.5, 10), true).freightTon).toBe(1.6667);
    expect(splitFreight(freight(2, 4), true).freightTon).toBe(2);
    expect(splitFreight(freight(0, 0), true).freightTon).toBe(0);
  });

  it("reads as W/M, or in kg with a price per kg", () => {
    const sea = splitWeightWords(false);
    expect([sea.option, sea.figure(1.6667), sea.withUnit(2), sea.unitPrice(4000, 2)]).toEqual(["W/M", "1.667", "2.000 W/M", 2000]);
    const air = splitWeightWords(true);
    expect([air.head, air.figure(1.6667), air.withUnit(2), air.unitPrice(4000, 2)]).toEqual(["Chargeable weight (kg)", "1,666.7", "2,000.0 kg", 2]);
  });
});
