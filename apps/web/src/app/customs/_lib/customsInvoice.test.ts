import { describe, expect, it } from "vitest";
import { customsInvoiceDocument as documentOf, customsTotal, invoiceWarnings, rateNote, rateText, sameDocument } from "./customsInvoice";

const line = (over = {}) => ({ id: "l1", shipmentId: "s1", category: "Duty", currency: "CZK", value: "100.00" as string | null, sortOrder: 0, ...over });
const SHIPMENT = {
  jobNumber: "CZ1", customer: "Alfa", principalParty: "", customerReference: "PO 1", tradeDirection: "Import", pol: "DEHAM", pod: "CZPRG",
  customsProcedure: "40", mrn: "26CZ1", containerNumber: "MSCU1", houseBolNumber: "HBL1",
};
const customsInvoiceDocument = (invoicing: Parameters<typeof documentOf>[0], shipment: object = {}) =>
  documentOf(invoicing, { ...SHIPMENT, ...shipment } as unknown as Parameters<typeof documentOf>[1]);
const conversion = (over = {}) => ({
  currency: "CZK", rates: [{ currency: "CZK", czk: 1 }, { currency: "EUR", czk: 25 }, { currency: "USD", czk: 20 }], rateDate: "2026-12-23", roePct: 100, kept: false, problem: "", warning: "", ...over,
});
const saved = (over = {}) => ({ lines: [line()], issuedInvoiceNumber: "FV-1", numberAlsoOn: [], conversion: conversion(), ...over });

describe("customsTotal", () => {
  const of = (currency: string, value: number) => ({ category: "", currency, value });

  it("is one amount in the invoice's currency, however many currencies the lines are in", () => {
    const lines = [of("CZK", 15000), of("EUR", 200), of("USD", 10)];
    expect(customsTotal(lines, conversion())).toMatchObject({ currency: "CZK", amount: 20200, converted: true, rateDate: "2026-12-23", lines: [{ rate: 1, net: 15000 }, { rate: 25, net: 5000 }, { rate: 20, net: 200 }] });
    expect(customsTotal(lines, conversion({ currency: "EUR" }))).toMatchObject({ currency: "EUR", amount: 808, lines: [{ rate: 0.04, net: 600 }, { rate: 1, net: 200 }, { rate: 0.8, net: 8 }] });
  });

  it("puts the ROE % on converted lines only, as a customer invoice does", () => {
    expect(customsTotal([of("CZK", 15000), of("EUR", 200)], conversion({ roePct: 102 }))).toMatchObject({ amount: 20100, lines: [{ rate: 1, net: 15000 }, { rate: 25.5, net: 5100 }] });
  });

  it("is the sum of the rounded lines, to the cent", () => {
    expect(customsTotal([of("EUR", 0.33), of("EUR", 0.33)], conversion({ rates: [{ currency: "CZK", czk: 1 }, { currency: "EUR", czk: 24.115 }] })).amount).toBe(15.92);
    // Lines that cancel out are nothing, not -0 or a residue (CU30-1435).
    expect(customsTotal([of("CZK", 0.3), of("CZK", -0.1), of("CZK", -0.2)], conversion()).amount).toBeCloseTo(0, 15);
  });

  it("needs no rate while every line is in the invoice's currency, or of 0", () => {
    const down = conversion({ currency: "EUR", rates: [], rateDate: null, problem: "The exchange rates could not be read just now", warning: "early" });
    expect(customsTotal([of("EUR", 5), of("USD", 0)], down)).toMatchObject({ currency: "EUR", amount: 5, converted: false, problem: "", warning: "", rateDate: null });
  });

  it("is not known, rather than short, when a line can't be converted", () => {
    expect(customsTotal([of("CZK", 5), of("GBP", 5)], conversion())).toMatchObject({ amount: null, lines: [], problem: "There is no ČNB rate for GBP" });
    expect(customsTotal([of("CZK", 5), of("EUR", 5)], conversion({ rates: [], problem: "Down" }))).toMatchObject({ amount: null, problem: "Down" });
    // An older API: no rates at all.
    expect(customsTotal([of("EUR", 5)], undefined)).toMatchObject({ currency: "EUR", amount: 5 });
    expect(customsTotal([of("EUR", 5), of("CZK", 5)], undefined).amount).toBeNull();
  });

  it("says the rate it used, with the ROE %, and nothing when it used none", () => {
    const note = (roePct: number) => rateNote(customsTotal([of("EUR", 5)], conversion({ roePct })));
    expect(note(100)).toBe("Items in other currencies converted at the ČNB rate of 23.12.2026");
    expect(note(102.5)).toBe("Items in other currencies converted at the ČNB rate of 23.12.2026 + 2.5 %");
    expect(rateNote(customsTotal([of("CZK", 5)], conversion()))).toBe("");
    expect([25, 24.735, 24.61245, 0.04, 0.041234, 0].map(rateText)).toEqual(["25.000", "24.735", "24.61245", "0.040", "0.041234", "—"]);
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
    for (const other of [{ lines: [line({ value: "120.00" })] }, { lines: [line({ currency: "EUR" })] }, { lines: [line({ category: "VAT" })] }, { lines: [] }, { issuedInvoiceNumber: "FV-2" }, { conversion: conversion({ currency: "EUR" }) }]) {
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

  it("says why there is no total, and when another day's rate stands in", () => {
    const eur = [line(), line({ currency: "EUR" })];
    expect(invoiceWarnings(customsInvoiceDocument(saved({ lines: eur, conversion: conversion({ rates: [], problem: "Down" }) })))).toEqual(["There is no total, so it can't be printed. Down."]);
    expect(invoiceWarnings(customsInvoiceDocument(saved({ lines: eur, conversion: conversion({ warning: "Early." }) })))).toEqual(["Early."]);
    expect(invoiceWarnings(customsInvoiceDocument(saved({ conversion: conversion({ warning: "Early." }) })))).toEqual([]);
  });
});
