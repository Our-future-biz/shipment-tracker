import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { customsInvoiceDocument as documentOf, invoiceWarnings, sameDocument, totalsByCurrency } from "./customsInvoice";

const line = (over = {}) => ({ id: "l1", shipmentId: "s1", category: "Duty", currency: "CZK", value: "100.00" as string | null, sortOrder: 0, ...over });
const SHIPMENT = {
  jobNumber: "CZ1", customer: "Alfa", principalParty: "", customerReference: "PO 1", tradeDirection: "Import", pol: "DEHAM", pod: "CZPRG",
  customsProcedure: "40", mrn: "26CZ1", containerNumber: "MSCU1", houseBolNumber: "HBL1",
};
const customsInvoiceDocument = (invoicing: Parameters<typeof documentOf>[0], shipment: object = {}) =>
  documentOf(invoicing, { ...SHIPMENT, ...shipment } as unknown as Parameters<typeof documentOf>[1]);
const saved = (over = {}) => ({ lines: [line()], issuedInvoiceNumber: "FV-1", numberAlsoOn: [], ...over });

describe("totalsByCurrency", () => {
  it("adds up per currency, to the cent", () => {
    const of = (currency: string, value: number) => ({ category: "", currency, value });
    expect(totalsByCurrency([of("CZK", 0.1), of("EUR", 5), of("CZK", 0.2)])).toEqual([["CZK", 0.3], ["EUR", 5]]);
    // Lines that cancel out are nothing, not -0 or a residue (CU30-1435).
    const cancelled = totalsByCurrency([of("CZK", 0.3), of("CZK", -0.1), of("CZK", -0.2)]);
    expect(cancelled.map(([, sum]) => money(sum))).toEqual(["0.00"]);
    expect(cancelled[0]?.[1]).toBeCloseTo(0, 15);
  });
});

describe("customsInvoiceDocument", () => {
  it("holds the saved lines with anything filled in, a missing value as 0 and counted", () => {
    const doc = customsInvoiceDocument(saved({ lines: [line(), line({ category: " ", value: null }), line({ category: "VAT", value: null }), line({ category: "", value: "0.00" })] }));
    expect(doc.lines.map((l) => [l.category, l.value])).toEqual([["Duty", 100], ["VAT", 0], ["", 0]]);
    expect(doc.withoutValue).toBe(1);
  });

  it("takes an answer of an older API, without the other shipments", () => {
    expect(customsInvoiceDocument({ lines: [], issuedInvoiceNumber: "" } as never).numberAlsoOn).toEqual([]);
  });
});

describe("sameDocument", () => {
  const doc = customsInvoiceDocument(saved());
  it("sees another amount, currency, category, number or line", () => {
    expect(sameDocument(doc, customsInvoiceDocument(saved()))).toBe(true);
    for (const other of [{ lines: [line({ value: "120.00" })] }, { lines: [line({ currency: "EUR" })] }, { lines: [line({ category: "VAT" })] }, { lines: [] }, { issuedInvoiceNumber: "FV-2" }]) {
      expect(sameDocument(doc, customsInvoiceDocument(saved(other)))).toBe(false);
    }
  });

  it("sees another value of anything the shipment puts on it, and nothing else of the shipment", () => {
    for (const field of Object.keys(SHIPMENT)) {
      expect(sameDocument(doc, customsInvoiceDocument(saved(), { [field]: "another" })), field).toBe(false);
    }
    expect(sameDocument(doc, customsInvoiceDocument(saved(), { status: "Billing", principalParty: null }))).toBe(true);
  });
});

describe("invoiceWarnings", () => {
  it("says nothing of a complete invoice", () => {
    expect(invoiceWarnings(customsInvoiceDocument(saved()))).toEqual([]);
  });

  it("names what is missing, and the other shipments with the number", () => {
    expect(invoiceWarnings(customsInvoiceDocument(saved({ lines: [], issuedInvoiceNumber: " " }), { customer: "" }))).toEqual([
      "There is no Issued Invoice Number.",
      "There is no customer to bill.",
      "There are no lines.",
    ]);
    expect(invoiceWarnings(customsInvoiceDocument(saved({ lines: [line({ value: null })], numberAlsoOn: ["CZ1", "CZ2"] }), { customer: "", principalParty: "Beta" }))).toEqual([
      "1 line has no value and will be printed as 0.00.",
      "This number is also written on CZ1, CZ2.",
    ]);
  });
});
