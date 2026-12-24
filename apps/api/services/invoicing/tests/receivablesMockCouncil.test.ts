import { describe, expect, it } from "vitest";
import { entryAllocationState, matchEntry, payableFromOf, waitingPaymentsOf, type OpenInvoice } from "../lib/bankMatch";
import { asAtOf, confirmBlocked, countsAt, NOTE_REPEAT_MS, noteProblem, paymentProblem, receivableStateOf, repeatedNote, releaseCheckOf, settledDisputeReason, switchOnDayOnSave, takeBackProblem } from "../lib/receivables";
import { bankStatementsStale, switchOnDayToSet } from "../lib/reminderRules";

// The mock test council's Accounts Receivable fixes (19 Nov 2026), the pure rules: an early payment on prepayment or
// on an invoice issued again (Y2), the switch-on day (P3), a take-back by mistake or reversed (P8), recent bank
// statements before the reminders (P11), the dispute's own close (n5), the stop before any invoice in the public check
// (n6).

const invoice = (over: Partial<OpenInvoice> = {}): OpenInvoice => ({
  invoiceId: "i-1",
  number: "INV2026CZ00000031-001",
  customer: "Gama Elektro a.s.",
  jobNumber: "CZ00000031",
  leftToPay: 1210,
  currency: "CZK",
  dueDate: "2026-11-20",
  version: 1,
  ...over,
});
const credit = { credit: true, amount: 1210, currency: "CZK", variableSymbol: "31", endToEndId: "", message: "" };

describe("an early payment (Y2)", () => {
  it("may be booked from the issue day; any day on prepayment; from the replaced invoice's day when issued again", () => {
    expect(payableFromOf({ issueDate: "2026-11-12" })).toBe("2026-11-12");
    expect(payableFromOf({ issueDate: "2026-11-12", prepayment: true })).toBeNull();
    expect(payableFromOf({ issueDate: "2026-11-12", issuedAgainFrom: "2026-11-03" })).toBe("2026-11-03");
    // A "replaced" day after its own issue day says nothing.
    expect(payableFromOf({ issueDate: "2026-11-12", issuedAgainFrom: "2026-11-15" })).toBe("2026-11-12");
    expect(payableFromOf({ issueDate: null })).toBeNull();
  });

  it("is not proposed for an invoice its booking day is too early for; an entry of no known day is", () => {
    expect(matchEntry({ ...credit, day: "2026-11-05" }, [invoice({ payableFrom: "2026-11-12" })]).status).toBe("no_match");
    expect(matchEntry({ ...credit, day: "2026-11-12" }, [invoice({ payableFrom: "2026-11-12" })]).status).toBe("proposed");
    expect(matchEntry({ ...credit, day: "2026-11-05" }, [invoice({ payableFrom: null })]).status).toBe("proposed");
    expect(matchEntry({ ...credit, day: null }, [invoice({ payableFrom: "2026-11-12" })]).status).toBe("proposed");
  });

  it("holds a prepayment invoice issued after the entry was booked, and one issued again after a credit note", () => {
    const entry = { ...credit, statementId: "st-1", fileName: "vypis.xml", bookingDate: "2026-11-05" };
    const later = { ...invoice(), issueDate: "2026-11-12" };
    expect(waitingPaymentsOf([entry], [later], "2026-11-19").size).toBe(0);
    expect([...waitingPaymentsOf([entry], [{ ...later, prepayment: true }], "2026-11-19").keys()]).toEqual(["i-1"]);
    expect([...waitingPaymentsOf([entry], [{ ...later, issuedAgainFrom: "2026-11-01" }], "2026-11-19").keys()]).toEqual(["i-1"]);
    expect(waitingPaymentsOf([{ ...entry, bookingDate: "2026-10-30" }], [{ ...later, issuedAgainFrom: "2026-11-01" }], "2026-11-19").size).toBe(0);
  });

  it("is noted on an invoice issued again from the replaced invoice's issue day, not before", () => {
    const base = { invoiceStatus: "issued", amount: 100, leftToPay: 1210, currency: "CZK", issueDate: "2026-11-12", today: "2026-11-19" };
    expect(paymentProblem({ ...base, paidOn: "2026-11-05" })).toBe("The day it was paid cannot be before the invoice was issued (12.11.2026)");
    expect(paymentProblem({ ...base, paidOn: "2026-11-05", issuedAgainFrom: "2026-11-03" })).toBeNull();
    expect(paymentProblem({ ...base, paidOn: "2026-11-02", issuedAgainFrom: "2026-11-03" })).toBe("The day it was paid cannot be before the invoice this one replaces was issued (03.11.2026)");
    expect(paymentProblem({ ...base, paidOn: "2026-10-01", prepayment: true })).toBeNull();
  });
});

