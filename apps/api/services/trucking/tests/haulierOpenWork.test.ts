import { describe, expect, it } from "vitest";
import { countsAsUnpaid, type OpenWorkInvoice } from "../lib/haulierOpenWork";

// The Customer Database's delete waits for a haulier's unpaid invoices (mock test TRC-1496); a settled one does not hold it.
const since = new Date("2026-11-01T00:00:00Z");
const inv = (over: Partial<OpenWorkInvoice> = {}): OpenWorkInvoice => ({ kind: "INVOICE", status: "APPROVED", paidOn: null, approvedAt: new Date("2026-11-20T10:00:00Z"), ...over });

describe("a haulier's invoice or credit note counted as unpaid", () => {
  it("counts one approved and not paid, and one still open (entered, waiting for approval, blocked)", () => {
    expect(countsAsUnpaid(inv(), since)).toBe(true);
    for (const status of ["DRAFT", "MATCHED", "NEEDS_APPROVAL", "BLOCKED"] as const) expect(countsAsUnpaid(inv({ status, approvedAt: null }), since)).toBe(true);
  });

  it("does not count one paid, a credit note settled (paid back or taken off a payment), or one rejected", () => {
    expect(countsAsUnpaid(inv({ paidOn: "2026-12-01" }), since)).toBe(false);
    expect(countsAsUnpaid(inv({ kind: "CREDIT_NOTE", paidOn: "2026-12-01" }), since)).toBe(false);
    expect(countsAsUnpaid(inv({ status: "REJECTED", approvedAt: null }), since)).toBe(false);
  });

  it("counts a credit note not settled yet: what it gives back is still owed", () => {
    expect(countsAsUnpaid(inv({ kind: "CREDIT_NOTE" }), since)).toBe(true);
  });

  it("does not count one approved before payments were noted here (K2): it may have been paid or settled already", () => {
    expect(countsAsUnpaid(inv({ approvedAt: new Date("2026-10-15T10:00:00Z") }), since)).toBe(false);
    expect(countsAsUnpaid(inv({ kind: "CREDIT_NOTE", approvedAt: new Date("2026-10-15T10:00:00Z") }), since)).toBe(false);
    // Payments noted from the start: every approved one not paid counts.
    expect(countsAsUnpaid(inv({ approvedAt: new Date("2026-10-15T10:00:00Z") }), null)).toBe(true);
  });
});
