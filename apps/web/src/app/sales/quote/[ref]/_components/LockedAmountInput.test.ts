import { describe, expect, it } from "vitest";
import { committedAmount } from "./LockedAmountInput";

describe("committedAmount", () => {
  it("is in cents, so an amount that rounds to 0.00 asks for no selling line (SA30-2176)", () => {
    expect(committedAmount(0.004, 0)).toBe(0);
    expect(committedAmount(0.006, 0)).toBe(0.01);
    expect(committedAmount(12.5, 0)).toBe(12.5);
  });

  it("is unchanged for an amount left alone, whatever its decimals", () => {
    expect(committedAmount(12.3456, 12.3456)).toBe(12.3456);
  });
});
