import { describe, expect, it } from "vitest";
import { truckingLineQty } from "./truckingLineQty";

describe("truckingLineQty (TRC-1866, TRC-1867)", () => {
  it("shows a trucking line's qty, unit and unit price as the tariff priced it", () => {
    expect(truckingLineQty({ tariffRef: "trucking:v1:D1", qty: 300, unit: "kg", unitPrice: 5, amount: 1500 })).toEqual({ quantity: "300 kg", rate: "× 5.00" });
    expect(truckingLineQty({ tariffRef: "trucking:v1:D1", qty: 1500, unit: "base", unitPrice: 0.05, amount: 75 })).toEqual({ quantity: "1,500 base", rate: "× 0.05" });
  });

  it("leaves other lines, and trucking lines without a unit, to the basis", () => {
    expect(truckingLineQty({ tariffRef: "ocean:abc", qty: 2, unit: "container", unitPrice: 900, amount: 1800 })).toBeNull();
    expect(truckingLineQty({ tariffRef: "trucking:v1:D1", amount: 300 })).toBeNull();
    expect(truckingLineQty({ tariffRef: "trucking:v1:D1", basis: "kg", qty: 300, unit: "kg", unitPrice: 5, amount: 1500 })).toBeNull();
  });

  it("shows a line whose amount was changed by hand as a lump sum again", () => {
    expect(truckingLineQty({ tariffRef: "trucking:v1:D1", qty: 300, unit: "kg", unitPrice: 5, amount: 1600 })).toBeNull();
  });
});
