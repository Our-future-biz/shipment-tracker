import { describe, expect, it } from "vitest";
import { convert } from "./fx";

describe("convert", () => {
  it("converts through CZK", () => {
    expect(convert(100, "EUR", "CZK", { CZK: 1, EUR: 25 })).toBe(2500);
    expect(convert(2500, "CZK", "EUR", { CZK: 1, EUR: 25 })).toBe(100);
  });

  it("is null when a side has no rate", () => {
    expect(convert(100, "USD", "EUR", { CZK: 1, EUR: 25 })).toBeNull();
  });

  // CDB-1329: an EUR customer's EUR invoice stays owed while the rates are not in.
  it("keeps an amount already in the target currency without any rate", () => {
    expect(convert(500, "EUR", "EUR", { CZK: 1 })).toBe(500);
    expect(convert(500, "", "CZK", {})).toBe(500);
  });
});
