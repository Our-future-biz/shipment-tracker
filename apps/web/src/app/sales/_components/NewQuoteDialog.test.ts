import { describe, expect, it } from "vitest";
import { copiedQuoteStart, newQuoteData } from "./NewQuoteDialog";

// The Freight Mode is asked in "Create new quote" (User Council S17, owner's answer Q33): the server
// gives the reference its letters from the start (QCZFCL…), so it doesn't change while the quote is filled.
describe("newQuoteData", () => {
  it("creates the quote with the Freight Mode picked, over what it starts with", () => {
    expect(newQuoteData({}, "Sea FCL")).toEqual({ serviceType: "Sea FCL" });
    expect(newQuoteData({ customerName: "Alfa s.r.o.", customerId: "c1" }, "Air")).toEqual({ customerName: "Alfa s.r.o.", customerId: "c1", serviceType: "Air" });
  });

  it("takes the mode picked in the dialog, not one the start brings", () => {
    expect(newQuoteData({ serviceType: "Road" }, "Rail")).toEqual({ serviceType: "Rail" });
  });
});

// "Copy from a previous quote": a new quote with its own reference, starting with an earlier one's sections.
describe("copiedQuoteStart", () => {
  const earlier = {
    customerName: "Beta a.s.",
    customerId: "c2",
    pol: "Hamburg (DEHAM)",
    commodity: "Machinery",
    currency: "USD",
    sellingLines: [{ type: "Ocean freight", description: "OF", currency: "USD", amount: 1000 }],
    shippingTerms: "FCL standard",
  };

  it("takes the ticked sections whole, and nothing of the others", () => {
    const copied = copiedQuoteStart(earlier, ["customer", "routing"], null);
    expect(copied.customerName).toBe("Beta a.s.");
    expect(copied.pol).toBe("Hamburg (DEHAM)");
    expect(copied.commodity).toBeUndefined();
    expect(copied.sellingLines).toBeUndefined();
  });

  it("made for a customer, stays that customer's, the earlier quote's prices in their currency", () => {
    const copied = copiedQuoteStart(earlier, ["customer", "pricing"], { customerName: "Alfa s.r.o.", customerId: "c1", currency: "EUR" });
    expect([copied.customerName, copied.customerId]).toEqual(["Alfa s.r.o.", "c1"]);
    expect(copied.currency).toBe("USD");
    expect(copied.sellingLines).toHaveLength(1);
  });
});
