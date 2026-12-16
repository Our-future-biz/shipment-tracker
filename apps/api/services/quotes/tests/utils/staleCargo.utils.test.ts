import { describe, expect, it } from "vitest";
import { cargoWeight, isOverweight, staleCargo, withoutStaleCargo } from "../../utils/staleCargo.utils";

// The twins of the web's staleHeavyPieces (heavyPieces.test.ts) and staleOverweightReason
// (overweight.test.ts), with the same figures.

const freight = { type: "Ocean freight", description: "LCL", currency: "EUR", amount: 300 };
const surcharge = { type: "Handling", description: "Extra handling", currency: "EUR", amount: 50, pairId: "heavy-pieces" };
const warehouseFee = { type: "Handling", description: "Heavy Cargo Handling Fee", currency: "EUR", amount: 800, pairId: "heavy-cargo-warehouse" };
const heavy = {
  serviceType: "Sea LCL",
  heavyPieces: { anyOver2t: true, pieces: { "2000": 1 } },
  buyingLines: [freight, surcharge, warehouseFee],
  sellingLines: [freight, surcharge],
};
// 12,599 kg in 5 cbm: 0.4 cbm/t.
const dense = { serviceType: "Sea LCL", weight: 12599, cbm: 5, currency: "EUR" };

describe("cargoWeight", () => {
  it("weighs the container lines, else the package lines, else the typed weight", () => {
    const packages = [{ qty: 2, weight: 500, length: 100, width: 100, height: 100 }];
    expect(cargoWeight({ weight: 9000, cbm: 4, packages, containers: [{ qty: 2, weight: 3000 }] }).grossWeight).toBe(6000);
    expect(cargoWeight({ weight: 9000, cbm: 4, packages })).toEqual({ grossWeight: 1000, weightRatio: 2 });
    expect(cargoWeight({ weight: "1800.456", cbm: 4 })).toEqual({ grossWeight: 1800.46, weightRatio: 2.22 });
    expect(cargoWeight({ weight: 1800 })).toEqual({ grossWeight: 1800, weightRatio: null });
    expect(cargoWeight({ packages: "x", containers: [null, 3] })).toEqual({ grossWeight: 0, weightRatio: null });
  });
});

describe("isOverweight", () => {
  it("is a Sea LCL shipment of over 2 t under 2.2 cbm/t", () => {
    expect(isOverweight(dense)).toBe(true);
    expect(isOverweight({ ...dense, serviceType: "Air" })).toBe(false);
    expect(isOverweight({ ...dense, weight: 2000, cbm: 1 })).toBe(false);
    // 2.5 t in 6 cbm: 2.4 cbm/t.
    expect(isOverweight({ ...dense, weight: 2500, cbm: 6 })).toBe(false);
    // Without a volume there is no ratio to judge by.
    expect(isOverweight({ ...dense, cbm: 0 })).toBe(false);
  });
});

describe("staleCargo", () => {
  it("takes the answer, its surcharge and the warehouse's fee off a shipment made lighter than 2 t", () => {
    expect(staleCargo({ ...heavy, weight: 1800 })).toEqual({
      set: { heavyPieces: { anyOver2t: false }, buyingLines: [freight], sellingLines: [freight] },
      drop: [],
    });
  });

  it("leaves a shipment of 2 t or more, one without a weight and another service alone", () => {
    expect(staleCargo({ ...heavy, weight: 2000 })).toBeNull();
    expect(staleCargo({ ...heavy, weight: 0 })).toBeNull();
    expect(staleCargo({ ...heavy, weight: 1800, serviceType: "Sea FCL" })).toBeNull();
    expect(staleCargo({ ...heavy, weight: 1800, heavyPieces: { anyOver2t: false } })).toBeNull();
  });

  it("drops the overweight reason of a quote no longer overweight, and only then", () => {
    expect(staleCargo({ ...dense, weight: 1500, overweightReason: "In the freight" })).toEqual({ set: {}, drop: ["overweightReason"] });
    expect(staleCargo({ ...dense, serviceType: "Air", overweightReason: "In the freight" })).toEqual({ set: {}, drop: ["overweightReason"] });
    expect(staleCargo({ ...dense, overweightReason: "In the freight" })).toBeNull();
    expect(staleCargo({ ...dense, weight: 1500 })).toBeNull();
  });

  it("reads anything that is no quote document as nothing to take off", () => {
    expect(staleCargo(null)).toBeNull();
    expect(staleCargo([heavy])).toBeNull();
    expect(staleCargo({ ...heavy, weight: 1800, buyingLines: "x" })!.set.buyingLines).toEqual([]);
  });
});

describe("withoutStaleCargo", () => {
  it("is the document with the keys written and the reason gone", () => {
    const data = { ...heavy, weight: 1800, cbm: 3, overweightReason: "In the freight" };
    expect(withoutStaleCargo(data, staleCargo(data)!)).toEqual({
      serviceType: "Sea LCL",
      weight: 1800,
      cbm: 3,
      heavyPieces: { anyOver2t: false },
      buyingLines: [freight],
      sellingLines: [freight],
    });
  });
});
