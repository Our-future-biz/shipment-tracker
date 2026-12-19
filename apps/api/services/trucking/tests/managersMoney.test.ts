import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { HaulierInvoice } from "../interfaces/haulierInvoice.interfaces";
import { exceptionItem, internalMonthItem, invoiceItem, jobInvoices, moneyCards, monthEndFigure, monthEndItem, monthEndOf, pohodaItem, repricedItem, sumsOf, type MoneyItem } from "../lib/managersMoney";
import type { AccrualRow } from "../lib/monthEnd";

// The rules of Trucking → Managers → Money (Council Outlay 16, step 5).

const TODAY = "2026-12-16"; // a Wednesday
const on = (today: string) => ({ today, holidays: [] });
const DAYS = on(TODAY);
const invoice = (over: Partial<HaulierInvoice> = {}): HaulierInvoice =>
  ({
    id: "i1",
    invoiceNumber: "FV1",
    haulierName: "Bravo",
    kind: "INVOICE",
    status: "APPROVED",
    currency: "CZK",
    totalNet: 10_000,
    totalGross: 12_100,
    dueDate: "2027-01-31",
    daysOverdue: 0,
    paymentTracked: true,
    payment: null,
    payReasons: [],
    blockReasons: [],
    holdReasons: [],
    difference: 0,
    creditOwed: [],
    differenceDecision: null,
    approval: { at: "2026-12-15T08:00:00.000Z", byName: "Eva", reason: "" },
    pohodaExportedAt: null,
    createdAt: "2026-12-15T08:00:00.000Z",
    ...over,
  }) as HaulierInvoice;
const tags = (i: MoneyItem) => i.tags.map((t) => [t.kind, t.urgent]);
const owed = [{ amount: 900, currency: "CZK" as const }];

describe("an invoice", () => {
  it("is urgent past its due date, asked about from seven days before it, and not once paid or when payment is not tracked", () => {
    expect(tags(invoiceItem(invoice({ dueDate: "2026-12-10", daysOverdue: 6 }), DAYS))).toEqual([["overdue", true]]);
    expect(tags(invoiceItem(invoice({ dueDate: TODAY }), DAYS))).toEqual([["dueSoon", false]]);
    expect(tags(invoiceItem(invoice({ dueDate: "2026-12-23" }), DAYS))).toEqual([["dueSoon", false]]);
    expect(tags(invoiceItem(invoice({ dueDate: "2026-12-24" }), DAYS))).toEqual([]);
    expect(tags(invoiceItem(invoice({ dueDate: "2026-12-18", payment: {} as never }), DAYS))).toEqual([]);
    expect(tags(invoiceItem(invoice({ dueDate: "2026-12-18", paymentTracked: false }), DAYS))).toEqual([]);
  });

  it("says why it may not be paid only beside its due date", () => {
    expect(invoiceItem(invoice({ dueDate: TODAY, payReasons: ["Unreliable VAT payer"] }), DAYS).row.note).toBe("May not be paid yet: Unreliable VAT payer");
    expect(invoiceItem(invoice({ payReasons: ["Unreliable VAT payer"] }), DAYS).row.note).toBe("");
  });

  it("blocked is urgent at once; one to approve after two working days, urgent when due within three", () => {
    expect(tags(invoiceItem(invoice({ status: "BLOCKED", blockReasons: ["Account not published"] }), DAYS))).toEqual([["blocked", true]]);
    const waiting = (over: Partial<HaulierInvoice>) => tags(invoiceItem(invoice({ status: "NEEDS_APPROVAL", ...over }), DAYS));
    expect(waiting({})).toEqual([]);
    expect(waiting({ createdAt: "2026-12-14T08:00:00.000Z" })).toEqual([["toApprove", false]]);
    expect(waiting({ dueDate: "2026-12-21" })).toEqual([["toApprove", true]]);
    // A credit note is nothing to pay: its due date does not press.
    expect(waiting({ kind: "CREDIT_NOTE", dueDate: "2026-12-17" })).toEqual([]);
  });

  it("a credit owed back is asked about after 14 days, and at once, urgent, when the invoice is paid; its tile counts the credit, not the invoice", () => {
    const since = (at: string, over: Partial<HaulierInvoice> = {}) => invoiceItem(invoice({ creditOwed: [{ ref: "LCZ1", ...owed[0]! }], approval: { at, byName: "", reason: "" }, ...over }), DAYS);
    expect(tags(since("2026-12-02T08:00:00.000Z"))).toEqual([]);
    expect(tags(since("2026-12-01T08:00:00.000Z"))).toEqual([["creditOwed", false]]);
    const paid = since("2026-12-15T08:00:00.000Z", { payment: {} as never });
    expect(tags(paid)).toEqual([["creditOwed", true]]);
    expect(moneyCards([paid], null, new Set()).signals.creditOwed).toEqual({ count: 1, sums: owed });
  });
});

