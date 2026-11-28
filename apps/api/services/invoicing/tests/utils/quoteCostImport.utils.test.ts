import { describe, expect, it } from "vitest";
import { quoteFixedChanged, quoteLinesToCostRows } from "../../utils/quoteCostImport.utils";

// The quote of the audit: three buying lines in three currencies, two selling lines.
const QUOTE = {
  reference: "QCZ20261010001",
  customerName: "ITTEC s.r.o.",
  currency: "USD",
  buyingLines: [
    { type: "Ocean freight", description: "Shanghai - Hamburg, 1x40HC", supplier: "Maersk", currency: "USD", amount: 2000 },
    { type: "THC Destination", description: "", supplier: "Metrans", currency: "CZK", amount: 3500 },
    { type: "Handling", description: "Terminal handling", supplier: "", currency: "EUR", amount: 80 },
  ],
  sellingLines: [
    { type: "Ocean freight", description: "All-in rate", currency: "USD", amount: 2400 },
    { type: "Handling", description: "", currency: "EUR", amount: 120.5 },
  ],
};

const buying = (lines: unknown, quote: Record<string, unknown> = {}) => quoteLinesToCostRows({ ...quote, buyingLines: lines }).buying;
const selling = (lines: unknown, quote: Record<string, unknown> = {}) => quoteLinesToCostRows({ ...quote, sellingLines: lines }).selling;

