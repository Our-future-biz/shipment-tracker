import { describe, expect, it } from "vitest";
import { amountWords, countedTwiceNotice } from "./countedTwice";

describe("the shipments that may carry a cost twice", () => {
  it("are counted once each, however many charges", () => {
    expect(countedTwiceNotice([{ shipmentId: "a" }, { shipmentId: "a" }])).toBe("1 shipment may carry a master job's cost twice");
    expect(countedTwiceNotice([{ shipmentId: "a" }, { shipmentId: "b" }])).toBe("2 shipments may carry a master job's cost twice");
  });

  it("show each amount with what tells which cost it is", () => {
    expect(amountWords({ amount: "1600.00", currency: "EUR", estimate: true, vendor: "", invoiceNumber: "" })).toEqual({ amount: "1,600.00 EUR", note: "estimate" });
    expect(amountWords({ amount: "500.00", currency: "EUR", estimate: false, vendor: "MSC", invoiceNumber: " MSC-1 " })).toEqual({ amount: "500.00 EUR", note: "MSC · invoice MSC-1" });
  });
});
