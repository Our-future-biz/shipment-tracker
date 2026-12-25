import { describe, expect, it } from "vitest";
import { branchCountryCode } from "../lib/branchCountry";

describe("branchCountryCode", () => {
  it("is the stored code, whatever the name", () => {
    expect(branchCountryCode({ country: "Germany", countryCode: "CZ" })).toBe("CZ");
  });

  it("is read from the country's name when no code was stored", () => {
    expect(branchCountryCode({ country: "Czechia", countryCode: null })).toBe("CZ");
    expect(branchCountryCode({ country: "germany", countryCode: "" })).toBe("DE");
  });

  it("is null when neither says it", () => {
    expect(branchCountryCode({ country: "Nowhere", countryCode: null })).toBeNull();
    expect(branchCountryCode({ country: "", countryCode: null })).toBeNull();
  });
});