describe("quoteLinesToCostRows", () => {
  it("makes one buying row per buying line, in the quote's order: type, description, supplier, and the amount as the estimate", () => {
    expect(quoteLinesToCostRows(QUOTE).buying).toEqual([
      {
        category: "ocean_freight",
        description: "Shanghai - Hamburg, 1x40HC",
        vendor: "Maersk",
        supplierCustomerId: null,
        estQty: "1",
        estAmount: "2000.00",
        estCurrency: "USD",
        realQty: "1",
        realCurrency: "USD",
        sourceQuoteTrucking: false,
        unit: "",
      },
      { category: "thc_destination", description: "", vendor: "Metrans", supplierCustomerId: null, estQty: "1", estAmount: "3500.00", estCurrency: "CZK", realQty: "1", realCurrency: "CZK", unit: "", sourceQuoteTrucking: false },
      { category: "handling", description: "Terminal handling", vendor: "", supplierCustomerId: null, estQty: "1", estAmount: "80.00", estCurrency: "EUR", realQty: "1", realCurrency: "EUR", unit: "", sourceQuoteTrucking: false },
    ]);
  });

  it("carries the supplier picked on a line to its row, only as a company id and only with its name", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const rows = buying([
      { type: "Ocean freight", supplier: "Maersk A/S", supplierCustomerId: id, amount: 100, currency: "EUR" },
      { type: "Handling", supplier: "Typed only", amount: 50, currency: "EUR" },
      { type: "Handling", supplier: "Bad id", supplierCustomerId: "not-an-id", amount: 10, currency: "EUR" },
      { type: "Handling", supplier: "", supplierCustomerId: id, description: "no name", amount: 10, currency: "EUR" },
    ]);
    expect(rows.map((r) => [r.vendor, r.supplierCustomerId])).toEqual([
      ["Maersk A/S", id],
      ["Typed only", null],
      ["Bad id", null],
      ["", null],
    ]);
  });

  it("makes one selling row per selling line, ticked for invoicing, with no invoice text of its own", () => {
    expect(quoteLinesToCostRows(QUOTE).selling).toEqual([
      { category: "ocean_freight", description: "All-in rate", customer: "", qty: "1", amount: "2400.00", currency: "USD", invoice: true, sourceQuoteTrucking: false },
      { category: "handling", description: "", customer: "", qty: "1", amount: "120.50", currency: "EUR", invoice: true, sourceQuoteTrucking: false },
    ]);
  });

  it("keeps every line a row of its own: two lines of one type, or of two currencies, are never added together", () => {
    const rows = buying([
      { type: "Ocean freight", currency: "USD", amount: 2000 },
      { type: "Ocean freight", currency: "USD", amount: 150 },
      { type: "Ocean freight", currency: "EUR", amount: 300 },
    ]);
    expect(rows.map((row) => [row.category, row.estAmount, row.estCurrency, row.realCurrency])).toEqual([
      ["ocean_freight", "2000.00", "USD", "USD"],
      ["ocean_freight", "150.00", "USD", "USD"],
      ["ocean_freight", "300.00", "EUR", "EUR"],
    ]);
  });

  it("reads an amount that was typed as text, decimal comma included", () => {
    const amounts = (values: unknown[]) => buying(values.map((amount) => ({ type: "Handling", description: "x", amount }))).map((row) => row.estAmount);
    expect(amounts(["1250,50", "1250.50", " 1 250,5 ", "1,250", "1,250.75", "1.250,75", "0,125", "-80", 99.999])).toEqual([
      "1250.50",
      "1250.50",
      "1250.50",
      "1250.00",
      "1250.75",
      "1250.75",
      "0.13",
      "-80.00",
      "100.00",
    ]);
  });

  it("leaves the amount open when the line holds none the column can take, and keeps the line for what it says", () => {
    const rows = buying([
      { type: "Customs clearance", description: "at cost", amount: "abc" },
      { type: "Insurance", description: "on request", amount: null },
      { type: "Storage", description: "per day" },
      { type: "Other", description: "too large", amount: 1e12 },
      { type: "Other", description: "too large once rounded", amount: 999999999999.999 },
      { type: "Other", description: "not a number", amount: Number.NaN },
      { type: "Other", description: "largest", amount: 999999999999.99 },
      { type: "Delivery", description: "free of charge", amount: 0 },
    ]);
    expect(rows.map((row) => row.estAmount)).toEqual([null, null, null, null, null, null, "999999999999.99", "0.00"]);
  });

  it("puts a line without a currency in the quote's currency - EUR when the quote stores none", () => {
    const lines = [{ type: "Handling", amount: 80 }, { type: "Handling", amount: 80, currency: "" }, { type: "Handling", amount: 80, currency: 7 }, { type: "Handling", amount: 80, currency: "CZK" }];
    expect(buying(lines, { currency: "USD" }).map((row) => row.estCurrency)).toEqual(["USD", "USD", "USD", "CZK"]);
    expect(buying(lines).map((row) => row.realCurrency)).toEqual(["EUR", "EUR", "EUR", "CZK"]);
    expect(selling(lines, { currency: "  " }).map((row) => row.currency)).toEqual(["EUR", "EUR", "EUR", "CZK"]);
  });

  it("skips a line nobody filled in: no amount, no description, no supplier", () => {
    const rows = buying([
      // What "Add line" puts into the editor.
      { type: "Ocean freight", description: "", supplier: "", currency: "EUR", amount: 0 },
      { type: "Ocean freight", description: "   ", supplier: " ", currency: "EUR", amount: "" },
      { type: "Handling", description: "", supplier: "", currency: "EUR", amount: 80 },
      { type: "Other", description: "", supplier: "DHL", currency: "EUR", amount: 0 },
      {},
    ]);
    expect(rows.map((row) => [row.category, row.vendor, row.estAmount])).toEqual([
      ["handling", "", "80.00"],
      ["other", "DHL", "0.00"],
    ]);
  });

  it("skips what is not a line, and reads lines that are not a list as none", () => {
    expect(buying([null, 5, "Ocean freight", ["Handling", 80], { type: "Handling", amount: 80 }])).toHaveLength(1);
    for (const lines of [undefined, null, "abc", 42, { type: "Handling", amount: 80 }]) {
      expect(quoteLinesToCostRows({ buyingLines: lines, sellingLines: lines })).toEqual({ buying: [], selling: [] });
    }
  });

  it("gives no rows for a document that is not an object", () => {
    for (const data of [undefined, null, "abc", 42, [QUOTE]]) {
      expect(quoteLinesToCostRows(data)).toEqual({ buying: [], selling: [] });
    }
  });

  it("takes text as text only, trimmed: a type, supplier or customer of another kind is empty", () => {
    expect(buying([{ type: 5, description: [" x "], supplier: { name: "Maersk" }, amount: 80 }])).toEqual([
      { category: "", description: "", vendor: "", supplierCustomerId: null, estQty: "1", estAmount: "80.00", estCurrency: "EUR", realQty: "1", realCurrency: "EUR", unit: "", sourceQuoteTrucking: false },
    ]);
    expect(selling([{ type: " Handling ", description: " per container ", amount: 80 }], { customerName: 42 })).toEqual([
      { category: "handling", description: "per container", customer: "", qty: "1", amount: "80.00", currency: "EUR", invoice: true, sourceQuoteTrucking: false },
    ]);
    // The customer's name is not the line's invoice text: the line prints its category.
    expect(selling([{ type: "Handling", amount: 80 }], { customerName: " ITTEC s.r.o. " })[0]?.customer).toBe("");
  });

  it("stores the charge code: the line's own, else its type read as a label; text of no code stays as typed", () => {
    const rows = buying([
      { type: "Road freight", chargeCode: "road_freight", amount: 80 },
      { type: "Road freight", amount: 80 },
      { type: "Others", amount: 80 },
      { type: "Courier", amount: 80 },
    ]);
    expect(rows.map((row) => row.category)).toEqual(["road_freight", "road_freight", "other", "Courier"]);
  });

  it("copies a line priced per unit as its quantity, unit and unit price; a quantity without a unit price is one charge", () => {
    const lines = [
      { type: "Road freight", qty: 420, unit: "km", unitPrice: 1.15, amount: 483 },
      { type: "Road freight", qty: "2,5", unit: "pallet", unitPrice: "40", amount: 100 },
      { type: "Road freight", qty: 3, unit: "pallet", amount: 120 },
      { type: "Road freight", qty: 0, unitPrice: 10, amount: 120 },
    ];
    expect(buying(lines).map((row) => [row.estQty, row.estAmount, row.realQty, row.unit])).toEqual([
      ["420.00", "1.15", "420.00", "km"],
      ["2.50", "40.00", "2.50", "pallet"],
      ["1", "120.00", "1", "pallet"],
      ["1", "120.00", "1", ""],
    ]);
    expect(selling(lines).map((row) => [row.qty, row.amount])).toEqual([
      ["420.00", "1.15"],
      ["2.50", "40.00"],
      ["1", "120.00"],
      ["1", "120.00"],
    ]);
  });

  it("copies a percentage line as one charge: 12.5 % of 20 800 stays 2 600, never 0.13 × 20 800", () => {
    const lines = [{ type: "Road freight", description: "Fuel surcharge 12.5 %", qty: 20800, unit: "%", unitPrice: 0.125, amount: 2600 }];
    expect(buying(lines).map((row) => [row.estQty, row.estAmount])).toEqual([["1", "2600.00"]]);
    expect(selling(lines).map((row) => [row.qty, row.amount])).toEqual([["1", "2600.00"]]);
  });

  // User Council S1, owner answer Q10 (20 Nov 2026): the job gets the kilos, not quantity 1.
  it("copies an air line priced per chargeable kg as its kilos and its rate per kg", () => {
    const perKg = (unitPrice: number, amount: number, qty = 640) => ({ type: "Air freight", description: "PRG → ORD", basis: "kg", value: qty, qty, unit: "chargeable kg", unitPrice, amount, currency: "EUR" });
    // The quote counts the chargeable weight to 0.1 kg, as the job does (web lib/chargeBasis chargeableKg).
    const lines = [perKg(1.65, 1056), perKg(2.1, 1345.47, 640.7)];
    expect(buying(lines).map((row) => [row.estQty, row.estAmount, row.realQty, row.unit])).toEqual([
      ["640.00", "1.65", "640.00", "chargeable kg"],
      ["640.70", "2.10", "640.70", "chargeable kg"],
    ]);
    expect(selling([perKg(2.1, 1344)]).map((row) => [row.qty, row.amount])).toEqual([["640.00", "2.10"]]);
  });

  it("copies one side without the other", () => {
    expect(quoteLinesToCostRows({ buyingLines: QUOTE.buyingLines })).toMatchObject({ buying: [{}, {}, {}], selling: [] });
    expect(quoteLinesToCostRows({ sellingLines: QUOTE.sellingLines })).toMatchObject({ buying: [], selling: [{}, {}] });
  });
});

describe("quoteFixedChanged", () => {
  const row = { category: "ocean_freight", description: "Ocean freight", estQty: "1.00", estAmount: "150.00", estCurrency: "EUR", unit: "" };

  it("is no change when the row's own values come back, an amount however it is written", () => {
    expect(quoteFixedChanged(row, { category: "ocean_freight", description: "Ocean freight", estQty: "1", estAmount: "150", estCurrency: "EUR", unit: "" })).toEqual([]);
  });

  it("leaves the vendor, the real cost and fields not sent alone", () => {
    expect(quoteFixedChanged(row, { vendor: "Maersk", realAmount: "160", realCurrency: "USD", invoiceNumber: "F1" })).toEqual([]);
  });

  it("names every quote field given another value", () => {
    expect(quoteFixedChanged(row, { estAmount: "140", estCurrency: "USD", description: "Freight" })).toEqual(["description", "estAmount", "estCurrency"]);
    expect(quoteFixedChanged(row, { estAmount: null })).toEqual(["estAmount"]);
    expect(quoteFixedChanged({ ...row, estAmount: null }, { estAmount: null })).toEqual([]);
  });
});
