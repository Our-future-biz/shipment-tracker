import { describe, expect, it } from "vitest";
import { CREDIT_LIMIT_MAX, creditLimitAmbiguity, creditLimitNotANumber, creditLimitProblem, creditLimitText } from "./creditLimit";

describe("creditLimitProblem", () => {
  it("takes no limit, 0 and every figure up to the most the server stores", () => {
    for (const limit of [null, 0, 25_000, CREDIT_LIMIT_MAX]) expect(creditLimitProblem(limit)).toBeNull();
  });

  it("refuses a figure above the most the server stores rather than clamp it", () => {
    expect(creditLimitProblem(1_500_000_000_000)).toBe("The credit limit can be at most 999,999,999,999.99.");
  });

  it("refuses a figure below 0 rather than clamp it", () => {
    expect(creditLimitProblem(-5)).toBe("The credit limit cannot be below 0. Empty the field for no limit.");
  });
});

describe("the limit as typed", () => {
  it.each([
    ["1.250.000", 1_250_000],
    ["1.250.000,50", 1_250_000.5],
    ["12.5", 12.5],
    ["12,5", 12.5],
    ["12,500", 12_500],
    ["1,250,000.50", 1_250_000.5],
    ["1 250 000", 1_250_000],
    ["1\u00a0250\u00a0000", 1_250_000],
    ["12500", 12_500],
    ["1250.500", 1250.5],
  ])("reads %s", (typed, limit) => {
    expect(Number(creditLimitText(typed))).toBe(limit);
    expect(creditLimitNotANumber(typed)).toBe(false);
    expect(creditLimitAmbiguity(typed)).toBeNull();
  });

  it("asks which of the two one dot before three digits means", () => {
    expect(creditLimitAmbiguity("12.500")).toBe('"12.500" can mean 12,500 or 12.5. Type 12500 or 12.5.');
    expect(creditLimitAmbiguity("1.250")).toBe('"1.250" can mean 1,250 or 1.25. Type 1250 or 1.25.');
  });

  it("takes text that is no number for none, and an empty field for no limit", () => {
    for (const bad of ["abc", "12 EUR", "-", "1.2.3", "1.250.0"]) expect(creditLimitNotANumber(bad)).toBe(true);
    for (const empty of ["", "  "]) expect(creditLimitNotANumber(empty)).toBe(false);
  });
});