describe("the day automatic reminders start (P3)", () => {
  const before = { autoReminders: false, autoRemindersSince: null };
  it("is never stored by a save while e-mail from the app is off", () => {
    expect(switchOnDayOnSave({ autoReminders: true, emailOn: false, before }, "2026-11-19")).toBeNull();
    expect(switchOnDayOnSave({ autoReminders: true, emailOn: false, before: { autoReminders: true, autoRemindersSince: "2026-11-02" } }, "2026-11-19")).toBeNull();
    expect(switchOnDayOnSave({ autoReminders: false, emailOn: true, before }, "2026-11-19")).toBeNull();
  });

  it("is today when switched on with e-mail on, and stays while they stay on", () => {
    expect(switchOnDayOnSave({ autoReminders: true, emailOn: true, before }, "2026-11-19")).toBe("2026-11-19");
    expect(switchOnDayOnSave({ autoReminders: true, emailOn: true, before: { autoReminders: true, autoRemindersSince: "2026-11-02" } }, "2026-11-19")).toBe("2026-11-02");
  });

  it("is set by the first run that finds them on, e-mail on and no day", () => {
    expect(switchOnDayToSet({ autoReminders: true, emailOn: true, autoRemindersSince: null }, "2026-11-19")).toBe("2026-11-19");
    expect(switchOnDayToSet({ autoReminders: true, emailOn: true, autoRemindersSince: "2026-11-02" }, "2026-11-19")).toBeNull();
    expect(switchOnDayToSet({ autoReminders: true, emailOn: false, autoRemindersSince: null }, "2026-11-19")).toBeNull();
    expect(switchOnDayToSet({ autoReminders: false, emailOn: true, autoRemindersSince: null }, "2026-11-19")).toBeNull();
  });
});

describe("recent bank statements before the reminders (P11)", () => {
  it("are read since the previous working day; never read at all, the run goes as before", () => {
    // Monday 23 Nov: the previous working day is Friday the 20th.
    expect(bankStatementsStale("2026-11-20", "2026-11-23")).toBe(false);
    expect(bankStatementsStale("2026-11-23", "2026-11-23")).toBe(false);
    expect(bankStatementsStale("2026-11-19", "2026-11-23")).toBe(true);
    // Wednesday 18 Nov: the 17th is a holiday, so Monday the 16th will do.
    expect(bankStatementsStale("2026-11-16", "2026-11-18")).toBe(false);
    // A company's own holiday counts too.
    expect(bankStatementsStale("2026-11-19", "2026-11-23", ["2026-11-20"])).toBe(false);
    expect(bankStatementsStale(null, "2026-11-23")).toBe(false);
  });
});

