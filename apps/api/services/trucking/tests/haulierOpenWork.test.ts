import { describe, expect, it } from "vitest";
import { countsAsUnpaid, orderRunning, type OpenWorkInvoice } from "../lib/haulierOpenWork";
import { keepingConfirmation } from "../lib/orderCopies";
import type { StoredOrderCopy } from "../schemas/truckingConsignment.schema";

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

// Council Outlay 16, D25 (c): a block lets running work go on and stops new work.
describe("an order that runs for a blocked haulier", () => {
  const SENT = new Date("2026-12-10T08:00:00Z");
  const CONFIRMED = new Date("2026-12-10T09:00:00Z");
  const copy = (over: Partial<StoredOrderCopy> = {}): StoredOrderCopy => ({ id: "c1", at: SENT.toISOString(), by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1, ...over });
  const trip = (over: Partial<Parameters<typeof orderRunning>[0]> = {}) => ({ orderSentAt: SENT, confirmedAt: null, rejectedAt: null, departedAt: null, orderCopies: [copy()], ...over });

  it("is one it confirmed, or whose goods it took; not one only sent, or rejected", () => {
    expect(orderRunning(trip({ confirmedAt: CONFIRMED }), false)).toBe(true);
    expect(orderRunning(trip(), true)).toBe(true);
    expect(orderRunning(trip({ departedAt: SENT }), false)).toBe(true);
    expect(orderRunning(trip(), false)).toBe(false);
    expect(orderRunning(trip({ rejectedAt: SENT }), true)).toBe(false);
    expect(orderRunning(trip({ orderSentAt: null, confirmedAt: CONFIRMED }), false)).toBe(false);
  });

  it("is one it confirmed whose confirmation our own change before the pick-up cleared: it stays on the order's copy", () => {
    // The desk changed a detail of the confirmed order (consignment.service update): confirmedAt is cleared, the copy keeps it.
    const changed = trip({ ...keepingConfirmation({ orderCopies: [copy()], confirmedAt: CONFIRMED }), confirmedAt: null });
    expect(changed.orderCopies).toEqual([expect.objectContaining({ confirmedAt: CONFIRMED.toISOString() })]);
    expect(orderRunning(changed, false)).toBe(true);
    // Sent again since: the new copy has no answer yet, the confirmation of the one before still stands.
    expect(orderRunning(trip({ orderCopies: [copy({ confirmedAt: CONFIRMED.toISOString() }), copy({ id: "c2" })] }), false)).toBe(true);
  });

  it("is not one whose changed order the haulier then said no to: its last answer counts", () => {
    const confirmedFirst = copy({ confirmedAt: CONFIRMED.toISOString() });
    // Rejected the order sent again, not yet sent once more.
    expect(orderRunning(trip({ orderCopies: [confirmedFirst, copy({ id: "c2" })], rejectedAt: SENT }), false)).toBe(false);
    // Sent once more after the rejection, which stays on its copy (transportOrder.service copiesWithAnswer).
    expect(orderRunning(trip({ orderCopies: [confirmedFirst, copy({ id: "c2", rejectedAt: SENT.toISOString() }), copy({ id: "c3" })] }), false)).toBe(false);
  });
});
