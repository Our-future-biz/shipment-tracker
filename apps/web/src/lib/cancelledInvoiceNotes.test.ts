import { describe, expect, it } from "vitest";
import { cancelledInvoiceNotes, paidText } from "./cancelledInvoiceNotes";

describe("what cancelling an invoice leaves to do", () => {
  it("is nothing for an invoice neither paid nor exported", () => {
    expect(cancelledInvoiceNotes({ paid: "0.00", exportedToPohoda: null }, "INV1", "EUR")).toEqual([]);
    expect(paidText({ paid: "0.00" }, "EUR")).toBe("");
  });

  it("names the amount paid and the Pohoda file", () => {
    const notes = cancelledInvoiceNotes({ paid: "1363.00", exportedToPohoda: { fileName: "pohoda.xml", at: "2026-12-23T09:00:00Z" } }, "INV1", "EUR");
    expect(notes[0]).toContain("already paid 1,363.00 EUR on INV1");
    expect(notes[0]).toContain("To refund");
    expect(notes[1]).toBe("Exported to Pohoda on 23.12.2026 (pohoda.xml): once cancelled, remove INV1 in Pohoda, and export the corrected invoice");
  });
});
