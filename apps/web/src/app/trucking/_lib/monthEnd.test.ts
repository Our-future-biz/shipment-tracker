import { describe, expect, it } from "vitest";
import { accrualCarriedText, accrualInvoiceText, accrualNowText, accrualScopeText, closedText, monthOptions, percentText, stateTotals, weekLabel } from "./monthEnd";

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

// Test Council system-26: the accrual rows include LTL runs, each with the bookings and jobs it carried.
describe("the month-end accrual rows", () => {
  it("names what it counts, LTL runs included", () => {
    expect(accrualScopeText("30.11.2026")).toBe(
      "Haulier costs done by 30.11.2026: full trucks delivered or cancelled with a charge; LTL delivery runs with every delivery made, pick-up runs with all their cargo in at our gate, line hauls arrived; partner deliveries delivered",
    );
  });

  it("shows one booking and its job, or a run's several, and no dangling dot without a job", () => {
    expect(accrualCarriedText({ consignmentRef: "TCZ2026000001", jobNumber: "EXP-123" })).toBe("TCZ2026000001 · EXP-123");
    expect(accrualCarriedText({ consignmentRef: "TCZ1 + 4 more", jobNumber: "EXP-1, EXP-2, EXP-3 + 1 more" })).toBe("TCZ1 + 4 more · EXP-1, EXP-2, EXP-3 + 1 more");
    expect(accrualCarriedText({ consignmentRef: "TCZ1 + 1 more", jobNumber: "" })).toBe("TCZ1 + 1 more");
  });
});

// Owl Council 4, F8.
describe("a closed month", () => {
  it("says who closed it and when, and where a cost stands now", () => {
    expect(closedText({ at: "2027-01-04T09:12:00Z", by: "Eva", byApp: false })).toBe("Closed 04.01.2027 10:12 by Eva. The list and the sums are as stored then");
    expect(closedText({ at: "2027-01-06T19:00:00Z", by: "the app", byApp: true })).toContain("by the app, on the 3rd working day.");
    expect([accrualNowText("SETTLED"), accrualNowText("NONE"), accrualNowText(undefined)]).toEqual(["Settled", "No invoice in", "—"]);
  });
});