describe("a take-back: noted by mistake, or reversed on a day (P8)", () => {
  const base = { reason: "bank return", takenBackAt: null, kind: "payment", paidOn: "2026-11-10", today: "2026-11-19" };
  it("asks a day for a reversal: not before it was paid, not after today; a mistake has none", () => {
    expect(takeBackProblem({ ...base })).toBeNull();
    expect(takeBackProblem({ ...base, takeBackKind: "mistake" })).toBeNull();
    expect(takeBackProblem({ ...base, takeBackKind: "mistake", reversedOn: "2026-11-12" })).toBe("A payment noted by mistake has no day it went back");
    expect(takeBackProblem({ ...base, takeBackKind: "reversed", reversedOn: "2026-11-12" })).toBeNull();
    expect(takeBackProblem({ ...base, takeBackKind: "reversed" })).toBe("Give the day the payment went back (the bank return or the refund)");
    expect(takeBackProblem({ ...base, takeBackKind: "reversed", reversedOn: "12.11.2026" })).toBe("The day it went back must be a date (yyyy-mm-dd)");
    expect(takeBackProblem({ ...base, takeBackKind: "reversed", reversedOn: "2026-11-20" })).toBe("The day it went back cannot be after today");
    expect(takeBackProblem({ ...base, takeBackKind: "reversed", reversedOn: "2026-11-09" })).toBe("The day it went back cannot be before it was paid (10.11.2026)");
    expect(takeBackProblem({ ...base, takeBackKind: "lost" })).toBe("A take-back is noted by mistake or reversed on a day");
  });

  it("never reverses a write-off or a bank charge: no money moved", () => {
    expect(takeBackProblem({ ...base, kind: "write_off", takeBackKind: "reversed", reversedOn: "2026-11-12" })).toBe("Only a payment is reversed: a write-off taken back is a mistake");
    expect(takeBackProblem({ ...base, kind: "write_off" })).toBeNull();
  });

  it("counts a reversed payment at month-end from its day up to the day before it went back; a mistake never", () => {
    const line = { kind: "payment", amount: "1210.00", paidOn: "2026-10-20", confirmedAt: new Date("2026-10-20T10:00:00Z"), takenBackAt: new Date("2026-11-05T10:00:00Z") };
    const reversed = { ...line, takenBackKind: "reversed", reversedOn: "2026-11-03" };
    expect(countsAt(reversed, "2026-10-19")).toBe(false);
    expect(countsAt(reversed, "2026-10-31")).toBe(true);
    expect(countsAt(reversed, "2026-11-02")).toBe(true);
    expect(countsAt(reversed, "2026-11-03")).toBe(false);
    expect(countsAt({ ...line, takenBackKind: "mistake" }, "2026-10-31")).toBe(false);
    // Taken back before migration 0039 (no kind): a mistake.
    expect(countsAt(line, "2026-10-31")).toBe(false);
    const asAt = (lines: (typeof line)[]) =>
      asAtOf({ invoiceStatus: "issued", issueDate: "2026-10-15", dueDate: "2026-10-29", gross: 1210, fxRate: 1, creditNotes: [], lines }, "2026-10-31");
    expect(asAt([reversed])).toMatchObject({ paid: 1210, leftToPay: 0, listed: false });
    expect(asAt([{ ...line, takenBackKind: "mistake" } as typeof line])).toMatchObject({ paid: 0, leftToPay: 1210, listed: true });
  });

  it("frees a bank entry's amount only when a payment was noted by mistake - a reversed one went back to the customer", () => {
    const entry = { status: "confirmed" as const, amount: 2000, allocations: [{ invoiceId: "i-1", number: "INV-1", amount: 1210, paymentId: "p-1" }] };
    expect(entryAllocationState(entry, new Set(["p-1"]))).toMatchObject({ free: 2000, reopened: true });
    expect(entryAllocationState(entry, new Set(["p-1"]), new Set(["p-1"]))).toMatchObject({ free: 790, reopened: false });
  });
});

describe("a dispute closed by itself, worded from what settled it (n5)", () => {
  it("says paid only when money alone settled it, else names each part with its amount", () => {
    expect(settledDisputeReason({ invoiceStatus: "issued", status: "paid", paid: 1000, currency: "EUR" })).toBe("Closed by itself: the invoice is paid");
    expect(settledDisputeReason({ invoiceStatus: "issued", status: "paid", paid: 700, credited: 300, currency: "EUR" })).toBe(
      "Closed by itself: nothing is left to pay (paid 700.00, credited 300.00 EUR)",
    );
    expect(settledDisputeReason({ invoiceStatus: "issued", status: "paid", paid: 990, writtenOff: 5, bankCharges: 5, currency: "CZK" })).toBe(
      "Closed by itself: nothing is left to pay (paid 990.00, written off 5.00, bank charges 5.00 CZK)",
    );
    expect(settledDisputeReason({ invoiceStatus: "issued", status: "written_off", writtenOff: 1000 })).toBe("Closed by itself: what was left is written off");
    expect(settledDisputeReason({ invoiceStatus: "credited", status: "credited", paid: 100, credited: 1000 })).toBe("Closed by itself: the invoice was credited in full");
    expect(settledDisputeReason({ invoiceStatus: "issued", status: "paid" })).toBe("Closed by itself: the invoice is paid");
  });
});

