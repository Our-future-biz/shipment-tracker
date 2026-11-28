import { describe, expect, it } from "vitest";
import { earlierThan, exportCountText, lastMonth, leftOutText, numbersText, pohodaState, skippedOf } from "./pohodaExport";

// Exporting haulier invoices to Pohoda (Owl Council 3, D13).
describe("the export to Pohoda", () => {
  it("starts with last month, across a year end", () => {
    expect(lastMonth("2026-11-27")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(lastMonth("2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(lastMonth("2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  // Test Council S11-04: an invoice approved after its month was exported.
  it("says which approved documents are in no export yet, and which of them are from before the period", () => {
    expect(pohodaState({ status: "APPROVED", pohodaExportedAt: null })).toBe("Not in Pohoda");
    expect(pohodaState({ status: "APPROVED", pohodaExportedAt: "2026-11-05T09:00:00.000Z" })).toBe("In Pohoda");
    expect(pohodaState({ status: "NEEDS_APPROVAL", pohodaExportedAt: null })).toBe("");
    const docs = [
      { invoiceNumber: "FV 233", day: "2026-10-28" },
      { invoiceNumber: "FV 240", day: "2026-11-01" },
      { invoiceNumber: "FV 241", day: "2026-11-12" },
    ];
    expect(earlierThan(docs, "2026-11-01").map((d) => d.invoiceNumber)).toEqual(["FV 233"]);
    expect(earlierThan(docs, "2026-10-01")).toEqual([]);
    expect(numbersText(["a", "b", "c"], 2)).toBe("a, b and 1 more");
  });

  it("names the documents a refused export left out, whatever the refusal carries", () => {
    expect(skippedOf({ skipped: [{ invoiceNumber: "FV 120", haulierName: "Bravo", kind: "INVOICE", reason: "Not in the file: its net and VAT do not add up to its total. Enter it in Pohoda by hand" }] })).toEqual([
      { invoiceNumber: "FV 120", haulierName: "Bravo", reason: "Not in the file: its net and VAT do not add up to its total. Enter it in Pohoda by hand" },
    ]);
    expect(skippedOf(undefined)).toEqual([]);
    expect(skippedOf({ skipped: "x" })).toEqual([]);
    expect(skippedOf({ skipped: [null, { invoiceNumber: 1 }] })).toEqual([]);
  });

  it("says what an earlier export left out", () => {
    expect(leftOutText(["FV 131"])).toBe("left out, enter by hand: FV 131");
    expect(leftOutText(["a", "b", "c", "d", "e", "f"])).toBe("left out, enter by hand: a, b, c, d and 2 more");
  });

  it("counts what went in", () => {
    expect(exportCountText({ documents: 12, invoices: 10, creditNotes: 2 })).toBe("12 documents (10 invoices, 2 credit notes)");
    expect(exportCountText({ documents: 1, invoices: 1, creditNotes: 0 })).toBe("1 document");
  });
});
