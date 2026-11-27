import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  approvalPapersRefusal,
  APPROVE_NEEDS_PAPERS,
  cleanInvoiceInput,
  COPY_NEEDED,
  czechVatPayer,
  dueDateNote,
  DUZP_NEEDED,
  invoiceBlockReasons,
  isCzechAccount,
  ourDueDate,
  paperHolds,
  paymentReasons,
  vatCheckRefusal,
  vatRegimeHolds,
  type VatProfile,
} from "../lib/haulierInvoiceRules";

// Owl Council 3, step 3 part 2 (D16, F7, D12): the invoice's own papers and our due date. Pure rules.

const CZ = { dic: "CZ12345678", country: "CZ" };

describe("the papers an invoice's payment waits for", () => {
  it("holds an invoice without its copy, a VAT payer's without its DUZP, and one above 50,000 CZK", () => {
    expect(paperHolds({ hasCopy: true, duzp: "2026-10-09", vatPayer: true, grossCzk: 50_000 })).toEqual([]);
    expect(paperHolds({ hasCopy: false, duzp: null, vatPayer: true, grossCzk: 50_000.01 })).toEqual([COPY_NEEDED, DUZP_NEEDED, "Above 50,000 CZK: a second person must approve the payment"]);
    expect(paperHolds({ hasCopy: true, duzp: null, vatPayer: false, grossCzk: 900 })).toEqual([]);
    expect(paperHolds({ hasCopy: true, duzp: "2026-10-09", vatPayer: true, grossCzk: null })).toEqual(["The ČNB rate of the invoice's day could not be read: a second person must approve the payment"]);
  });

  it("lets no manager approve without the copy, nor a VAT payer's invoice without its DUZP", () => {
    expect(approvalPapersRefusal({ hasCopy: false, duzp: "2026-10-09", vatPayer: true })).toBe(APPROVE_NEEDS_PAPERS);
    expect(approvalPapersRefusal({ hasCopy: true, duzp: null, vatPayer: true })).toBe(APPROVE_NEEDS_PAPERS);
    expect(approvalPapersRefusal({ hasCopy: true, duzp: null, vatPayer: false })).toBeNull();
  });

  it("checks a Czech VAT payer's VAT at 21 % of the net, within 1 CZK (5 euro cents)", () => {
    expect(vatRegimeHolds(CZ, 2100.99, 10000)).toEqual([]);
    expect(vatRegimeHolds(CZ, 2101.01, 10000)).toEqual(["The VAT 2101.01 is not 21 % of the net (2100.00): a manager must check the VAT before the payment"]);
    expect(vatRegimeHolds(CZ, 210.05, 1000, "EUR")).toEqual([]);
    expect(vatRegimeHolds(CZ, 210.06, 1000, "EUR")).toHaveLength(1);
    // Without the net, as before.
    expect(vatRegimeHolds(CZ, 5)).toEqual([]);
  });
});

describe("our due date", () => {
  it("counts the haulier's agreed days from the day we received the invoice", () => {
    expect(ourDueDate("2026-10-12", 30)).toBe("2026-11-11");
    expect(ourDueDate("2026-10-12", 0)).toBe("2026-10-12");
    expect(ourDueDate("2026-10-12", null)).toBeNull();
    expect(ourDueDate("2026-10-12", 1.5)).toBeNull();
  });

  it("says when the invoice asks for payment sooner, and nothing otherwise", () => {
    expect(dueDateNote("2026-10-20", "2026-11-11", "2026-10-12")).toMatch(/^The invoice asks for payment by .*, sooner than our due date .* \(30 days from receipt\)$/);
    expect(dueDateNote("2026-11-11", "2026-11-11", "2026-10-12")).toBeNull();
    expect(dueDateNote(null, "2026-11-11", "2026-10-12")).toBeNull();
    expect(dueDateNote("2026-10-20", "2026-11-11", null)).toBeNull();
  });

  it("takes the day we received the invoice, today when not given, never before its issue day nor after today", () => {
    const base = { invoiceNumber: "FV 1", issueDate: "2026-10-10", dueDate: null, duzp: null, currency: "CZK" as const, totalNet: 1, vatAmount: 0, totalGross: 1, bankAccount: "19-2000145399/0800", lines: [] };
    expect(cleanInvoiceInput(base, "2026-10-15").receivedOn).toBe("2026-10-15");
    expect(cleanInvoiceInput({ ...base, receivedOn: "2026-10-11" }, "2026-10-15").receivedOn).toBe("2026-10-11");
    expect(() => cleanInvoiceInput({ ...base, receivedOn: "2026-10-09" }, "2026-10-15")).toThrow("The day we received the invoice cannot be before its issue date");
    expect(() => cleanInvoiceInput({ ...base, receivedOn: "2026-10-16" }, "2026-10-15")).toThrow("The day we received the invoice cannot be after today");
  });
});

