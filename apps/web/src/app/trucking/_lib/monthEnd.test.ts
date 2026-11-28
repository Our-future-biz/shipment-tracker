import { describe, expect, it } from "vitest";
import { accrualInvoiceText, monthOptions, percentText, stateTotals, weekLabel } from "./monthEnd";

// Trucking's month-end on screen (Owl Council 3, F1 · M6).
describe("month-end", () => {
  it("offers the last twelve months, newest first, across a year end", () => {
    const months = monthOptions("2026-02-10");
    expect(months).toHaveLength(12);
    expect(months.slice(0, 3)).toEqual([
      { value: "2026-02", label: "February 2026" },
      { value: "2026-01", label: "January 2026" },
      { value: "2025-12", label: "December 2025" },
    ]);
  });

  // Test Council S11-03.
  it("says where the haulier invoice of a cost still to accrue stands", () => {
    expect(accrualInvoiceText(null)).toBe("Not in");
    expect(accrualInvoiceText({ number: "FV 77", state: "WAITING" })).toBe("FV 77 · waits for approval");
    expect(accrualInvoiceText({ number: "FV 78", state: "APPROVED" })).toBe("FV 78 · approved, not in Pohoda yet");
  });

  // Review 3 R3A-3.
  it("splits the total by where the haulier invoice stands, the states with rows only", () => {
    expect(
      stateTotals([
        { state: "NONE", rows: 2, czk: 18_000 },
        { state: "WAITING", rows: 0, czk: 0 },
        { state: "APPROVED", rows: 1, czk: 10_000 },
      ]),
    ).toEqual([
      { state: "NONE", label: "no haulier invoice in", rows: 2, czk: 18_000 },
      { state: "APPROVED", label: "approved, not in Pohoda yet", rows: 1, czk: 10_000 },
    ]);
  });

  it("words the weeks and percentages", () => {
    expect(weekLabel("2026-11-23")).toBe("23.11.");
    expect(percentText(12.5)).toBe("12.5 %");
    expect(percentText(null)).toBe("—");
  });
});
