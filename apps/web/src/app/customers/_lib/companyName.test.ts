import { describe, expect, it } from "vitest";
import { companyNameTooLong, renamedCompany } from "./companyName";

describe("a company renamed on its page", () => {
  it("is saved trimmed", () => {
    expect(renamedCompany("  Alfa Group s.r.o. ")).toBe("Alfa Group s.r.o.");
  });

  it("is not saved when nothing is left of the name", () => {
    expect(renamedCompany("")).toBeNull();
    expect(renamedCompany("   ")).toBeNull();
  });
});

describe("a company name longer than the server takes", () => {
  it("is refused by its bytes, a letter with a diacritic counting twice", () => {
    expect(companyNameTooLong("a".repeat(300))).toBeNull();
    expect(companyNameTooLong("a".repeat(301))).toMatch(/at most 300 characters/);
    expect(companyNameTooLong("č".repeat(150))).toBeNull();
    expect(companyNameTooLong("č".repeat(151))).not.toBeNull();
  });
});
