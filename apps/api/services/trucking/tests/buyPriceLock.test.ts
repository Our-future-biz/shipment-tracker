import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { assertBuyChangeAllowed, priceRaised, raisers, type BuyLockFacts } from "../lib/buyPriceLock";

const facts = (over: Partial<BuyLockFacts> = {}): BuyLockFacts => ({ what: "Trip LCZ2600000012", orderOut: false, invoiceNumber: null, manager: false, reason: "", ...over });

describe("assertBuyChangeAllowed", () => {
  it("lets anyone change the price before the order goes out", () => {
    expect(assertBuyChangeAllowed(facts())).toEqual({ afterOrder: false });
  });

  it("after the order: a manager only, with a reason, flagged as a reprice", () => {
    expect(() => assertBuyChangeAllowed(facts({ orderOut: true }))).toThrow(/only a manager can change its price/);
    expect(() => assertBuyChangeAllowed(facts({ orderOut: true, manager: true, reason: "  a " }))).toThrow(/Give the reason/);
    expect(assertBuyChangeAllowed(facts({ orderOut: true, manager: true, reason: "fuel surcharge" }))).toEqual({ afterOrder: true });
  });

  it("never once it is on a haulier invoice, not even for a manager", () => {
    expect(() => assertBuyChangeAllowed(facts({ invoiceNumber: "FV2026-118", orderOut: true, manager: true, reason: "agreed" }))).toThrow(
      "Trip LCZ2600000012 is on haulier invoice FV2026-118: its price can no longer change",
    );
  });
});

// Owl Council 4, K20: who raised the price after the order does not approve its invoice.
describe("who raised the price after the order", () => {
  it("a higher total, another currency by its CZK, and one that cannot be told", () => {
    expect(priceRaised({ total: 100, currency: "CZK" }, { total: 101, currency: "CZK" })).toBe(true);
    expect(priceRaised({ total: 100, currency: "CZK" }, { total: 100, currency: "CZK" })).toBe(false);
    expect(priceRaised({ total: 100, currency: "EUR", totalCzk: 2500 }, { total: 2400, currency: "CZK", totalCzk: 2400 })).toBe(false);
    expect(priceRaised({ total: 100, currency: "EUR", totalCzk: null }, { total: 2400, currency: "CZK", totalCzk: 2400 })).toBe(true);
    expect(priceRaised(null, { total: 1, currency: "CZK" })).toBe(true);
  });

  it("everyone who raised it is kept, once each; lowering it adds nobody and takes nobody off", () => {
    const [low, high] = [{ total: 100, currency: "CZK" }, { total: 200, currency: "CZK" }];
    expect(raisers(null, "a", low, high)).toEqual(["a"]);
    expect(raisers(["a"], "a", low, high)).toEqual(["a"]);
    expect(raisers(["a"], "b", low, high)).toEqual(["a", "b"]);
    expect(raisers(["a"], "b", high, low)).toEqual(["a"]);
  });
});
