import { describe, expect, it } from "vitest";
import {
  approvalProblem,
  baseNumberKey,
  bookedWhere,
  claimsOf,
  creditNoteProblem,
  detailMarksOf,
  daysOverdue,
  dueDayOf,
  hasNoAmount,
  holdsPayment,
  invoiceKeyOf,
  invoiceNumberKey,
  joinsCreditNote,
  payableAmounts,
  recordNumberKey,
  recordSupplierKey,
  sameNumberOf,
  staysWithSupplier,
  vatStopOf,
  sameInvoiceLines,
  isCzechVatPayer,
  lineAmount,
  linesAboveTotal,
  linkedMasterSiblings,
  masterSiblingKey,
  marksOf,
  missingAmountProblem,
  mixedCurrencyProblem,
  onOtherInvoice,
  paymentProblem,
  sumByCurrency,
  sumPayable,
  supplierKeyOf,
  type SupplierFactsLike,
} from "../lib/supplierInvoices";

// Accounts Payable's pure rules (Council Outlay 9, D1–D20): how lines are matched to an invoice, its due day,
// its marks, who may approve it and when it may be marked paid.

const SUPPLIER = "3F2B8C1A-0D4E-4C55-9A7B-1E2D3C4B5A69";
const HAULIER = "9B1C2D3E-4F50-4A61-8B72-C3D4E5F60718";

const facts = (over: Partial<SupplierFactsLike> = {}): SupplierFactsLike => ({
  dic: "CZ12345678",
  country: "CZ",
  paymentDays: 14,
  vatUnreliable: false,
  bankAccountPublished: true,
  vatCheckedAt: "2026-11-10T08:00:00Z",
  bankAccountsChangedAt: null,
  approvalStatus: "approved",
  rating: null,
  ...over,
});

describe("an invoice and a credit note of one number", () => {
  it("are kept under two keys, matched by one number", () => {
    expect(recordNumberKey("FV1", "invoice")).toBe("FV1");
    expect(recordNumberKey("FV1", "credit_note")).toBe("FV1 CREDIT");
    expect(recordNumberKey("FV1 CREDIT", "credit_note")).toBe("FV1 CREDIT");
    expect(recordNumberKey("FV1 CREDIT", "invoice")).toBe("FV1");
    expect(baseNumberKey("FV1 CREDIT")).toBe("FV1");
    // No invoice number can come to a credit note's key.
    expect(invoiceNumberKey("FV1 CREDIT")).toBe("FV1CREDIT");
    expect(claimsOf({ id: "i", numberKey: "FV1 CREDIT", shipmentIds: ["s"] }, [{ id: "c", shipmentId: "s", supplierInvoiceId: null, invoiceNumber: "fv 1", status: "open" }])).toHaveLength(1);
  });

  it("take the lines that are theirs", () => {
    const posted = { invoiceNumber: "FV1", realAmount: "-200.00", description: "Credit note: THC", postedFromLines: true };
    const typed = { invoiceNumber: "FV1", realAmount: "-200.00", description: "", postedFromLines: false };
    expect(joinsCreditNote(posted, false, false)).toBe(true);
    // A minus typed by hand: with the credit note of the number when there is one, else a line of the invoice.
    expect(joinsCreditNote(typed, true, false)).toBe(true);
    expect(joinsCreditNote(typed, false, true)).toBe(true);
    expect(joinsCreditNote(typed, false, false)).toBe(false);
    expect(joinsCreditNote({ ...typed, realAmount: "200.00" }, true, true)).toBe(false);
    // A discount posted from an invoice read line by line is the invoice's own.
    expect(joinsCreditNote({ ...posted, description: "Discount" }, true, false)).toBe(false);
  });
});

