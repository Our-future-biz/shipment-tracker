import { describe, expect, it } from "vitest";
import {
  addDays,
  calculateInvoice,
  creditLines,
  creditTotals,
  qtyOrOne,
  defaultDuzp,
  defaultVatCode,
  dueDays,
  effectiveVatCode,
  legalTextOf,
  outsideEuVat,
  transportDirection,
  isIsoDate,
  parseShipmentDate,
  round2,
  summarise,
  type SellingRowInput,
} from "../lib/invoiceCalc";

const rates = { CZK: 1, EUR: 25, USD: 22 };

const row = (over: Partial<SellingRowInput>): SellingRowInput => ({
  id: "r",
  category: "Ocean freight",
  qty: "1.00",
  amount: null,
  currency: "CZK",
  invoice: true,
  vatCode: null,
  ...over,
});

describe("round2", () => {
  it("rounds half away from zero without binary noise", () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(0.1 + 0.2)).toBe(0.3);
  });
});

describe("VAT codes", () => {
  it("defaults to §69 for international shipments, 21 % otherwise", () => {
    expect(defaultVatCode("Import")).toBe("Z69");
    expect(defaultVatCode("export")).toBe("Z69");
    expect(defaultVatCode("Domestic")).toBe("S21");
    expect(defaultVatCode("")).toBe("S21");
  });

  it("uses the chosen code, but never charges VAT for a non-payer", () => {
    expect(effectiveVatCode("RC", "Import", true)).toBe("RC");
    expect(effectiveVatCode(null, "Import", true)).toBe("Z69");
    expect(effectiveVatCode("bogus", "Domestic", true)).toBe("S21");
    expect(effectiveVatCode("S21", "Domestic", false)).toBe("NP");
    // NP is only for non-payers
    expect(effectiveVatCode("NP", "Domestic", true)).toBe("S21");
  });

  it("defaults by the customer's country: outside the EU no Czech VAT, the EU with a VAT number reverse charge", () => {
    // A Japanese customer of an export job: outside the scope of Czech VAT, not §69 and never 21 %.
    expect(defaultVatCode("Export", { country: "JP", dic: "" })).toBe("OUT");
    expect(defaultVatCode("", { country: "jp", dic: "" })).toBe("OUT");
    expect(defaultVatCode("Domestic", { country: "US", dic: "12-3456789" })).toBe("OUT");
    // Elsewhere in the EU: reverse charge with a VAT number; without one, as a Czech customer.
    expect(defaultVatCode("Import", { country: "DE", dic: "DE123456789" })).toBe("RC");
    expect(defaultVatCode("Domestic", { country: "SK", dic: "SK2020123456" })).toBe("RC");
    expect(defaultVatCode("Export", { country: "DE", dic: "" })).toBe("Z69");
    expect(defaultVatCode("Domestic", { country: "DE", dic: " " })).toBe("S21");
    // A Czech customer, or one whose country is not known: by the job, as before.
    expect(defaultVatCode("Export", { country: "CZ", dic: "CZ27082440" })).toBe("Z69");
    expect(defaultVatCode("Domestic", { country: "CZ", dic: "CZ27082440" })).toBe("S21");
    expect(defaultVatCode("Import", { country: "", dic: "" })).toBe("Z69");
    expect(defaultVatCode("Domestic", null)).toBe("S21");
  });

  it("counts Monaco as the EU (France), and words OUT by the customer's seat", () => {
    expect(defaultVatCode("Export", { country: "MC", dic: "FR12345678901" })).toBe("RC");
    expect(outsideEuVat("MC")).toBe(false);
    expect(outsideEuVat("JP")).toBe(true);
    expect(outsideEuVat("")).toBe(false);
    expect(legalTextOf("OUT", "JP")).toMatch(/§9 odst. 1 ZDPH/);
    expect(legalTextOf("OUT", "CZ")).toMatch(/přefakturace/);
    expect(legalTextOf("Z69", "JP")).toMatch(/§69/);
  });

  it("lets a code picked on the line win over the customer's default", () => {
    expect(effectiveVatCode("S21", "Export", true, { country: "JP", dic: "" })).toBe("S21");
    expect(effectiveVatCode(null, "Export", true, { country: "JP", dic: "" })).toBe("OUT");
    expect(effectiveVatCode(null, "Export", false, { country: "JP", dic: "" })).toBe("NP");
  });
});

