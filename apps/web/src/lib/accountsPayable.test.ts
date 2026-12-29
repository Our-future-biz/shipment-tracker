import { describe, expect, it } from "vitest";
import { invoiceAlsoOnText } from "./accountsPayable";

describe("invoiceAlsoOnText (no. 19)", () => {
  it("names the invoice and where else it is, and says nothing without it", () => {
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "MSC" })).toBe("");
    expect(invoiceAlsoOnText({ invoiceNumber: " FV-1", vendor: "MSC", invoiceAlsoOn: ["CZ1", "a Master Job"] })).toMatch(/^Invoice FV-1 of MSC is also on CZ1, a Master Job: /);
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "", invoiceAlsoOn: ["CZ1", "CZ2", "CZ3", "CZ4", "CZ5"] })).toMatch(/^Invoice FV-1 is also on CZ1, CZ2, CZ3 and 2 more: /);
  });

  it("says that Accounts Payable has it twice when the others are on the supplier's linked invoice", () => {
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "MSC", invoiceTwiceOn: ["CZ1"] })).toBe(
      "Invoice FV-1 of MSC is also on CZ1: Accounts Payable has it twice, until the supplier typed by hand is linked there. If yours is another invoice, correct the number.",
    );
    expect(invoiceAlsoOnText({ invoiceNumber: "FV-1", vendor: "MSC", invoiceAlsoOn: ["CZ1"], invoiceTwiceOn: ["CZ2"] })).toMatch(/also on CZ1: Accounts Payable takes them as one invoice; and on CZ2: Accounts Payable has it twice, until .* there\. If yours/);
  });
});
