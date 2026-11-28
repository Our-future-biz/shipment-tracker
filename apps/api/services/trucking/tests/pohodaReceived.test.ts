import { describe, expect, it } from "vitest";
import { buildReceivedXml, receivedFileName, receivedOrder, receivedProblem, receivedSymVar, type ReceivedDoc } from "../lib/pohodaReceived";
import { encodeWindows1250 } from "../../../lib/pohoda";

// Approved haulier invoices to Pohoda as received documents (Owl Council 3, D13).

const doc = (over: Partial<ReceivedDoc> = {}): ReceivedDoc => ({
  id: "0e5c7b1a-0000-4000-8000-000000000001",
  kind: "INVOICE",
  invoiceNumber: "FV 2026/118",
  creditsInvoiceNumber: "",
  issueDate: "2026-11-20",
  duzp: "2026-11-19",
  receivedOn: "2026-11-23",
  dueDate: "2026-12-23",
  currency: "CZK",
  rate: null,
  net: 10_000,
  vat: 2_100,
  gross: 12_100,
  partner: { name: "Bravo Trans s.r.o.", street: "Hlavní 5", city: "Brno", zip: "602 00", ico: "12345678", dic: "CZ12345678", country: "CZ" },
  lines: [
    { text: "LCZ2026000001", net: 9_000 },
    { text: "LCZ2026000002", net: 1_000 },
  ],
  ...over,
});

const one = (d: ReceivedDoc) => buildReceivedXml({ id: "STH-x", ico: "87654321", note: "Přijaté faktury", documents: [d] });

describe("a received haulier invoice in the file", () => {
  it("is a receivedInvoice with the haulier's number as the original document, its days, the haulier and the 21 % summary", () => {
    const xml = one(doc());
    expect(xml.startsWith('<?xml version="1.0" encoding="Windows-1250"?>')).toBe(true);
    expect(xml).toContain('<dat:dataPack version="2.0" id="STH-x" ico="87654321" application="Shipment Tracker" note="Přijaté faktury"');
    for (const part of [
      "<inv:invoiceType>receivedInvoice</inv:invoiceType>",
      "<inv:symVar>2026118</inv:symVar>",
      "<inv:originalDocument>FV 2026/118</inv:originalDocument>",
      "<inv:date>2026-11-23</inv:date>",
      "<inv:dateTax>2026-11-19</inv:dateTax>",
      "<inv:dateAccounting>2026-11-19</inv:dateAccounting>",
      "<inv:dateDue>2026-12-23</inv:dateDue>",
      "<inv:text>Přeprava: LCZ2026000001, LCZ2026000002</inv:text>",
      "<typ:company>Bravo Trans s.r.o.</typ:company>",
      "<typ:ico>12345678</typ:ico>",
      "<typ:dic>CZ12345678</typ:dic>",
      "<typ:paymentType>draft</typ:paymentType>",
      "<inv:rateVAT>high</inv:rateVAT>",
      "<typ:unitPrice>9000.00</typ:unitPrice>",
      "<typ:priceHigh>10000.00</typ:priceHigh>",
      "<typ:priceHighVAT>2100.00</typ:priceHighVAT>",
      "<typ:priceHighSum>12100.00</typ:priceHighSum>",
    ]) {
      expect(xml).toContain(part);
    }
    // Pohoda gives its own number: none is requested.
    expect(xml).not.toContain("numberRequested");
    expect(xml).not.toContain("foreignCurrency");
  });

  it("a credit note goes in negative as a receivedCreditNotice; a foreign one without VAT at 0 %", () => {
    const credit = one(doc({ kind: "CREDIT_NOTE", invoiceNumber: "DB 7", creditsInvoiceNumber: "FV 2026/118", net: 500, vat: 105, gross: 605, lines: [{ text: "LCZ2026000001", net: 500 }] }));
    expect(credit).toContain("<inv:invoiceType>receivedCreditNotice</inv:invoiceType>");
    expect(credit).toContain("<inv:text>Dobropis dopravce k faktuře FV 2026/118</inv:text>");
    expect(credit).toContain("<typ:unitPrice>-500.00</typ:unitPrice>");
    expect(credit).toContain("<typ:priceHighSum>-605.00</typ:priceHighSum>");
    const foreign = one(doc({ vat: 0, gross: 10_000, partner: { ...doc().partner, country: "PL", dic: "PL1234567890" } }));
    expect(foreign).toContain("<inv:rateVAT>none</inv:rateVAT>");
    expect(foreign).toContain("<typ:priceNone>10000.00</typ:priceNone>");
    expect(foreign).toContain("<typ:country>\n");
    expect(foreign).toContain("<typ:ids>PL</typ:ids>");
  });

  it("an EUR invoice: CZK summary at the DUZP's ČNB rate and its own total in EUR", () => {
    const xml = one(doc({ currency: "EUR", rate: 25.125, net: 400, vat: 84, gross: 484, lines: [{ text: "LCZ2026000003", net: 400 }] }));
    expect(xml).toContain("<typ:priceHigh>10050.00</typ:priceHigh>");
    expect(xml).toContain("<typ:priceHighVAT>2110.50</typ:priceHighVAT>");
    expect(xml).toContain("<typ:ids>EUR</typ:ids>");
    expect(xml).toContain("<typ:rate>25.125</typ:rate>");
    expect(xml).toContain("<typ:priceSum>484.00</typ:priceSum>");
    expect(xml).toContain("kurz ČNB k DUZP 1 EUR = 25.125 CZK");
  });

  it("is written in Windows-1250, Czech letters as their bytes", () => {
    const bytes = encodeWindows1250(one(doc()));
    expect(bytes.includes(Buffer.from([0xf8]))).toBe(true); // ř
    expect(bytes.toString("latin1")).not.toContain("Ã");
  });
});