describe("dates", () => {
  it("parses ISO and grid dates", () => {
    expect(parseShipmentDate("2026-10-02")).toBe("2026-10-02");
    expect(parseShipmentDate("10/02/26")).toBe("2026-10-02");
    expect(parseShipmentDate("4/9/2026")).toBe("2026-04-09");
    expect(parseShipmentDate("")).toBe("");
    expect(parseShipmentDate(null)).toBe("");
  });

  it("defaults DUZP to the tax date: ATA for imports, ATD for exports", () => {
    const s = { estimatedArrival: "10/20/26", estimatedDeparture: "10/01/26", actualArrival: "2026-10-19", actualDeparture: "2026-10-02" };
    expect(defaultDuzp({ ...s, tradeDirection: "Import" }, "2026-10-13")).toBe("2026-10-19");
    expect(defaultDuzp({ ...s, tradeDirection: "Export" }, "2026-10-13")).toBe("2026-10-02");
  });

  it("defaults DUZP to ETA for imports, ETD for exports until ATA / ATD is known, else today", () => {
    const s = { estimatedArrival: "10/20/26", estimatedDeparture: "10/01/26" };
    expect(defaultDuzp({ ...s, tradeDirection: "Import" }, "2026-10-13")).toBe("2026-10-20");
    expect(defaultDuzp({ ...s, tradeDirection: "Export" }, "2026-10-13")).toBe("2026-10-01");
    expect(defaultDuzp({ estimatedArrival: null, estimatedDeparture: null, tradeDirection: "Import" }, "2026-10-13")).toBe("2026-10-13");
  });

  it("dates Domestic and Road Department jobs by the delivery: actual, else planned, else today (C5)", () => {
    const road = { tradeDirection: "Domestic", estimatedArrival: null, estimatedDeparture: null, actualArrival: null, actualDeparture: null };
    expect(defaultDuzp({ ...road, actualDeliveryDate: "2026-10-09", plannedDeliveryDate: "2026-10-08" }, "2026-10-13")).toBe("2026-10-09");
    expect(defaultDuzp({ ...road, actualDeliveryDate: null, plannedDeliveryDate: "2026-10-08" }, "2026-10-13")).toBe("2026-10-08");
    expect(defaultDuzp({ ...road, actualDeliveryDate: null, plannedDeliveryDate: null }, "2026-10-13")).toBe("2026-10-13");
    // A Road Department job on an Import direction is dated by its delivery too, not its ETA.
    expect(defaultDuzp({ ...road, tradeDirection: "Import", department: "Road Department", estimatedArrival: "10/20/26", plannedDeliveryDate: "2026-10-08" }, "2026-10-13")).toBe("2026-10-08");
    // Any other department's import keeps the arrival rule.
    expect(defaultDuzp({ ...road, tradeDirection: "Import", department: "Sea Department", estimatedArrival: "10/20/26", plannedDeliveryDate: "2026-10-08" }, "2026-10-13")).toBe("2026-10-20");
  });

  it("reads payment terms", () => {
    expect(dueDays("14 days", 30)).toBe(14);
    expect(dueDays("30 days", 14)).toBe(30);
    expect(dueDays("PREPAYMENT", 14)).toBe(0);
    expect(dueDays("Prepayment", 14)).toBe(0);
    expect(dueDays("net 30", 14)).toBe(30);
    expect(dueDays("45", 14)).toBe(45);
    // Not a number of days: the default, never the first figure in the text.
    for (const terms of ["2/10 net 30", "30 days EOM", "1000 days", "1.5 days"]) expect(dueDays(terms, 14), terms).toBe(14);
    expect(dueDays("", 14)).toBe(14);
    expect(dueDays(null, 21)).toBe(21);
  });

  it("adds days across month ends and validates ISO dates", () => {
    expect(addDays("2026-10-20", 14)).toBe("2026-11-03");
    expect(addDays("2026-12-25", 7)).toBe("2027-01-01");
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("13.10.2026")).toBe(false);
  });
});