describe("what is not in Pohoda", () => {
  it("is one row for the documents approved two working days ago or more, a credit note taken off", () => {
    const old = { approval: { at: "2026-12-14T08:00:00.000Z", byName: "", reason: "" } };
    const item = pohodaItem([invoice(), invoice(old), invoice({ ...old, kind: "CREDIT_NOTE", totalGross: 100 }), invoice({ ...old, pohodaExportedAt: "2026-12-15" })], DAYS)!;
    expect(item).toMatchObject({ count: 2, row: { href: "/trucking?tab=haulierInvoices&view=notInPohoda" } });
    expect(moneyCards([item], null, new Set()).signals.notInPohoda).toEqual({ count: 2, sums: [{ currency: "CZK", amount: 12_000 }] });
    expect(pohodaItem([invoice()], DAYS)).toBeNull();
  });
});

describe("exceptions and prices", () => {
  it("an exception charged to the customer is asked about a working day after it was decided", () => {
    const item = (day: string, cancelledAt: Date | null = null) => exceptionItem({ id: "e", amount: 500, currency: "CZK", decidedAt: new Date(`${day}T08:00:00Z`), consignmentId: "c" }, { ref: "TCZ1", customerName: "Alfa", cancelledAt }, "Waiting time", DAYS);
    expect(tags(item(TODAY))).toEqual([]);
    expect(item("2026-12-15")).toMatchObject({ row: { ref: "TCZ1", who: "Alfa", href: "/trucking/consignments/c" }, tags: [{ kind: "exceptionCharged", urgent: false }] });
    // A cancelled consignment is never Ready to bill: nothing is held.
    expect(item("2026-12-15", new Date()).tags[0]!.text).toBe("Charged to the customer 15 Dec 2026, not closed, and its consignment is cancelled");
  });

  it("a price changed after the order stays for seven days", () => {
    const change = (day: string) =>
      repricedItem({ eventId: "e", at: new Date(`${day}T08:00:00Z`), byName: "Eva", ref: "T1", haulierName: "Bravo", reason: "Longer route", before: { amount: 1000, currency: "CZK" }, after: { amount: 1200, currency: "CZK" }, href: "/t" }, DAYS);
    expect(change("2026-12-10").tags[0]!.text).toBe("Price changed after the order, 10 Dec 2026: 1,000 CZK → 1,200 CZK");
    expect(tags(change("2026-12-09"))).toEqual([]);
    // Changed twice: two changes, never two prices added up.
    expect(moneyCards([change("2026-12-10"), change("2026-12-11")], null, new Set()).signals.repriced).toEqual({ count: 2, sums: [] });
  });
});

