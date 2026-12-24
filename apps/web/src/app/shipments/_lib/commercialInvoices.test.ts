import { describe, expect, it } from "vitest";
import { currencyWarning, invoiceCellMode, invoiceLinesToSave, invoiceTotalsByCurrency } from "./commercialInvoices";

const line = (value: string, currency = "USD", invoiceNumber = "INV-1") => ({ invoiceNumber, value, currency });

describe("invoiceTotalsByCurrency", () => {
  it("reads a value with thousands separators as the amount it is, not 12.50", () => {
    expect(invoiceTotalsByCurrency([line("12,500.00"), line("2 500,50")])).toBe("15,000.50 USD");
  });

  it("adds up per currency and counts nothing for a value that is no amount", () => {
    expect(invoiceTotalsByCurrency([line("1000", "USD"), line("3,000.00", "EUR"), line("approx. 5000", "EUR")])).toBe("1,000.00 USD · 3,000.00 EUR");
  });
});

describe("invoiceLinesToSave", () => {
  it("writes each value as the API keeps amounts and leaves the empty rows out", () => {
    expect(invoiceLinesToSave([line("12,500.00"), { invoiceNumber: "", value: "", currency: "" }, line("", "", "INV-2")])).toEqual({
      lines: [line("12500"), line("", "", "INV-2")],
    });
  });

  it("leaves out a row with a currency alone: it is no invoice (CU30 #86)", () => {
    expect(invoiceLinesToSave([line("", "EUR", ""), line("100", "EUR")])).toEqual({ lines: [line("100", "EUR")] });
  });

  it("saves an amount with no currency or an unknown one, which the dialog warns of (CU30 #80)", () => {
    expect(invoiceLinesToSave([line("100", ""), line("100", "XYZ")])).toEqual({ lines: [line("100", ""), line("100", "XYZ")] });
    expect(currencyWarning(line("100", ""))).toContain("no currency");
    expect(currencyWarning(line("100", "XYZ"))).toContain("XYZ is not a currency in the list");
    for (const fine of [line("100", "eur"), line("", ""), line("", "XYZ", "")]) expect(currencyWarning(fine)).toBe("");
  });

  it("refuses a value that is no amount, saying which", () => {
    expect(invoiceLinesToSave([line("1000"), line("2 x 40HC")])).toEqual({ error: '"2 x 40HC" is not a valid amount (max. 2 decimals)' });
  });
});

// Group recheck S24-088: a closed Co-Loading service lists every column read-only, the invoices too.
describe("invoiceCellMode", () => {
  it("shows a view's read-only invoice column as text, which opens no dialog to edit the invoices in", () => {
    expect(invoiceCellMode(["commercialInvoiceValue"], "commercialInvoiceValue")).toBe("text");
    expect(invoiceCellMode(["commercialInvoice", "commercialInvoiceValue"], "commercialInvoice")).toBe("text");
  });

  it("opens the invoices' dialog from a column the view leaves editable", () => {
    expect(invoiceCellMode(undefined, "commercialInvoiceValue")).toBe("dialog");
    expect(invoiceCellMode(["commercialInvoiceValue"], "commercialInvoice")).toBe("dialog");
  });
});
