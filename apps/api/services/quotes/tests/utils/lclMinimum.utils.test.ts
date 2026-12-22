import { describe, expect, it } from "vitest";
import { lclMinimumGateMessage } from "../../utils/lclMinimum.utils";

// A quote from before the minimum of 1 W/M, sent in bulk without being opened, went out below it.
describe("lclMinimumGateMessage", () => {
  const quote = (qty: number, over: object = {}) => ({ serviceType: "Sea LCL", sellingLines: [{ basis: "wm", qty, unitPrice: 5500, amount: qty * 5500 }], ...over });

  it("holds a Sea LCL line charged for less than the minimum, buying or selling", () => {
    expect(lclMinimumGateMessage(quote(0.2))).toMatch(/^It is priced for 0.2 W\/M, and Sea LCL is charged for 1 W\/M at least — open the quote/);
    expect(lclMinimumGateMessage(quote(1, { buyingLines: [{ basis: "wm", qty: 0.5 }] }))).toMatch(/0.5 W\/M/);
  });

  it("lets the minimum and more go, a line without a quantity, a lump sum and another freight mode", () => {
    for (const data of [quote(1), quote(2.4), quote(0), quote(0.2, { serviceType: "Sea Break Bulk" }), quote(1, { sellingLines: [{ basis: "lumpsum", qty: 0.2 }] }), null]) {
      expect(lclMinimumGateMessage(data)).toBeNull();
    }
  });
});