describe("the public release check and the stop before any invoice (n6)", () => {
  const warning = { warn: false, customer: "", prepayment: false, customerOverdueCount: 0, unpaid: [] };
  it("turns the warning on, as prepayment, with what is not invoiced", () => {
    expect(releaseCheckOf(warning, [{ currency: "EUR", amount: 825 }])).toEqual({ ...warning, warn: true, prepayment: true, prepaymentUninvoiced: [{ currency: "EUR", amount: 825 }] });
    expect(releaseCheckOf(warning, [{ currency: "EUR", amount: 0 }])).toEqual({ ...warning, prepaymentUninvoiced: [] });
    expect(releaseCheckOf({ ...warning, warn: true, customerOverdueCount: 2 }, [])).toEqual({ ...warning, warn: true, customerOverdueCount: 2, prepaymentUninvoiced: [] });
  });
});

describe("the system-30 finance check (Dec 2026)", () => {
  const state = (over: Record<string, unknown> = {}) =>
    receivableStateOf({ invoiceStatus: "issued", gross: 1000, credited: 0, paid: 0, dueDate: "2026-11-30", paymentTerms: "", promisedOn: null, disputed: false, reminderLevel: 0, customerListFailed: false, ...over }, "2026-11-18");

  it("marks what was written off in part, and a reminder that failed", () => {
    expect(state({ writtenOff: 200 })).toMatchObject({ status: "unpaid", leftToPay: 800, marks: ["part_written_off"] });
    expect(state({ writtenOff: 1000 })).toMatchObject({ status: "written_off", marks: [] });
    expect(state({ reminderFailed: true }).marks).toContain("reminder_not_sent");
  });

  it("reverses a part of a payment: above 0, not more than it paid, never a part of a mistake or of what was carried over", () => {
    const base = { reason: "refund", takenBackAt: null, kind: "payment", takeBackKind: "reversed", reversedOn: "2026-11-16", paidOn: "2026-11-10", today: "2026-11-18", paymentAmount: 1000, currency: "CZK" };
    expect(takeBackProblem({ ...base, amount: 250 })).toBeNull();
    expect(takeBackProblem({ ...base, amount: 1000 })).toBeNull();
    expect(takeBackProblem({ ...base, amount: 1000.01 })).toBe("More than the payment (1,000.00 CZK)");
    expect(takeBackProblem({ ...base, amount: 0 })).not.toBeNull();
    expect(takeBackProblem({ ...base, takeBackKind: "mistake", reversedOn: null, amount: 250 })).toBe("A payment noted by mistake is taken back whole");
    expect(takeBackProblem({ ...base, kind: "carried_over", paidOn: null, amount: 250 })).not.toBeNull();
  });

  it("says why nobody can confirm a waiting line any more", () => {
    const line = { kind: "write_off", amount: "10.00", invoiceStatus: "issued", leftToPay: 10, currency: "CZK" };
    expect(confirmBlocked(line)).toBeNull();
    expect(confirmBlocked({ ...line, leftToPay: 0 })).toMatch(/Nothing is left to pay/);
    expect(confirmBlocked({ ...line, invoiceStatus: "cancelled" })).toBe("This invoice is cancelled: take the write-off back");
  });

  it("writes a repeated note once, and refuses the same reminder to the same address on one day", () => {
    const now = new Date("2026-11-18T10:00:00Z");
    const note = { kind: "note", text: "Called", promisedOn: null, reminderLevel: null, recipient: "", byUserId: "u-1" };
    const earlier = { ...note, by: "eva@test.cz", createdAt: new Date(now.getTime() - 60_000) };
    expect(repeatedNote(note, [earlier], now)).toBe("same");
    expect(repeatedNote(note, [{ ...earlier, createdAt: new Date(now.getTime() - NOTE_REPEAT_MS) }], now)).toBeNull();
    expect(repeatedNote(note, [{ ...earlier, byUserId: "u-2" }], now)).toBeNull();
    const reminder = { ...note, kind: "reminder", text: "", reminderLevel: 1, recipient: "ucto@gama.cz" };
    const sent = { ...reminder, recipient: "Ucto@gama.cz", by: "eva@test.cz", byUserId: "u-2", createdAt: new Date("2026-11-18T07:00:00Z") };
    expect(repeatedNote(reminder, [sent], now)).toEqual({ refused: "Reminder 1 to ucto@gama.cz was recorded today already (eva@test.cz)" });
    expect(repeatedNote({ ...reminder, reminderLevel: 2 }, [sent], now)).toBeNull();
    expect(repeatedNote({ ...reminder, recipient: "jiny@gama.cz" }, [sent], now)).toBeNull();
  });

  it("withdraws a promise only when one is noted, with a reason; takes one clean address for a reminder", () => {
    const base = { kind: "promise_withdrawn", text: "wrong customer", today: "2026-11-18", manager: false, status: "unpaid" as const, leftToPay: 100, disputed: false };
    expect(noteProblem({ ...base, promisedNow: "2026-11-25" })).toBeNull();
    expect(noteProblem({ ...base, promisedNow: null })).toMatchObject({ kind: "state" });
    expect(noteProblem({ ...base, promisedNow: "2026-11-25", text: "" })).toMatchObject({ kind: "invalid" });
    const reminder = { ...base, kind: "reminder", text: "", reminderLevel: 1 };
    expect(noteProblem({ ...reminder, recipient: "účto@háčky.cz" })).toBeNull();
    for (const bad of ["ucto@gama.cz,", "ucto@gama.cz;", "ucto@gama", "ucto @gama.cz", "a@gama.cz b@gama.cz"]) expect(noteProblem({ ...reminder, recipient: bad })).toMatchObject({ kind: "invalid" });
  });

  it("month-end: the CZK of the invoice itself, and money to refund apart from what is owed", () => {
    const paid = (amount: string) => ({ kind: "payment", amount, paidOn: "2026-10-20", confirmedAt: null, takenBackAt: null, takenBackKind: null, reversedOn: null, createdAt: new Date("2026-10-20T09:00:00Z") });
    const base = { invoiceStatus: "issued", issueDate: "2026-10-15", dueDate: "2026-10-29", gross: 100.1, grossCzk: 2517.53, fxRate: 25.15, creditNotes: [], lines: [] as ReturnType<typeof paid>[] };
    expect(asAtOf(base, "2026-10-31")).toMatchObject({ listed: true, leftToPayCzk: 2517.53, toRefund: 0 });
    expect(asAtOf({ ...base, lines: [paid("150.10")] }, "2026-10-31")).toMatchObject({ listed: false, toRefund: 50, toRefundCzk: 1257.51 });
    expect(asAtOf({ ...base, invoiceStatus: "cancelled", lines: [paid("100.10")] }, "2026-10-31")).toMatchObject({ listed: false, toRefund: 100.1, toRefundCzk: 2517.53 });
    expect(asAtOf({ ...base, lines: [paid("150.10")] }, "2026-10-14").toRefund).toBe(0);
  });

  it("the release check names the job's customer, and stops a prepayment job with nothing priced", () => {
    const warning = { warn: false, customer: "", prepayment: false, customerOverdueCount: 0, unpaid: [] };
    expect(releaseCheckOf(warning, [{ currency: "EUR", amount: 825 }], { customer: "Gama" })).toMatchObject({ warn: true, customer: "Gama" });
    expect(releaseCheckOf(warning, [], { customer: "Gama", nothingPriced: true })).toMatchObject({ warn: true, prepayment: true, prepaymentNothingPriced: true, customer: "Gama" });
    expect(releaseCheckOf(warning, [], { customer: "Gama" })).toEqual({ ...warning, prepaymentUninvoiced: [] });
  });
});