describe("calculateInvoice", () => {
  it("adds the ROE % only to lines in another currency than the invoice", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "1000.00", currency: "EUR" }), row({ id: "b", category: "THC Destination", amount: "4999.50" })],
      currency: "CZK",
      rates,
      roePct: 102,
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(c.lines.map((l) => [l.net, l.fxRate])).toEqual([[25500, 25.5], [4999.5, 1]]);
  });

  it("keeps the CZK tax amounts at the raw ČNB rate whatever the ROE %", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "1000.00", currency: "EUR", vatCode: "S21" })],
      currency: "EUR",
      rates,
      roePct: 102,
      tradeDirection: "Domestic",
      vatPayer: true,
    });
    // same currency: no buffer on the line; CZK recap at 25 (ČNB), never 25.5
    expect(c).toMatchObject({ net: 1000, fxRate: 25, netCzk: 25000, vatCzk: 5250 });
  });

  it("converts every row by its own currency and leaves unticked rows out", () => {
    const c = calculateInvoice({
      rows: [
        row({ id: "a", amount: "1000.00", currency: "EUR" }),
        row({ id: "b", category: "THC Destination", amount: "4999.50" }),
        row({ id: "c", amount: "999.00", invoice: false }),
      ],
      currency: "CZK",
      rates,
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(c.lines.map((l) => [l.description, l.net, l.vatCode])).toEqual([
      ["Ocean freight (OF / BAS)", 25000, "Z69"],
      ["THC Destination", 4999.5, "Z69"],
    ]);
    expect(c).toMatchObject({ net: 29999.5, vat: 0, gross: 29999.5, grossCzk: 29999.5, fxRate: 1, missingCurrencies: [] });
  });

  it("calculates VAT per rate and shows it in CZK for a EUR invoice", () => {
    const c = calculateInvoice({
      rows: [
        row({ id: "a", amount: "1000.00", currency: "EUR", vatCode: "Z69" }),
        row({ id: "b", category: "Customs clearance", amount: "2500.00", currency: "CZK", vatCode: "S21" }),
      ],
      currency: "EUR",
      rates,
      tradeDirection: "Import",
      vatPayer: true,
    });
    // 2500 CZK = 100 EUR, VAT 21 % = 21 EUR; in CZK base 2500, VAT 525
    expect(c.vatSummary).toEqual([
      { vatCode: "S21", vatRate: 21, base: 100, vat: 21, baseCzk: 2500, vatCzk: 525 },
      { vatCode: "Z69", vatRate: 0, base: 1000, vat: 0, baseCzk: 25000, vatCzk: 0 },
    ]);
    expect(c).toMatchObject({ net: 1100, vat: 21, gross: 1121, netCzk: 27500, vatCzk: 525, grossCzk: 28025, fxRate: 25 });
  });

  it("computes VAT from the base per rate, not per line (§37)", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "0.05", vatCode: "S21" }), row({ id: "b", amount: "0.05", vatCode: "S21" })],
      currency: "CZK",
      rates,
      tradeDirection: "Domestic",
      vatPayer: true,
    });
    // per line 0.05 * 21 % = 0.0105 -> 0.01 each (0.02), per base 0.10 * 21 % = 0.021 -> 0.02
    expect(c.vat).toBe(0.02);
  });

  it("prints the Invoice text on the line, the category when it is empty", () => {
    const c = calculateInvoice({
      rows: [
        row({ id: "a", amount: "1500.00", invoiceText: "Rail freight Hamburg → Prague, 1x40HC" }),
        row({ id: "b", category: "Delivery", amount: "500.00", invoiceText: "   " }),
      ],
      currency: "CZK",
      rates,
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(c.lines.map((l) => l.description)).toEqual(["Rail freight Hamburg → Prague, 1x40HC", "Delivery"]);
  });

  it("prints the row's Description when the line has no text of its own, the category when both are empty", () => {
    const c = calculateInvoice({
      rows: [
        row({ id: "a", category: "Delivery", amount: "100.00", invoiceText: "", description: "Abrakadabra" }),
        row({ id: "b", category: "Delivery", amount: "100.00", invoiceText: "Own text", description: "Abrakadabra" }),
        row({ id: "c", category: "Delivery", amount: "100.00", invoiceText: "", description: "  " }),
      ],
      currency: "CZK",
      rates,
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(c.lines.map((l) => l.description)).toEqual(["Abrakadabra", "Own text", "Delivery"]);
  });

  it("multiplies by quantity, keeps discounts and skips zero lines", () => {
    const c = calculateInvoice({
      rows: [
        row({ id: "a", amount: "1250.50", qty: "2.00" }),
        row({ id: "b", category: "Discount", amount: "-150.00" }),
        row({ id: "c", amount: "0.00" }),
        row({ id: "d", amount: null }),
      ],
      currency: "CZK",
      rates,
      tradeDirection: "Domestic",
      vatPayer: true,
    });
    expect(c.lines.map((l) => l.net)).toEqual([2501, -150]);
    expect(c.net).toBe(2351);
    expect(c.vat).toBe(493.71);
  });

  it("reports currencies without a rate instead of converting at 1", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "100.00", currency: "GBP" }), row({ id: "b", amount: "50.00" })],
      currency: "CZK",
      rates,
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(c.missingCurrencies).toEqual(["GBP"]);
    expect(c.net).toBe(50);
  });

  it("charges no VAT when the issuer is not a VAT payer", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "1000.00", vatCode: "S21" })],
      currency: "CZK",
      rates,
      tradeDirection: "Domestic",
      vatPayer: false,
    });
    expect(c.lines[0]!.vatCode).toBe("NP");
    expect(c.vat).toBe(0);
  });
});

