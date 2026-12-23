import { describe, expect, it } from "vitest";
import { pricedCargoGateMessage } from "../../utils/pricedCargo.utils";

// DR30-2215: a document read into the quote made it 14.4 W/M; sent from the list, it went out at the price of 7.
describe("pricedCargoGateMessage", () => {
  const lcl = (qty: number, over: object = {}) => ({ serviceType: "Sea LCL", weight: 3000, cbm: 14.4, sellingLines: [{ basis: "wm", qty, unitPrice: 50, amount: qty * 50 }], ...over });

  it("holds a quote priced for another cargo than it has, buying or selling", () => {
    expect(pricedCargoGateMessage(lcl(7))).toMatch(/^It is priced for 7 W\/M, and its cargo is 14.4 W\/M now — open the quote/);
    expect(pricedCargoGateMessage(lcl(14.4, { buyingLines: [{ basis: "wm", qty: 7, unitPrice: 40 }] }))).toMatch(/priced for 7/);
    expect(pricedCargoGateMessage({ serviceType: "Air", weight: 300, cbm: 3, sellingLines: [{ basis: "kg", qty: 300, unitPrice: 2 }] })).toMatch(/500 chargeable kg/);
  });

  it("counts a container line's own type, or its own lines", () => {
    const fcl = (line: object) => ({ serviceType: "Sea FCL", containers: [{ id: "a", type: "40' HC", qty: 2 }, { id: "b", type: "20' GP", qty: 1 }], sellingLines: [{ basis: "container", unitPrice: 900, ...line }] });
    expect(pricedCargoGateMessage(fcl({ containerType: "40' HC", qty: 2 }))).toBeNull();
    expect(pricedCargoGateMessage(fcl({ containerType: "20' DC", qty: 1 }))).toBeNull();
    expect(pricedCargoGateMessage(fcl({ containerType: "40' HC", containerLines: ["b"], qty: 2 }))).toMatch(/0 containers now/);
    expect(pricedCargoGateMessage(fcl({ containerType: "40' HC", qty: 1 }))).toMatch(/2 containers now/);
  });

  it("lets a quote in step go, the Sea LCL minimum, a lump sum, and a line with no rate or quantity", () => {
    const line = (l: object) => lcl(1, { sellingLines: [l] });
    for (const data of [lcl(14.4), lcl(1, { weight: 100, cbm: 0.2 }), line({ basis: "lumpsum", qty: 7, unitPrice: 5 }), line({ basis: "wm", qty: 0, unitPrice: 0, amount: 90 }), line({ basis: "wm", unitPrice: 5 }), null]) {
      expect(pricedCargoGateMessage(data)).toBeNull();
    }
  });
});
