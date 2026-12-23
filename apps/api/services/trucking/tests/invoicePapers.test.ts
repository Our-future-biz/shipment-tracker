import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  accountNotOnFile,
  approvalPapersRefusal,
  identityHolds,
  sameIdentity,
  stricterIdentity,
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
    // Its own account, on its list: "published" and "Czech" are the register's tests, for Czech VAT payers only.
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false, bankAccounts: [IBAN_DE] }, IBAN_DE, DE)).toEqual([]);
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false }, "19-2000145399/0800", { dic: "", country: "CZ" })).toEqual([]);
    // Unreliable and blocked count for everybody.
    expect(invoiceBlockReasons({ ...ok, bankAccounts: [IBAN_DE], vatUnreliable: true, blocked: true }, IBAN_DE, DE)).toHaveLength(2);
  });

  // Test Council S7-01 (this test used to pin the opposite: "bankAccounts: [] … toEqual([])"): an account only the
  // invoice names is how a redirected invoice is paid, whoever the haulier is.
  it("blocks any haulier's invoice into an account that is not on the haulier's list", () => {
    const notOnFile = [accountNotOnFile(IBAN_DE)];
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false, bankAccounts: [] }, IBAN_DE, DE)).toEqual(notOnFile);
    expect(invoiceBlockReasons(ok, IBAN_DE, { dic: "SK2020123456", country: "SK" })).toEqual(notOnFile);
    // A Czech haulier that is no VAT payer, or whose VAT id was never typed.
    expect(invoiceBlockReasons(ok, IBAN_DE, { dic: "", country: "CZ" })).toEqual(notOnFile);
    expect(notOnFile[0]).toBe(`Bank account ${IBAN_DE} is not one of the haulier's bank accounts on file: confirm it with the haulier on a phone number we already have, then a manager adds it on the haulier's Finance tab in the Customer Database`);
    // And at the payment: the account taken off the list since the approval.
    expect(paymentReasons({ ...ok, bankAccounts: [] }, IBAN_DE, DE, "2026-11-27")).toEqual(notOnFile);
  });

  // Test Council S7-03.
  it("reads the stricter of today's VAT id and country and those a manager approved the haulier with, and holds on a difference", () => {
    const cleared = { dic: "", country: "CZ" };
    const moved = { dic: "CZ12345678", country: "SK" };
    expect(stricterIdentity(cleared, CZ)).toEqual(CZ);
    // A seat moved abroad with the Czech VAT id kept is a Czech VAT payer by itself (Test Council S7-11): today's stands, and the
    // register's rules apply to it. (This line used to expect the approved identity, when the seat alone decided.)
    expect(stricterIdentity(moved, CZ)).toEqual(moved);
    expect(czechVatPayer(moved)).toBe(true);
    expect(stricterIdentity({ dic: "SK2020123456", country: "SK" }, CZ)).toEqual(CZ);
    // Nothing kept with the approval, or nothing switched off: today's stands.
    expect(stricterIdentity(cleared, null)).toEqual(cleared);
    expect(stricterIdentity(CZ, DE)).toEqual(CZ);
    expect(stricterIdentity(DE, DE)).toEqual(DE);
    // Not known today is the strict reading already.
    expect(stricterIdentity(null, DE)).toBeNull();
    expect(sameIdentity({ dic: " cz12345678 ", country: "" }, CZ)).toBe(true);
    expect(identityHolds(CZ, CZ)).toEqual([]);
    expect(identityHolds(cleared, null)).toEqual([]);
    expect(identityHolds(cleared, CZ)).toEqual([
      "The haulier's VAT id or country in the Customer Database (no VAT id, CZ) is not what a manager approved the haulier with (CZ12345678, CZ): a manager must approve the payment, and approves the haulier again if the change is right",
    ]);
    // With the approved identity the register's rules still block: the account is not published.
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false }, "19-2000145399/0800", stricterIdentity(cleared, CZ))).toEqual(["The haulier's bank account is not marked as published in the VAT register"]);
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
    expect(paymentReasons({ ...ok, bankAccounts: [IBAN_DE], vatCheckedAt: null }, IBAN_DE, DE, "2026-11-27")).toEqual([]);
  });
});

// Test Council S7-11: the VAT id's prefix decides before the seat.
describe("a company from abroad registered for Czech VAT", () => {
  const skWithCzVat = { dic: "CZ684123456", country: "SK" };
  const ACCOUNT = "19-2000145399/0800";
  const ok: VatProfile = { vatUnreliable: false, bankAccountPublished: true, bankAccounts: [ACCOUNT], blocked: false, blockReason: "", vatCheckedAt: "2026-11-20" };

  it("is a Czech VAT payer: the Czech account, published account and register rules apply", () => {
    expect(czechVatPayer(skWithCzVat)).toBe(true);
    expect(czechVatPayer({ dic: "SK2020123456", country: "CZ" })).toBe(false);
    // A VAT id without a prefix still goes by the seat; no seat = Czech.
    expect(czechVatPayer({ dic: "12345678", country: "SK" })).toBe(false);
    expect(czechVatPayer({ dic: "12345678", country: "" })).toBe(true);
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false }, ACCOUNT, skWithCzVat)).toEqual(["The haulier's bank account is not marked as published in the VAT register"]);
  });

  it("charges Czech VAT without being held as reverse charge expected", () => {
    expect(vatRegimeHolds(skWithCzVat, 2100, 10000)).toEqual([]);
    expect(vatRegimeHolds(skWithCzVat, 0, 10000)).toEqual(["No VAT on a Czech VAT payer's invoice: a manager must check the VAT before the payment"]);
    expect(vatRegimeHolds({ dic: "SK2020123456", country: "SK" }, 2100, 10000)).toEqual(["VAT is charged by a haulier from SK (reverse charge expected): a manager must approve the payment"]);
  });
});
