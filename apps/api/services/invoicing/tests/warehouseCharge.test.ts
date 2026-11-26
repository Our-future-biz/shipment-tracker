import { describe, expect, it } from "vitest";
import { warehouseChargeValues } from "../lib/warehouseCharge";

// Owl Council 2, F5: a warehouse charge accepted onto a job's Selling keeps the charge it came from.

const ID = "27e6061e-7274-4e4b-9807-f0d254018d38";
const charge = (over = {}) => ({ ref: `warehouse:${ID}:storage`, category: "cfs_storage", description: " Warehouse storage WCZ2026000045: 5 days after 7 free ", qty: 5, unitPrice: 120, currency: "czk", ...over });

describe("a warehouse charge as a selling line", () => {
  it("is written per unit, rounded to the cent, with its reference", () => {
    expect(warehouseChargeValues(charge({ unitPrice: 120.456 }))).toEqual({
      values: { sourceWarehouseRef: `warehouse:${ID}:storage`, category: "cfs_storage", description: "Warehouse storage WCZ2026000045: 5 days after 7 free", qty: "5.00", amount: "120.46", currency: "CZK" },
    });
    // A price of nothing is a price (work done and not charged is waived on the line itself).
    expect(warehouseChargeValues(charge({ unitPrice: 0 }))).toMatchObject({ values: { amount: "0.00" } });
  });

  it("must name its warehouse record and charge", () => {
    for (const ref of ["", "storage", `trucking:consignment:${ID}`, `warehouse:${ID}`, "warehouse:not-an-id:storage", `warehouse:${ID}:Storage Fee`]) {
      expect(warehouseChargeValues(charge({ ref })), ref).toEqual({ refused: expect.stringMatching(/must name its warehouse record/) });
    }
    expect(warehouseChargeValues(charge({ ref: `WAREHOUSE:${ID.toUpperCase()}:storage` }))).toMatchObject({ values: { sourceWarehouseRef: `warehouse:${ID}:storage` } });
  });

  it("refuses a quantity of nothing, a price that is no number, a currency that is no code and an empty text", () => {
    expect(warehouseChargeValues(charge({ qty: 0 }))).toEqual({ refused: expect.stringMatching(/quantity/) });
    expect(warehouseChargeValues(charge({ unitPrice: -1 }))).toEqual({ refused: expect.stringMatching(/price per unit/) });
    expect(warehouseChargeValues(charge({ unitPrice: Number.NaN }))).toEqual({ refused: expect.stringMatching(/price per unit/) });
    expect(warehouseChargeValues(charge({ currency: "Kč" }))).toEqual({ refused: expect.stringMatching(/3-letter/) });
    expect(warehouseChargeValues(charge({ description: "  " }))).toEqual({ refused: expect.stringMatching(/needs a text/) });
  });
});
