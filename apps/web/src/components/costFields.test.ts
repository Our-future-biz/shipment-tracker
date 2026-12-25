import { describe, expect, it } from "vitest";
import { notAnAmount } from "./costFields";

describe("why a typed amount is not saved", () => {
  it("says the amount is too high when that is why (fault 127)", () => {
    expect(notAnAmount("1000000000000")).toBe('"1000000000000" is too high (max. 12 digits before the decimal point)');
    expect(notAnAmount("-1,000,000,000,000.00")).toContain("is too high");
    expect(notAnAmount("1.250")).toBe('"1.250" is not a valid amount (max. 2 decimals)');
    expect(notAnAmount("999999999999.999")).toContain("max. 2 decimals");
    expect(notAnAmount("abc")).toContain("is not a valid amount");
  });
});