describe("the internal months and the month end", () => {
  it("a month is urgent from the 3rd working day after it, and its charges without a price are said at once", () => {
    const month = (today: string, notPriced = 0, holidays: string[] = []) => tags(internalMonthItem({ month: "2026-11", amount: 100, notPriced }, { today, holidays }));
    expect(month("2026-12-02")).toEqual([]);
    expect(month("2026-12-03")).toEqual([["internalMonth", true]]);
    expect(month("2026-12-03", 0, ["2026-12-01"])).toEqual([]);
    expect(month("2026-11-20", 2)).toEqual([["internalMonth", false]]);
  });

  it("the month end is the last three working days of a month, and the first three of the next for the month before", () => {
    expect(monthEndOf(on("2026-12-03"))).toEqual({ month: "2026-11", closing: true, closesOn: "2026-12-03" });
    expect(monthEndOf(on("2026-12-04"))).toEqual({ month: "2026-12", closing: false, closesOn: null });
    expect(monthEndOf(on("2026-12-28"))).toEqual({ month: "2026-12", closing: false, closesOn: null });
    expect(monthEndOf(on("2026-12-29"))).toEqual({ month: "2026-12", closing: true, closesOn: null });
    expect(monthEndOf(on("2027-01-01"))).toEqual({ month: "2026-12", closing: true, closesOn: "2027-01-06" });
  });

  it("the costs to accrue are a row only while the month is being closed, each currency apart", () => {
    const row = (amount: number, currency: "CZK" | "EUR", state: string | null) => ({ amount, currency, invoice: state && { state } }) as AccrualRow;
    const rows = [row(100, "CZK", null), row(50, "EUR", "WAITING"), row(20, "CZK", "APPROVED")];
    const about = { month: "2026-12", closing: true, closesOn: null };
    const closing = monthEndFigure({ rows, unpriced: 0, closed: false }, about);
    expect(closing).toMatchObject({ noInvoice: { count: 1 }, waiting: { sums: [{ currency: "EUR", amount: 50 }] }, approved: { count: 1 } });
    expect(monthEndItem(closing)).toMatchObject({ count: 3, amounts: { monthEnd: [{ currency: "CZK", amount: 120 }, { currency: "EUR", amount: 50 }] } });
    expect(monthEndItem({ ...closing, closing: false })).toBeNull();
    expect(monthEndItem({ ...closing, closed: true })).toBeNull();
    const empty = { rows: [], unpriced: 0, closed: false };
    expect(monthEndItem(monthEndFigure(empty, about))).toBeNull();
    // Nothing to accrue, yet something was done without a price: still a row, with the day the app closes the month.
    const row2 = monthEndItem(monthEndFigure({ ...empty, unpriced: 2 }, { ...about, closesOn: "2027-01-05" }))!;
    expect(row2.row.note).toBe("2 done without a price, not accrued · the app closes the month on 5 Jan 2027 if nobody does");
  });
});

describe("the cards and the tiles", () => {
  const overdue = invoiceItem(invoice({ id: "a", dueDate: "2026-12-10", daysOverdue: 6 }), DAYS);
  const soonEur = invoiceItem(invoice({ id: "b", dueDate: "2026-12-18", currency: "EUR", totalGross: 100 }), DAYS);
  const soon = invoiceItem(invoice({ id: "c", dueDate: "2026-12-17" }), DAYS);

  it("add no currency to another, keep the soonest due first, and leave out what asks nothing", () => {
    const a = moneyCards([soonEur, soon, overdue, invoiceItem(invoice(), DAYS)], null, new Set());
    expect(a.signals.dueSoon).toEqual({ count: 2, sums: [{ currency: "CZK", amount: 12_100 }, { currency: "EUR", amount: 100 }] });
    expect([a.urgent.rows.map((r) => r.id), a.attention.rows.map((r) => r.id)]).toEqual([["invoice:a"], ["invoice:c", "invoice:b"]]);
    expect(sumsOf([{ amount: 0.1, currency: "CZK" }, { amount: 0.2, currency: "CZK" }])).toEqual([{ currency: "CZK", amount: 0.3 }]);
  });

  it("narrow the cards and never the tiles; what was not read is null", () => {
    const a = moneyCards([soon, overdue], "dueSoon", new Set(["repriced"]));
    expect([a.urgent.total, a.attention.total, a.signals.overdue!.count, a.signals.repriced]).toEqual([0, 1, 1, null]);
  });
});

describe("a job's haulier invoices, for Shipments → Managers → Money", () => {
  it("count what the same rules find; a job with nothing is left out", () => {
    expect(jobInvoices("s", [invoice()], DAYS)).toBeNull();
    expect(
      jobInvoices("s", [invoice({ daysOverdue: 2 }), invoice({ status: "BLOCKED" }), invoice({ status: "NEEDS_APPROVAL" }), invoice({ status: "NEEDS_APPROVAL", dueDate: TODAY })], DAYS),
    ).toEqual({ shipmentId: "s", overdue: 1, blocked: 1, toApprove: 1, toApproveUrgent: 1 });
  });
});
