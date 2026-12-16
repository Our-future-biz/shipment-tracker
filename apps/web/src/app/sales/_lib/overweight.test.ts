import { describe, expect, it } from "vitest";
import type { CostLine, SalesQuoteData } from "./types";
import { isOverweight, overweightLine, overweightUnexplained, staleOverweightReason, unpricedOverweight, withOverweight } from "./overweight";

// 12,599 kg in 5 cbm: 0.4 cbm/t.
const dense: SalesQuoteData = { serviceType: "Sea LCL", weight: 12599, cbm: 5, currency: "EUR" };
const freight: CostLine = { type: "Ocean freight", description: "LCL", currency: "EUR", amount: 300 };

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

describe("withOverweight", () => {
  it("puts the surcharge to selling at 0, once", () => {
    const patch = withOverweight({ ...dense, sellingLines: [freight] });
    expect(patch).toEqual({ sellingLines: [freight, overweightLine(dense)] });
    expect(patch!.sellingLines![1]).toMatchObject({ description: "Overweight surcharge", amount: 0, basis: "lumpsum" });
    expect(withOverweight({ ...dense, ...patch })).toBeNull();
  });

  it("does not put it back once removed with a reason, and drops the reason once it is priced", () => {
    expect(withOverweight({ ...dense, sellingLines: [freight], overweightReason: "In the freight" })).toBeNull();
    const priced = { ...overweightLine(dense), amount: 80 };
    expect(withOverweight({ ...dense, sellingLines: [priced], overweightReason: "In the freight" })).toEqual({ overweightReason: undefined });
  });

  it("takes the line at 0 away once the quote is not overweight, keeping the reason; a priced line stays", () => {
    const light = { ...dense, weight: 1500 };
    expect(withOverweight({ ...light, sellingLines: [freight, overweightLine(dense)], overweightReason: "x" })).toEqual({ sellingLines: [freight] });
    expect(withOverweight({ ...light, sellingLines: [freight], overweightReason: "x" })).toBeNull();
    expect(withOverweight({ ...light, sellingLines: [{ ...overweightLine(dense), amount: 80 }] })).toBeNull();
    expect(withOverweight({ ...light, sellingLines: [freight] })).toBeNull();
  });
});

describe("overweightUnexplained", () => {
  it("asks while the surcharge is at 0 without a reason", () => {
    const at0 = { ...dense, sellingLines: [overweightLine(dense)] };
    expect(overweightUnexplained(at0)).toBe(true);
    expect(overweightUnexplained({ ...at0, overweightReason: "Agreed" })).toBe(false);
    expect(overweightUnexplained({ ...dense, sellingLines: [{ ...overweightLine(dense), amount: 80 }] })).toBe(false);
    expect(overweightUnexplained({ ...at0, weight: 1500 })).toBe(false);
  });

  it("leaves the surcharge at 0 off the customer's quotation", () => {
    expect(unpricedOverweight(overweightLine(dense))).toBe(true);
    expect(unpricedOverweight({ ...overweightLine(dense), amount: 80 })).toBe(false);
    expect(unpricedOverweight(freight)).toBe(false);
  });
});

describe("withOverweight while a weight is typed over (SAL-0590)", () => {
  it("keeps the reason through the figures on the way, so the surcharge does not come back at 0", () => {
    let quote: SalesQuoteData = { ...dense, sellingLines: [freight], overweightReason: "TEST dohoda" };
    for (const weight of [1, 11, 110, 1100, 11000]) {
      quote = { ...quote, weight };
      quote = { ...quote, ...withOverweight(quote) };
    }
    expect(quote.overweightReason).toBe("TEST dohoda");
    expect(quote.sellingLines).toEqual([freight]);
  });
});

describe("staleOverweightReason", () => {
  it("drops the reason of a quote no longer overweight, and only then", () => {
    expect(staleOverweightReason({ ...dense, weight: 1500, overweightReason: "In the freight" })).toEqual({ overweightReason: undefined });
    expect(staleOverweightReason({ ...dense, serviceType: "Air", overweightReason: "In the freight" })).toEqual({ overweightReason: undefined });
    expect(staleOverweightReason({ ...dense, overweightReason: "In the freight" })).toBeNull();
    expect(staleOverweightReason({ ...dense, weight: 1500 })).toBeNull();
  });

  it("lets a later overweight cargo put its surcharge to Pricing and ask again", () => {
    // Removed with a reason, then the cargo is made light and the Cargo step left.
    let quote: SalesQuoteData = { ...dense, sellingLines: [freight], overweightReason: "In the freight" };
    quote = { ...quote, weight: 1500 };
    quote = { ...quote, ...withOverweight(quote), ...staleOverweightReason(quote) };
    expect(quote.overweightReason).toBeUndefined();
    // Another cargo, overweight again: the surcharge is back at 0, and leaving Pricing asks.
    quote = { ...quote, weight: 9000 };
    quote = { ...quote, ...withOverweight(quote) };
    expect(quote.sellingLines).toEqual([freight, overweightLine(dense)]);
    expect(overweightUnexplained(quote)).toBe(true);
  });
});
