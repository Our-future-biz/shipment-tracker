import { describe, expect, it } from "vitest";
import { isPrepaymentTerms } from "../paymentTerms";

describe("isPrepaymentTerms", () => {
  it("is so only for terms that name a prepayment", () => {
    for (const terms of ["Prepayment", "100% PREPAYMENT before release"]) expect(isPrepaymentTerms(terms)).toBe(true);
    for (const terms of ["14 days", "", null, undefined]) expect(isPrepaymentTerms(terms)).toBe(false);
  });
});
