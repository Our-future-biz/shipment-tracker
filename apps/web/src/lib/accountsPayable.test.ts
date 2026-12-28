import { describe, expect, it } from "vitest";
import { invoiceAlsoOnText } from "./accountsPayable";

describe("invoiceAlsoOnText (no. 19)", () => {
  it("names the invoice and where else it is, and says nothing without it", () => {
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "MSC" })).toBe("");
    expect(invoiceAlsoOnText({ invoiceNumber: " FV-1", vendor: "MSC", invoiceAlsoOn: ["CZ1", "a Master Job"] })).toMatch(/^Invoice FV-1 of MSC is also on CZ1, a Master Job: /);
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "", invoiceAlsoOn: ["CZ1", "CZ2", "CZ3", "CZ4", "CZ5"] })).toMatch(/^Invoice FV-1 is also on CZ1, CZ2, CZ3 and 2 more: /);
  });
});