describe("Greece, directions and rows without a value", () => {
  it("reads EL as Greece, in the EU", () => {
    expect(outsideEuVat("EL")).toBe(false);
    expect(defaultVatCode("Import", { country: "el", dic: "EL123456789" })).toBe(defaultVatCode("Import", { country: "GR", dic: "EL123456789" }));
  });

  it("reads the direction of a job the same way for the VAT code and the DUZP", () => {
    expect(transportDirection("Export (re)")).toBe("export");
    expect(transportDirection("Import")).toBe("import");
    expect(transportDirection("Domestic")).toBeNull();
  });

  it("leaves a row without a value out before asking for its rate, and lists the ones that round to 0.00", () => {
    const c = calculateInvoice({
      rows: [row({ id: "a", amount: "100.00" }), row({ id: "b", amount: "0.00", currency: "XAF" }), row({ id: "c", amount: "0.01", qty: "0.01" })],
      currency: "CZK", rates: { CZK: 1 }, roePct: 100, tradeDirection: "Import", vatPayer: true, customer: null,
    });
    expect(c.missingCurrencies).toEqual([]);
    expect(c.lines).toHaveLength(1);
    expect(c.zeroRows.map((z) => z.id)).toEqual(["c"]);
  });
});

describe("credit notes", () => {
  it("negates the lines and every total", () => {
    const original = calculateInvoice({
      rows: [row({ id: "a", amount: "1000.00", currency: "EUR", vatCode: "S21" })],
      currency: "EUR",
      rates,
      tradeDirection: "Domestic",
      vatPayer: true,
    });
    const lines = creditLines(original.lines);
    const credit = summarise(lines, original.fxRate);
    expect(lines[0]).toMatchObject({ qty: -1, net: -1000 });
    expect(credit).toMatchObject({ net: -1000, vat: -210, gross: -1210, netCzk: -25000, vatCzk: -5250, grossCzk: -30250 });
  });
});

describe("qtyOrOne", () => {
  it("reads a blank quantity as 1 but keeps a typed 0", () => {
    expect(qtyOrOne(null)).toBe(1);
    expect(qtyOrOne("")).toBe(1);
    expect(qtyOrOne("  ")).toBe(1);
    expect(qtyOrOne("0")).toBe(0);
    expect(qtyOrOne("0.00")).toBe(0);
    expect(qtyOrOne("2.50")).toBe(2.5);
  });

  it("leaves a row with quantity 0 off the invoice instead of billing one unit", () => {
    const calc = calculateInvoice({
      rows: [
        { id: "a", category: "Freight", qty: "0", amount: "100", currency: "CZK", invoice: true, vatCode: null },
        { id: "b", category: "THC", qty: null, amount: "50", currency: "CZK", invoice: true, vatCode: null },
      ],
      currency: "CZK",
      rates: { CZK: 1 },
      tradeDirection: "Import",
      vatPayer: true,
    });
    expect(calc.lines.map((l) => l.sourceSellingCostId)).toEqual(["b"]);
    expect(calc.net).toBe(50);
  });
});

describe("creditTotals", () => {
  it("negates the invoice's own stored totals and VAT recap, so the credit note cancels it exactly", () => {
    const t = creditTotals({
      net: "1000.01", vat: "210.00", gross: "1210.01", netCzk: "25034.27", vatCzk: "5257.20", grossCzk: "30291.47",
      vatSummary: [{ vatCode: "S21", vatRate: 21, base: 1000.01, vat: 210, baseCzk: 25034.27, vatCzk: 5257.2 }],
    });
    expect(t).toEqual({
      net: -1000.01, vat: -210, gross: -1210.01, netCzk: -25034.27, vatCzk: -5257.2, grossCzk: -30291.47,
      vatSummary: [{ vatCode: "S21", vatRate: 21, base: -1000.01, vat: -210, baseCzk: -25034.27, vatCzk: -5257.2 }],
    });
  });
});
