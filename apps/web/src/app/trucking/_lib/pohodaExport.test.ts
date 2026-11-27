import { describe, expect, it } from "vitest";
import { exportCountText, lastMonth } from "./pohodaExport";

// Exporting haulier invoices to Pohoda (Owl Council 3, D13).
describe("the export to Pohoda", () => {
  it("starts with last month, across a year end", () => {
    expect(lastMonth("2026-11-27")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(lastMonth("2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(lastMonth("2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("counts what went in", () => {
    expect(exportCountText({ documents: 12, invoices: 10, creditNotes: 2 })).toBe("12 documents (10 invoices, 2 credit notes)");
    expect(exportCountText({ documents: 1, invoices: 1, creditNotes: 0 })).toBe("1 document");
  });
});