// Owl Council 3, step 3 part 3a (D14 (a); F2 · H1 · C6): the VAT register's tests for a Czech VAT payer only,
// and its check on time - on or after the DUZP, within 7 days, and again for the day paid.
describe("the VAT register", () => {
  const ok: VatProfile = { vatUnreliable: false, bankAccountPublished: true, bankAccounts: ["19-2000145399/0800"], blocked: false, blockReason: "", vatCheckedAt: "2026-11-20" };
  const DE = { dic: "DE811907980", country: "DE" };
  const IBAN_DE = "DE89370400440532013000";

  it("applies to a Czech VAT payer, and to one whose VAT id is not known", () => {
    expect(czechVatPayer(null)).toBe(true);
    expect(czechVatPayer({ dic: "", country: "" })).toBe(true);
    expect(czechVatPayer(CZ)).toBe(true);
    expect(czechVatPayer({ dic: "", country: "CZ" })).toBe(false);
    expect(czechVatPayer(DE)).toBe(false);
  });

  it("knows a Czech account in every spelling from one abroad", () => {
    expect(isCzechAccount("19-2000145399/0800")).toBe(true);
    expect(isCzechAccount("CZ65 0800 0000 1920 0014 5399")).toBe(true);
    expect(isCzechAccount(IBAN_DE)).toBe(false);
  });

  it("blocks a Czech VAT payer paid abroad, and leaves a foreign haulier's own account alone", () => {
    expect(invoiceBlockReasons(ok, IBAN_DE, CZ)).toEqual([`Bank account ${IBAN_DE} is not a Czech account: paying a Czech VAT payer into an account abroad makes us liable for its VAT`]);
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false, bankAccounts: [] }, IBAN_DE, DE)).toEqual([]);
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false }, "19-2000145399/0800", { dic: "", country: "CZ" })).toEqual([]);
    // Unreliable and blocked count for everybody.
    expect(invoiceBlockReasons({ ...ok, vatUnreliable: true, blocked: true }, IBAN_DE, DE)).toHaveLength(2);
  });

  it("covers an approval when checked on or after the DUZP and within 7 days", () => {
    expect(vatCheckRefusal("2026-11-20", "2026-11-19", "2026-11-27", CZ)).toBeNull();
    expect(vatCheckRefusal(null, null, "2026-11-27", CZ)).toMatch(/^The VAT register has never been checked/);
    expect(vatCheckRefusal("2026-11-18", "2026-11-19", "2026-11-20", CZ)).toMatch(/before the invoice's DUZP/);
    expect(vatCheckRefusal("2026-11-19", null, "2026-11-27", CZ)).toMatch(/more than 7 days ago/);
    expect(vatCheckRefusal(null, null, "2026-11-27", DE)).toBeNull();
  });

  it("is asked again for the day paid, with what blocks a payment now", () => {
    expect(paymentReasons(ok, "19-2000145399/0800", CZ, "2026-11-27")).toEqual([]);
    expect(paymentReasons(ok, "19-2000145399/0800", CZ, "2026-11-28")).toEqual([expect.stringMatching(/more than 7 days before the payment/)]);
    expect(paymentReasons({ ...ok, vatUnreliable: true }, "19-2000145399/0800", CZ, "2026-11-21")).toEqual([expect.stringMatching(/unreliable VAT payer/)]);
    expect(paymentReasons({ ...ok, vatCheckedAt: null }, IBAN_DE, DE, "2026-11-27")).toEqual([]);
  });
});