describe("what keeps a document out, and the order", () => {
  it("no rate for EUR, figures that do not add up, no haulier name", () => {
    expect(receivedProblem(doc())).toBeNull();
    expect(receivedProblem(doc({ currency: "EUR", rate: null }))).toBe("there is no ČNB rate for EUR on its DUZP");
    expect(receivedProblem(doc({ gross: 12_000 }))).toBe("its net and VAT do not add up to its total");
    expect(receivedProblem(doc({ lines: [{ text: "x", net: 1 }] }))).toBe("its lines do not add up to its net total");
    expect(receivedProblem(doc({ partner: { ...doc().partner, name: " " } }))).toBe("the haulier's name is not known");
  });

  it("by DUZP, an invoice before a credit note of the same day", () => {
    const a = doc({ duzp: "2026-11-19" });
    const b = doc({ duzp: "2026-11-02", invoiceNumber: "FV 9" });
    const c = doc({ duzp: "2026-11-19", kind: "CREDIT_NOTE", invoiceNumber: "DB 1" });
    expect([a, c, b].sort(receivedOrder).map((d) => d.invoiceNumber)).toEqual(["FV 9", "FV 2026/118", "DB 1"]);
    expect(receivedSymVar("FV-2026/000118")).toBe("2026000118");
    expect(receivedFileName("2026-11-01", "2026-11-30")).toBe("pohoda-haulier-invoices-2026-11-01-2026-11-30.xml");
  });
});

// Test Council S6-06: a total rounded on the paper is left to the accountant's hand until S11-Q3 settles how it is booked.
describe("a rounded total", () => {
  it("is not written to the file, and says why", () => {
    expect(receivedProblem(doc({ net: 14_037.5, vat: 2_947.88, gross: 16_985, lines: [] }))).toBe(
      "its total is rounded on the paper (net + VAT 16985.38, total 16985.00): enter it in Pohoda by hand with its rounding",
    );
  });
});
