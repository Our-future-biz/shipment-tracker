import { describe, expect, it } from "vitest";
import { CREDIT_LIMIT_MAX, creditLimitProblem } from "./creditLimit";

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
