import { describe, expect, it } from "vitest";
import { freightTons, splitTons } from "../lib/freightTons";

describe("freightTons (as the web's shipmentFreight)", () => {
  it("takes weight and volume from the cargo dimensions when there are any", () => {
    const dims = [{ pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250" }];
    expect(freightTons(dims, { totalWeightTons: "9", totalVolumeCbm: "9" })).toEqual({ tons: 0.5, cbm: 1.92, freightTon: 1.92 });
  });

  it("counts a line's typed volume when its sizes are not known", () => {
    const dims = [{ pieces: "3", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "100", volumePerPcM3: "1.5" }];
    expect(freightTons(dims, {})).toEqual({ tons: 0.3, cbm: 4.5, freightTon: 4.5 });
  });

  it("takes what the containers say, else the cargo lines, over the typed totals", () => {
    const box = { packages: "", packageType: "", type: "", teu: "", grossWeight: "3 000", volume: "15" };
    const item = { pieces: "", packageType: "", hsCode: "", cargoDescription: "", grossWeight: "1200" };
    const typed = { totalWeightTons: "2.5", totalVolumeCbm: "5" };
    expect(freightTons([], typed, [box], [item])).toEqual({ tons: 3, cbm: 15, freightTon: 15 });
    expect(freightTons([], typed, [], [item])).toEqual({ tons: 1.2, cbm: 5, freightTon: 5 });
    const dims = [{ pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "100", volumePerPcM3: "1" }];
    expect(freightTons(dims, typed, [box], [item])).toEqual({ tons: 0.1, cbm: 1, freightTon: 1 });
  });

  it("falls back to the typed totals, W/M being the greater", () => {
    expect(freightTons([], { totalWeightTons: "12.03", totalVolumeCbm: "4" })).toEqual({ tons: 12.03, cbm: 4, freightTon: 12.03 });
    expect(freightTons([], {}).freightTon).toBe(0);
  });
});

// Council Outlay 17, R3: an air master job's costs were split by W/M, where 1 m³ weighs a tonne; the airline charges it
// as 166.7 kg.
describe("splitTons (as the web's splitFreight)", () => {
  const heavy = { tons: 2, cbm: 4, freightTon: 4 };
  const light = { tons: 0.5, cbm: 10, freightTon: 10 };

  it("is the W/M, and by air the chargeable weight in tonnes", () => {
    expect([light, heavy].map((f) => splitTons(f, false))).toEqual([10, 4]);
    // 10 m³ are 1,666.7 kg; 2,000 kg gross are more than 4 m³ (666.7 kg).
    expect([light, heavy].map((f) => splitTons(f, true))).toEqual([1.6667, 2]);
  });

  it("is 0 by air too for a shipment with neither weight nor volume", () => {
    expect(splitTons({ tons: 0, cbm: 0, freightTon: 0 }, true)).toBe(0);
  });
});