describe("payableAmounts (what the supplier is paid)", () => {
  const doc = (over: Partial<Parameters<typeof payableAmounts>[0]> = {}) => ({ kind: "invoice", currency: "EUR", totalNet: "1000.00", vatAmount: "210.00", totalGross: "1210.00", ...over });
  const jobs = [{ currency: "EUR", amount: 1000 }];

  it("is the document's total with VAT, however the jobs' lines stand", () => {
    expect(payableAmounts(doc(), jobs)).toEqual([{ currency: "EUR", amount: 1210, withVat: true }]);
    expect(payableAmounts(doc({ totalGross: null }), jobs)).toEqual([{ currency: "EUR", amount: 1210, withVat: true }]);
    expect(payableAmounts(doc(), [{ currency: "EUR", amount: 900 }])).toEqual([{ currency: "EUR", amount: 1210, withVat: true }]);
  });

  it("is what the lines bill while the document's total is not known, and nothing while no line has an amount", () => {
    expect(payableAmounts(doc({ vatAmount: null, totalGross: null }), jobs)).toEqual([{ currency: "EUR", amount: 1000, withVat: false }]);
    expect(payableAmounts(doc(), [])).toEqual([]);
  });

  // Owner's decision, 30 Dec 2026: an invoice is owed in one currency, whatever currencies its lines are in.
  it("is one amount in the document's currency, also for lines in several, and for a total in another currency than its lines'", () => {
    const two = [{ currency: "EUR", amount: 1000 }, { currency: "USD", amount: 50 }];
    const all = doc({ totalNet: "1045.00", vatAmount: "219.45", totalGross: "1264.45" });
    expect(payableAmounts(all, two)).toEqual([{ currency: "EUR", amount: 1264.45, withVat: true }]);
    expect(payableAmounts(doc({ currency: "CZK", totalGross: "30250.00" }), jobs)).toEqual([{ currency: "CZK", amount: 30250, withVat: true }]);
    expect(payableAmounts(doc({ currency: "CZK", totalGross: "30250.00" }), two)).toEqual([{ currency: "CZK", amount: 30250, withVat: true }]);
    expect(mixedCurrencyProblem(all, two)).toBeNull();
  });

  describe("lines in several currencies with no total that stands for them", () => {
    const two = [{ currency: "CZK", amount: 15000 }, { currency: "EUR", amount: 200 }];
    const rates = new Map([["EUR", 25], ["USD", 20]]);
    const none = { totalNet: null, vatAmount: null, totalGross: null };

    it("are an estimate in one currency, never two amounts, and nothing without a rate", () => {
      expect(payableAmounts(doc({ ...none, currency: "CZK" }), two, rates)).toEqual([{ currency: "CZK", amount: 20000, withVat: false, estimated: true }]);
      expect(payableAmounts(doc({ ...none, currency: "" }), two, rates)).toEqual([{ currency: "CZK", amount: 20000, withVat: false, estimated: true }]);
      expect(payableAmounts(doc(none), two, rates)).toEqual([{ currency: "EUR", amount: 800, withVat: false, estimated: true }]);
      expect(payableAmounts(doc({ ...none, kind: "credit_note" }), two.map((l) => ({ ...l, amount: -l.amount })), rates)).toEqual([{ currency: "EUR", amount: -800, withVat: false, estimated: true }]);
      expect(payableAmounts(doc(none), two)).toEqual([]);
      expect(payableAmounts(doc(none), [...two, { currency: "GBP", amount: 1 }], rates)).toEqual([]);
    });

    it("stop the approval and the payment until the total and its currency are entered", () => {
      expect(mixedCurrencyProblem(doc(none), two)).toMatch(/^Its lines are in CZK and EUR: enter the total with VAT and the currency/);
      // Without VAT it is not what is paid; without its currency it is no amount.
      expect(mixedCurrencyProblem(doc({ vatAmount: null, totalGross: null }), two)).toMatch(/enter the total/);
      expect(mixedCurrencyProblem(doc({ currency: "" }), two)).toMatch(/enter the total/);
      expect(mixedCurrencyProblem(doc(none), [two[0]!])).toBeNull();
      // A currency whose lines cancel out is none.
      expect(mixedCurrencyProblem(doc(none), [two[0]!, { currency: "EUR", amount: 0 }])).toBeNull();
      expect(payableAmounts(doc(none), [two[0]!, { currency: "EUR", amount: 0 }])).toEqual([{ currency: "CZK", amount: 15000, withVat: false }]);
    });

    // The check before the commit: EUR 1,000 of the document and USD 50 typed under its number would have lost the 50.
    it("take no total that is only what the lines of its own currency come to", () => {
      const usd = [{ currency: "EUR", amount: 1000 }, { currency: "USD", amount: 50 }];
      expect(mixedCurrencyProblem(doc(), usd)).toMatch(/^Its total covers only its EUR lines, not those in USD: correct the job's lines, or enter/);
      expect(payableAmounts(doc(), usd, rates)).toEqual([{ currency: "EUR", amount: 1040, withVat: false, estimated: true }]);
      expect(mixedCurrencyProblem(doc({ totalNet: null, vatAmount: null, totalGross: "1000.00" }), usd)).toMatch(/^Its total covers only/);
      expect(mixedCurrencyProblem(doc({ totalNet: null, vatAmount: null }), usd)).toBeNull();
      expect(mixedCurrencyProblem(doc({ totalNet: "1040.00", vatAmount: "0.00", totalGross: null }), usd)).toBeNull();
      expect(mixedCurrencyProblem(doc({ kind: "credit_note" }), usd.map((l) => ({ ...l, amount: -l.amount })))).toMatch(/^Its total covers only/);
    });

    it("take no total that lines of its own currency exceed, unless some lines are a minus", () => {
      const low = doc({ currency: "CZK", totalGross: "12000.00" });
      expect(mixedCurrencyProblem(low, two)).toMatch(/^Its total of 12000.00 CZK is less than its CZK lines alone come to/);
      expect(payableAmounts(low, two, rates)).toEqual([{ currency: "CZK", amount: 20000, withVat: false, estimated: true }]);
      const less = [two[0]!, { currency: "EUR", amount: -200 }];
      expect(payableAmounts(low, less)).toEqual([{ currency: "CZK", amount: 12000, withVat: true }]);
    });
  });

  it("is a minus on a credit note, its total written with one or without", () => {
    for (const totalGross of ["242.00", "-242.00"]) {
      expect(payableAmounts(doc({ kind: "credit_note", totalGross }), [{ currency: "EUR", amount: -200 }])).toEqual([{ currency: "EUR", amount: -242, withVat: true }]);
    }
    // Its lines typed without their minus are no money to pay (faults 117, 129).
    expect(payableAmounts(doc({ kind: "credit_note" }), [{ currency: "EUR", amount: 800 }])).toEqual([{ currency: "EUR", amount: -1210, withVat: true }]);
    expect(payableAmounts(doc({ kind: "credit_note", totalNet: null, totalGross: null }), [{ currency: "EUR", amount: 800 }])).toEqual([{ currency: "EUR", amount: -800, withVat: false }]);
  });

  it("never compares the total with lines of another currency as numbers (fault 116)", () => {
    const czk = [{ currency: "CZK", amount: 12500 }];
    const eur = doc({ totalNet: "500.00", vatAmount: "0.00", totalGross: "500.00" });
    expect(payableAmounts(eur, czk)).toEqual([{ currency: "EUR", amount: 500, withVat: true }]);
    expect(linesAboveTotal(eur, czk)).toBe(false);
  });
});

describe("a total below what the lines bill", () => {
  const doc = { kind: "invoice", currency: "CZK", totalNet: "1000.00", vatAmount: "210.00", totalGross: "1210.00" };
  const lines = (amount: number) => [{ currency: "CZK", amount }];

  it("is marked, a rounding aside", () => {
    expect(linesAboveTotal(doc, lines(1000.4))).toBe(false);
    expect(linesAboveTotal(doc, lines(900))).toBe(false);
    expect(linesAboveTotal(doc, lines(1100))).toBe(true);
    expect(linesAboveTotal({ ...doc, totalNet: null }, lines(1100))).toBe(false);
    expect(linesAboveTotal({ ...doc, totalNet: "50.00" }, lines(-80))).toBe(true);
  });

  it("is never all that is paid: a second document of the number posted onto the invoice stays in the amount", () => {
    expect(payableAmounts(doc, lines(1500))).toEqual([{ currency: "CZK", amount: 1500, withVat: false }]);
    // No VAT, rounded down to the crown.
    expect(payableAmounts({ ...doc, vatAmount: "0.00", totalGross: "1000.00" }, lines(1000.4))).toEqual([{ currency: "CZK", amount: 1000, withVat: true }]);
  });
});

describe("another invoice than the one on the line (onOtherInvoice)", () => {
  const posted = { invoiceNumber: "FV 1001", supplierCustomerId: SUPPLIER };

  it("has another number, or the number of another company of the Customer Database", () => {
    expect(onOtherInvoice({ invoiceNumber: "fv1001", supplierCustomerId: SUPPLIER.toLowerCase() }, posted)).toBe(false);
    expect(onOtherInvoice({ invoiceNumber: "FV1002", supplierCustomerId: SUPPLIER }, posted)).toBe(true);
    expect(onOtherInvoice({ invoiceNumber: "FV1001", supplierCustomerId: HAULIER }, posted)).toBe(true);
    // A supplier typed only may be the same one, and a cost with no number may be the same cost.
    expect(onOtherInvoice({ invoiceNumber: "FV1001", supplierCustomerId: null }, posted)).toBe(false);
    expect(onOtherInvoice({ invoiceNumber: " ", supplierCustomerId: HAULIER }, posted)).toBe(false);
  });
});

describe("an invoice booked already (sameInvoiceLines, bookedWhere)", () => {
  const booked = (over: Partial<Parameters<typeof sameInvoiceLines>[0][number]> = {}) => ({ shipmentId: "s1", masterJobId: null, vendor: "MSC", supplierCustomerId: null, realAmount: "10.00", description: "", postedFromLines: false, ...over });

  it("is the same supplier's: by its company when both name one, else by the name", () => {
    const ask = { supplierCustomerId: SUPPLIER, vendor: "MSC s.r.o.", creditNote: false };
    expect(sameInvoiceLines([booked()], ask)).toHaveLength(1);
    expect(sameInvoiceLines([booked({ supplierCustomerId: SUPPLIER.toLowerCase(), vendor: "other" })], ask)).toHaveLength(1);
    expect(sameInvoiceLines([booked({ supplierCustomerId: HAULIER })], ask)).toHaveLength(0);
    expect(sameInvoiceLines([booked({ vendor: "Maersk" })], ask)).toHaveLength(0);
  });

  it("says where", () => {
    expect(bookedWhere([booked({ shipmentId: "s2" })], ["s1"])).toBe("another job");
    expect(bookedWhere([booked({ shipmentId: "s2" }), booked({ shipmentId: "s3" })], ["s1"])).toBe("2 other jobs");
    expect(bookedWhere([booked({ shipmentId: null, masterJobId: "m" })], ["s1"])).toBe("a Master Job");
    expect(bookedWhere([booked()], ["s1"])).toBe("one of these jobs");
  });
});

describe("supplierKeyOf / invoiceKeyOf", () => {
  it("keys by the Customer Database supplier first, in lower case", () => {
    expect(supplierKeyOf({ supplierCustomerId: SUPPLIER, haulierId: HAULIER, vendor: "MSC" })).toBe(`c:${SUPPLIER.toLowerCase()}`);
  });

  it("falls back to the haulier, then to the typed name as companies are matched", () => {
    expect(supplierKeyOf({ supplierCustomerId: null, haulierId: HAULIER, vendor: "MSC" })).toBe(`h:${HAULIER.toLowerCase()}`);
    // No case, accents, punctuation or legal form: the same supplier typed twice is one key.
    expect(supplierKeyOf({ supplierCustomerId: null, haulierId: null, vendor: "Celní služby Praha s.r.o." })).toBe(
      supplierKeyOf({ supplierCustomerId: null, haulierId: null, vendor: "CELNI SLUZBY PRAHA" }),
    );
    expect(supplierKeyOf({ supplierCustomerId: null, haulierId: null, vendor: "" })).toBe("n:");
  });

  it("joins the supplier and the number without spaces, upper case; no number is no invoice", () => {
    expect(invoiceKeyOf({ invoiceNumber: " fv 2026-0417 ", supplierCustomerId: SUPPLIER, haulierId: null, vendor: "" })).toBe(`c:${SUPPLIER.toLowerCase()}|FV2026-0417`);
    expect(invoiceKeyOf({ invoiceNumber: "   ", supplierCustomerId: SUPPLIER, haulierId: null, vendor: "" })).toBeNull();
    expect(invoiceKeyOf({ invoiceNumber: "", supplierCustomerId: null, haulierId: null, vendor: "MSC" })).toBeNull();
    expect(invoiceNumberKey("ab 12\t3")).toBe("AB123");
  });
});

describe("sumPayable", () => {
  it("marks a currency's sum with an estimate in it, and only that one", () => {
    expect(sumPayable([{ currency: "CZK", amount: 26, withVat: false, estimated: true }, { currency: "CZK", amount: 100, withVat: true }, { currency: "EUR", amount: 5, withVat: true }])).toEqual([
      { currency: "CZK", amount: 126, estimated: true },
      { currency: "EUR", amount: 5 },
    ]);
  });
});

describe("lineAmount / sumByCurrency", () => {
  it("bills unit amount × quantity, none being 1, rounded to the cent", () => {
    expect(lineAmount("100.00", null)).toBe(100);
    expect(lineAmount("100.00", "")).toBe(100);
    expect(lineAmount("33.33", "3")).toBe(99.99);
    expect(lineAmount("0.105", 1)).toBe(0.11);
    expect(lineAmount(null, "2")).toBe(0);
    expect(lineAmount("-50", null)).toBe(-50);
  });

  it("sums per currency, never converted, largest first, CZK for a blank currency", () => {
    expect(
      sumByCurrency([
        { amount: 10.1, currency: "EUR" },
        { amount: 0.2, currency: "EUR" },
        { amount: 500, currency: "USD" },
        { amount: 3, currency: "" },
      ]),
    ).toEqual([
      { currency: "USD", amount: 500 },
      { currency: "EUR", amount: 10.3 },
      { currency: "CZK", amount: 3 },
    ]);
  });

  it("orders by size whatever the sign, then by currency", () => {
    expect(sumByCurrency([{ amount: -900, currency: "EUR" }, { amount: 100, currency: "USD" }, { amount: 100, currency: "CZK" }]).map((s) => s.currency)).toEqual(["EUR", "CZK", "USD"]);
    expect(sumByCurrency([])).toEqual([]);
  });
});

describe("dueDayOf", () => {
  it("never makes a credit note due, whatever it says", () => {
    expect(dueDayOf({ kind: "credit_note", dueDate: "2026-11-20", receivedAt: new Date("2026-11-01T10:00:00Z") }, 14)).toEqual({ due: null, source: "none" });
  });

  it("takes the due day on the invoice over the supplier's terms", () => {
    expect(dueDayOf({ kind: "invoice", dueDate: "2026-11-20", receivedAt: new Date("2026-11-01T10:00:00Z") }, 60)).toEqual({ due: "2026-11-20", source: "invoice" });
  });

  it("else counts the supplier's payment days from the Prague day it was booked", () => {
    expect(dueDayOf({ kind: "invoice", dueDate: null, receivedAt: new Date("2026-11-03T10:00:00Z") }, 14)).toEqual({ due: "2026-11-17", source: "terms" });
    // 23:30 UTC on 2 Nov is 3 Nov in Prague.
    expect(dueDayOf({ kind: "invoice", dueDate: null, receivedAt: "2026-11-02T23:30:00Z" }, 14)).toEqual({ due: "2026-11-17", source: "terms" });
    // Zero days is due the day it came.
    expect(dueDayOf({ kind: "invoice", dueDate: null, receivedAt: new Date("2026-11-03T10:00:00Z") }, 0)).toEqual({ due: "2026-11-03", source: "terms" });
  });

  it("is not known without a due day and either the terms or the booked day", () => {
    expect(dueDayOf({ kind: "invoice", dueDate: null, receivedAt: new Date() }, null)).toEqual({ due: null, source: "none" });
    expect(dueDayOf({ kind: "invoice", dueDate: null, receivedAt: null }, 14)).toEqual({ due: null, source: "none" });
  });
});

describe("daysOverdue", () => {
  it("counts the days past the due day", () => {
    expect(daysOverdue("2026-11-10", "2026-11-17")).toBe(7);
    // Over the change of clocks (25 Oct): calendar days, not hours.
    expect(daysOverdue("2026-10-20", "2026-10-30")).toBe(10);
    expect(daysOverdue("2025-12-31", "2026-01-01")).toBe(1);
  });

  it("is 0 on and before the due day, and when it is not known", () => {
    expect(daysOverdue("2026-11-17", "2026-11-17")).toBe(0);
    expect(daysOverdue("2026-11-30", "2026-11-17")).toBe(0);
    expect(daysOverdue(null, "2026-11-17")).toBe(0);
  });
});

describe("isCzechVatPayer", () => {
  it("is a DIČ starting CZ, any case, spaces around", () => {
    expect(isCzechVatPayer({ dic: "CZ12345678" })).toBe(true);
    expect(isCzechVatPayer({ dic: "  cz12345678 " })).toBe(true);
    expect(isCzechVatPayer({ dic: "SK2020123456" })).toBe(false);
    expect(isCzechVatPayer({ dic: "DE123456789" })).toBe(false);
    expect(isCzechVatPayer({ dic: "" })).toBe(false);
  });
});

describe("marksOf", () => {
  const now = new Date("2026-11-17T12:00:00Z");
  const linked = { supplierCustomerId: SUPPLIER, haulierId: null, dueDate: null, kind: "invoice" };

  it("marks nothing for a linked, checked supplier with terms", () => {
    expect(marksOf(linked, facts(), false, now)).toEqual([]);
  });

  it("marks an invoice with no supplier linked, and with no terms when nothing else gives its due day", () => {
    expect(marksOf({ ...linked, supplierCustomerId: null }, null, false, now)).toEqual(["not_linked", "no_terms"]);
    // A haulier is a link too.
    expect(marksOf({ ...linked, supplierCustomerId: null, haulierId: HAULIER }, facts(), false, now)).toEqual([]);
    // A due day on the invoice needs no terms; a credit note is never due.
    expect(marksOf({ ...linked, supplierCustomerId: null, dueDate: "2026-12-01" }, null, false, now)).toEqual(["not_linked"]);
    expect(marksOf({ ...linked, supplierCustomerId: null, kind: "credit_note" }, null, false, now)).toEqual(["not_linked"]);
  });

  it("marks the VAT register checks, the account check only for a Czech VAT payer", () => {
    expect(marksOf(linked, facts({ vatUnreliable: true }), false, now)).toEqual(["vat_unreliable"]);
    expect(marksOf(linked, facts({ bankAccountPublished: false }), false, now)).toEqual(["account_not_published"]);
    expect(marksOf(linked, facts({ dic: "DE123456789", bankAccountPublished: false }), false, now)).toEqual([]);
    // Never asked: "not published" is only the default, not the register's answer (D14).
    expect(marksOf(linked, facts({ bankAccountPublished: false, vatCheckedAt: null }), false, now)).toEqual([]);
  });

  it("marks a bank account changed in the last 30 days, not one changed longer ago", () => {
    expect(marksOf(linked, facts({ bankAccountsChangedAt: "2026-11-10T08:00:00Z" }), false, now)).toEqual(["bank_changed"]);
    expect(marksOf(linked, facts({ bankAccountsChangedAt: "2026-10-01T08:00:00Z" }), false, now)).toEqual([]);
    expect(marksOf(linked, facts({ bankAccountsChangedAt: "2026-10-18T12:00:01Z" }), false, now)).toEqual(["bank_changed"]);
    expect(marksOf(linked, facts({ bankAccountsChangedAt: "2026-10-18T12:00:00Z" }), false, now)).toEqual([]);
  });

  it("marks a supplier waiting for or refused by a manager, and a rating of 2 stars or less", () => {
    expect(marksOf(linked, facts({ approvalStatus: "pending" }), false, now)).toEqual(["supplier_pending"]);
    expect(marksOf(linked, facts({ approvalStatus: "declined" }), false, now)).toEqual(["supplier_declined"]);
    expect(marksOf(linked, facts({ rating: 2 }), false, now)).toEqual(["low_rating"]);
    expect(marksOf(linked, facts({ rating: 0 }), false, now)).toEqual(["low_rating"]);
    expect(marksOf(linked, facts({ rating: 3 }), false, now)).toEqual([]);
  });

  it("marks no terms only when the invoice gives no due day and is not a credit note", () => {
    expect(marksOf(linked, facts({ paymentDays: null }), false, now)).toEqual(["no_terms"]);
    expect(marksOf({ ...linked, dueDate: "2026-12-01" }, facts({ paymentDays: null }), false, now)).toEqual([]);
    expect(marksOf({ ...linked, kind: "credit_note" }, facts({ paymentDays: null }), false, now)).toEqual([]);
  });

  it("marks the same number from another supplier, and every mark at once in a stable order", () => {
    expect(marksOf(linked, facts(), "other", now)).toEqual(["same_number_other_supplier"]);
    expect(
      marksOf(
        linked,
        facts({ vatUnreliable: true, bankAccountPublished: false, bankAccountsChangedAt: "2026-11-16T00:00:00Z", approvalStatus: "pending", rating: 1, paymentDays: null }),
        "other",
        now,
      ),
    ).toEqual(["vat_unreliable", "account_not_published", "bank_changed", "supplier_pending", "low_rating", "no_terms", "same_number_other_supplier"]);
  });
});

describe("the supplier of a line (faults 158, 161)", () => {
  const typed = (vendor: string, ownerId = "job-1") => ({ supplierCustomerId: null, haulierId: null, vendor, ownerId });

  it("is told by its job when nobody is named: two jobs' lines are not one invoice", () => {
    expect(supplierKeyOf(typed("", "job-1"))).not.toBe(supplierKeyOf(typed(" ", "job-2")));
    expect(supplierKeyOf(typed("MSC", "job-1"))).toBe(supplierKeyOf(typed("msc", "job-2")));
    // One kept from before stays as it is.
    expect(staysWithSupplier({ supplierKey: "n:", vendor: "" }, typed(""))).toBe(true);
  });

  it("is another company under another legal form, the same one with none or the form spelt otherwise", () => {
    const held = (key: string) => (key === "n:jerab" ? "Jeřáb s.r.o." : undefined);
    expect(recordSupplierKey(typed("Jeřáb spol. s r.o."), held)).toBe("n:jerab");
    expect(recordSupplierKey(typed("JERAB"), held)).toBe("n:jerab");
    expect(recordSupplierKey(typed("Jeřáb a.s."), held)).toBe("n:jerab~as");
    expect(recordSupplierKey(typed("Jeřáb a.s."), () => undefined)).toBe("n:jerab");
    expect(staysWithSupplier({ supplierKey: "n:jerab", vendor: "Jeřáb s.r.o." }, typed("Jeřáb a.s."))).toBe(false);
    expect(staysWithSupplier({ supplierKey: "n:jerab~as", vendor: "Jeřáb a.s." }, typed("Jerab, a. s."))).toBe(true);
  });
});

describe("a number used twice (faults 107, 160)", () => {
  const linked = { id: "a", supplierKey: "c:1", vendor: "Rejdař" };

  it("tells one supplier typed and linked from two suppliers", () => {
    expect(sameNumberOf(linked, "Rejdař GmbH", [linked, { id: "b", supplierKey: "n:rejdar", vendor: "rejdar gmbh" }])).toBe("typed");
    expect(sameNumberOf({ id: "b", supplierKey: "n:rejdar", vendor: "Rejdar" }, "", [linked])).toBe("typed");
    expect(sameNumberOf(linked, "Rejdař GmbH", [{ id: "b", supplierKey: "c:2", vendor: "Jiný" }])).toBe("other");
    expect(sameNumberOf(linked, "", [linked])).toBe(false);
  });
});

describe("what the document's own details say (faults 129, 147, 159)", () => {
  const doc = { kind: "invoice", issueDate: null, dueDate: null, currency: "EUR", totalNet: null, vatAmount: null, totalGross: null } as Parameters<typeof detailMarksOf>[0];
  const marks = (over: Partial<typeof doc>, amount = 100) => detailMarksOf({ ...doc, ...over }, [{ currency: "EUR", amount }], "2026-11-17");

  it("marks slips in its days and its totals", () => {
    expect(marks({ issueDate: "2026-11-17", dueDate: "2026-11-17" })).toEqual([]);
    expect(marks({ issueDate: "2026-11-18", dueDate: "2026-11-10" })).toEqual(["due_before_issue", "issue_in_future"]);
    expect(marks({ totalNet: "1000", vatAmount: "210", totalGross: "1300" })).toEqual(["totals_differ"]);
    expect(marks({ totalNet: "1000", vatAmount: "210", totalGross: "1210.4" })).toEqual([]);
    expect(marks({ kind: "credit_note", totalNet: "1000", vatAmount: "210", totalGross: "-1210" }, -1000)).toEqual([]);
  });

  it("stops a credit note whose lines add to the cost", () => {
    expect(marks({ kind: "credit_note" })).toEqual(["credit_adds_cost"]);
    expect(creditNoteProblem("credit_note", [{ amount: 5 }])).toMatch(/with a minus/);
    expect(creditNoteProblem("credit_note", [{ amount: -5 }])).toBeNull();
    expect(creditNoteProblem("invoice", [{ amount: 5 }])).toBeNull();
  });
});

describe("the VAT stop, for the approval and the payment (owner's decision, 23 Dec 2026)", () => {
  it("is a Czech VAT payer's only", () => {
    expect(vatStopOf(facts())).toBe("");
    expect(vatStopOf(null)).toBe("");
    expect(vatStopOf(facts({ dic: "DE123456789", vatUnreliable: true }))).toBe("");
    // An account that is not in the register stops the payment as well (owner's decision, 24 Dec 2026); one never checked does not.
    const account = vatStopOf(facts({ bankAccountPublished: false }));
    expect(account).toMatch(/not published in the VAT register/);
    expect(paymentProblem({ status: "approved", paidOn: null, day: "2026-11-20", today: "2026-11-20", bookedOn: null, openClaim: false, vatStop: account })).toBe(account);
    expect(vatStopOf(facts({ bankAccountPublished: false, vatCheckedAt: null }))).toBe("");
    const why = vatStopOf(facts({ vatUnreliable: true }));
    expect(why).toMatch(/unreliable VAT payer/);
    expect(paymentProblem({ status: "approved", paidOn: null, day: "2026-11-20", today: "2026-11-20", bookedOn: null, openClaim: false, vatStop: why })).toBe(why);
  });

  it("and the terms are not called missing when the facts could not be read", () => {
    const invoice = { supplierCustomerId: SUPPLIER, haulierId: null, dueDate: null, kind: "invoice" };
    expect(marksOf(invoice, null, false, new Date(), false)).toEqual([]);
    expect(marksOf(invoice, null, false, new Date())).toEqual(["no_terms"]);
  });
});

describe("approvalProblem", () => {
  const base = { status: "booked", linked: true, facts: facts(), enteredByUserId: "u-enterer", approverUserId: "u-boss", anotherManager: true };

  it("lets another manager approve, not as a self-approval", () => {
    expect(approvalProblem(base)).toEqual({ problem: null, selfDecision: false });
  });

  it("refuses an approved or refused invoice", () => {
    expect(approvalProblem({ ...base, status: "approved" }).problem).toMatch(/approved already/);
    expect(approvalProblem({ ...base, status: "refused" }).problem).toMatch(/refused/);
  });

  it("refuses until the supplier is linked to the Customer Database (D13)", () => {
    expect(approvalProblem({ ...base, linked: false, facts: null }).problem).toMatch(/Link the supplier first/);
    // Checked before the VAT register, which needs the supplier.
    expect(approvalProblem({ ...base, linked: false, facts: facts({ vatUnreliable: true }) }).problem).toMatch(/Link the supplier first/);
  });

  it("stops a Czech VAT payer that is unreliable or whose account is not published (D14)", () => {
    expect(approvalProblem({ ...base, facts: facts({ vatUnreliable: true }) }).problem).toMatch(/unreliable VAT payer/);
    expect(approvalProblem({ ...base, facts: facts({ bankAccountPublished: false }) }).problem).toMatch(/not published in the VAT register/);
    expect(approvalProblem({ ...base, facts: facts({ vatUnreliable: true, bankAccountPublished: false }) }).problem).toMatch(/unreliable/);
  });

  it("does not apply the VAT register stop to a supplier that is no Czech VAT payer", () => {
    expect(approvalProblem({ ...base, facts: facts({ dic: "DE123456789", vatUnreliable: true, bankAccountPublished: false }) })).toEqual({ problem: null, selfDecision: false });
    expect(approvalProblem({ ...base, facts: facts({ dic: "", bankAccountPublished: false }) }).problem).toBeNull();
    expect(approvalProblem({ ...base, facts: facts({ bankAccountPublished: false, vatCheckedAt: null }) }).problem).toBeNull();
  });

  it("four eyes: the enterer does not approve while another manager can (D9)", () => {
    expect(approvalProblem({ ...base, approverUserId: "u-enterer" })).toEqual({ problem: expect.stringMatching(/another manager approves it/), selfDecision: false });
  });

  it("lets the enterer approve when no other manager exists, marked as a self-approval", () => {
    expect(approvalProblem({ ...base, approverUserId: "u-enterer", anotherManager: false })).toEqual({ problem: null, selfDecision: true });
  });

  it("does not count an invoice gathered from lines (no enterer) as anyone's own", () => {
    expect(approvalProblem({ ...base, enteredByUserId: null, approverUserId: "u-boss", anotherManager: false })).toEqual({ problem: null, selfDecision: false });
    expect(approvalProblem({ ...base, enteredByUserId: "", approverUserId: "" })).toEqual({ problem: null, selfDecision: false });
  });

  it("does not approve an invoice with no amount: none of its lines has a real cost (User Council A1)", () => {
    expect(approvalProblem({ ...base, noAmount: true })).toEqual({ problem: expect.stringMatching(/has no amount yet: fill in the real cost/), selfDecision: false });
    // Said before the supplier link, so what to do first is the amount.
    expect(approvalProblem({ ...base, noAmount: true, linked: false, facts: null }).problem).toMatch(/no amount/);
    expect(approvalProblem({ ...base, noAmount: false }).problem).toBeNull();
  });
});

describe("hasNoAmount", () => {
  it("is true only when no line has a real cost", () => {
    expect(hasNoAmount([{ realAmount: null }, { realAmount: null }])).toBe(true);
    expect(hasNoAmount([])).toBe(true);
    expect(hasNoAmount([{ realAmount: null }, { realAmount: "1450.00" }])).toBe(false);
    // A real cost of 0 is an amount typed, not a missing one.
    expect(hasNoAmount([{ realAmount: "0" }])).toBe(false);
  });
});

// Mock council M2: an invoice on two lines with one amount typed was approved and paid short.
describe("missingAmountProblem", () => {
  const line = (amount: number | null, over: Partial<{ jobNumber: string; category: string; description: string }> = {}) => ({
    amount, jobNumber: "CZ00000028", category: "THC Origin", description: "THC", ...over,
  });
  it("names the job and the line while any line has no real cost", () => {
    expect(missingAmountProblem([line(1450), line(null)])).toBe(
      "The real cost of CZ00000028 · THC is not in yet: fill it in on the job's buying line before this invoice is approved or paid",
    );
    expect(missingAmountProblem([line(1450), line(null, { description: " " }), line(null, { jobNumber: "MCZ00000003" })])).toMatch(/^The real cost of CZ00000028 · THC Origin and 1 more line is not in yet/);
    // A line with no words is named by its charge, not by the charge's code (fault 139).
    expect(missingAmountProblem([line(1), line(null, { description: "", category: "fcl_documentation" })])).toMatch(/Bill of lading/);
    expect(missingAmountProblem([line(1), line(null), line(null), line(null)])).toMatch(/and 2 more lines is not in yet/);
    expect(missingAmountProblem([line(1450), line(null, { jobNumber: "", description: "", category: "" })])).toMatch(/^The real cost of one of its lines/);
  });
  it("says no amount yet when none has one, and nothing when all have", () => {
    expect(missingAmountProblem([line(null), line(null)])).toMatch(/has no amount yet/);
    expect(missingAmountProblem([])).toMatch(/has no amount yet/);
    expect(missingAmountProblem([line(1450), line(0)])).toBeNull();
  });
  it("refuses approval and payment with it, before the other checks", () => {
    const why = missingAmountProblem([line(1450), line(null)]);
    expect(approvalProblem({ status: "booked", missingAmount: why, linked: false, facts: null, enteredByUserId: null, approverUserId: "u", anotherManager: false }).problem).toBe(why);
    expect(paymentProblem({ status: "approved", paidOn: null, day: "2026-11-20", today: "2026-11-20", bookedOn: null, openClaim: true, missingAmount: why })).toBe(why);
    expect(paymentProblem({ status: "approved", paidOn: null, day: "2026-11-20", today: "2026-11-20", bookedOn: null, openClaim: false, missingAmount: null })).toBeNull();
  });
});

describe("claimsOf / holdsPayment", () => {
  const SHIP_A = "ship-a";
  const SHIP_B = "ship-b";
  const invoice = { id: "inv-1", numberKey: "FV2026-0417", shipmentIds: [SHIP_A] };
  const claim = (over: Record<string, unknown>) => ({ id: "c", shipmentId: SHIP_A, supplierInvoiceId: null, invoiceNumber: "", status: "open", ...over });

  it("takes the claims tied to the invoice, on any shipment", () => {
    const tied = claim({ id: "c1", supplierInvoiceId: "inv-1", shipmentId: SHIP_B });
    expect(claimsOf(invoice, [tied])).toEqual([tied]);
  });

  it("matches a claim typed before it could be tied by its number, on a job of the invoice", () => {
    const typed = claim({ id: "c2", invoiceNumber: " fv 2026-0417" });
    expect(claimsOf(invoice, [typed])).toEqual([typed]);
    // However it is punctuated (N1): the claim holds the payment, as its page says.
    expect(claimsOf(invoice, [claim({ invoiceNumber: "fv 2026/0417" }), claim({ invoiceNumber: "FV20260417" }), claim({ invoiceNumber: "FV-2026-0418" })])).toHaveLength(2);
  });

  it("matches a claim by a number the invoice had before it was corrected (fault 154)", () => {
    const typed = claim({ id: "c3", invoiceNumber: "SH 3A" });
    expect(claimsOf(invoice, [typed])).toEqual([]);
    expect(claimsOf({ ...invoice, earlierNumbers: [{ number: "sh-3a", until: "2026-12-10T10:00:00.000Z" }, { number: "", until: "2026-12-10T10:00:00.000Z" }] }, [typed, claim({ invoiceNumber: "" }), claim({ invoiceNumber: "SH-3A", shipmentId: SHIP_B })])).toEqual([typed]);
  });

  it("leaves a claim raised after the correction to the invoice that has that number now", () => {
    const earlierNumbers = [{ number: "SH-3A", until: "2026-12-10T10:00:00.000Z" }];
    const before = claim({ id: "c4", invoiceNumber: "SH-3A", createdAt: "2026-12-10T09:00:00.000Z" });
    const after = claim({ id: "c5", invoiceNumber: "SH-3A", createdAt: "2026-12-10T11:00:00.000Z" });
    expect(claimsOf({ ...invoice, earlierNumbers }, [before, after])).toEqual([before]);
  });

  it("leaves out a claim of another number, on another job, or tied to another invoice", () => {
    expect(claimsOf(invoice, [claim({ invoiceNumber: "FV2026-0418" })])).toEqual([]);
    expect(claimsOf(invoice, [claim({ invoiceNumber: "FV2026-0417", shipmentId: SHIP_B })])).toEqual([]);
    // Tied to another invoice: not this one's, even with the same number on the same job.
    expect(claimsOf(invoice, [claim({ supplierInvoiceId: "inv-2", invoiceNumber: "FV2026-0417" })])).toEqual([]);
    expect(claimsOf(invoice, [claim({ invoiceNumber: "" })])).toEqual([]);
  });

  it("holds the payment only while a claim is open (D15)", () => {
    expect(holdsPayment([{ status: "accepted" }, { status: "open" }])).toBe(true);
    expect(holdsPayment([{ status: "accepted" }, { status: "rejected" }, { status: "withdrawn" }])).toBe(false);
    expect(holdsPayment([])).toBe(false);
  });
});

describe("paymentProblem", () => {
  const base = { status: "approved", paidOn: null, day: "2026-11-15", today: "2026-11-17", bookedOn: "2026-11-03", openClaim: false };

  it("lets an approved, unpaid, unclaimed invoice be paid between its booking and today", () => {
    expect(paymentProblem(base)).toBeNull();
    expect(paymentProblem({ ...base, day: "2026-11-17" })).toBeNull();
    expect(paymentProblem({ ...base, day: "2026-11-03" })).toBeNull();
    expect(paymentProblem({ ...base, bookedOn: null, day: "2020-01-01" })).toBeNull();
  });

  it("pays only an approved invoice (D11)", () => {
    expect(paymentProblem({ ...base, status: "booked" })).toMatch(/Approve the invoice first/);
    expect(paymentProblem({ ...base, status: "refused" })).toMatch(/Approve the invoice first/);
  });

  it("pays it once", () => {
    expect(paymentProblem({ ...base, paidOn: "2026-11-10" })).toBe("This invoice is marked paid already (10.11.2026)");
  });

  it("holds it while a claim is open (D15)", () => {
    expect(paymentProblem({ ...base, openClaim: true })).toMatch(/claim on this invoice is open/);
  });

  it("refuses a day after today or before it was booked", () => {
    expect(paymentProblem({ ...base, day: "2026-11-18" })).toMatch(/after today/);
    expect(paymentProblem({ ...base, day: "2026-11-02" })).toBe("The day it was paid cannot be before it was booked (03.11.2026)");
  });

  it("does not pay an invoice with no amount (User Council A1)", () => {
    expect(paymentProblem({ ...base, noAmount: true })).toMatch(/has no amount yet: fill in the real cost/);
    expect(paymentProblem({ ...base, noAmount: false })).toBeNull();
  });
});

describe("linkedMasterSiblings", () => {
  const linked = { id: "inv-c", numberKey: "FV1", supplierKey: "c:supplier-1" };
  const byText = { id: "inv-n", numberKey: "FV2", supplierKey: "n:msc" };
  const invoices = new Map([linked, byText].map((h) => [h.id, h]));
  const line = (over: Partial<{ masterJobId: string; vendor: string; invoiceNumber: string; supplierInvoiceId: string | null }> = {}) => ({
    masterJobId: "mj1",
    vendor: "MSC",
    invoiceNumber: "FV 1",
    supplierInvoiceId: "inv-c",
    ...over,
  });

  it("points a new line of the same master job, supplier text and number at the linked invoice", () => {
    const siblings = linkedMasterSiblings([line()], invoices);
    expect(siblings.get(masterSiblingKey({ masterJobId: "mj1", vendor: " msc ", invoiceNumber: "fv1" }))).toBe(linked);
    // another master job, another supplier text or another number is another invoice
    expect(siblings.get(masterSiblingKey({ masterJobId: "mj2", vendor: "MSC", invoiceNumber: "FV1" }))).toBeUndefined();
    expect(siblings.get(masterSiblingKey({ masterJobId: "mj1", vendor: "Maersk", invoiceNumber: "FV1" }))).toBeUndefined();
  });

  it("leaves out an invoice still matched by the text, and a line renumbered away from its invoice", () => {
    expect(linkedMasterSiblings([line({ invoiceNumber: "FV2", supplierInvoiceId: "inv-n" })], invoices).size).toBe(0);
    expect(linkedMasterSiblings([line({ invoiceNumber: "FV3" })], invoices).size).toBe(0);
    expect(linkedMasterSiblings([line({ supplierInvoiceId: null })], invoices).size).toBe(0);
  });
});
