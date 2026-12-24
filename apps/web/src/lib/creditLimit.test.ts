import { describe, expect, it } from "vitest";
import { isAboveLimit, limitTone, limitUsedPercent } from "./creditLimit";

describe("the credit limit used (one rule everywhere)", () => {
  it("is amber from 70 % and red from 90 %", () => {
    expect([69, 70, 89, 90, 100, 130].map(limitTone)).toEqual([undefined, "amber", "amber", "red", "red", "red"]);
    expect(limitTone(null)).toBeUndefined();
  });

  it("never says 100 % when it is over or under the limit", () => {
    expect(limitUsedPercent(12100, 12060)).toBe(101);
    expect(limitUsedPercent(12060, 12060)).toBe(100);
    expect(limitUsedPercent(12059.99, 12060)).toBe(99);
    expect(limitUsedPercent(9600, 12000)).toBe(80);
    expect(limitUsedPercent(500, 0)).toBeNull();
  });

  it("is over the limit only above it, in whole cents", () => {
    expect(isAboveLimit(1000, 1000)).toBe(false);
    expect(isAboveLimit(1000.004, 1000)).toBe(false);
    expect(isAboveLimit(1000.01, 1000)).toBe(true);
    expect(isAboveLimit(10, 0)).toBe(false);
  });
});
