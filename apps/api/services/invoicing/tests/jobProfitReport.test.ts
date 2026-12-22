import { describe, expect, it } from "vitest";
import { buildJobProfit, jobPeriod, type DocumentedRows, type MonthAverages, type ReportBuyRow, type ReportSellRow, type ReportShipment } from "../lib/jobProfitReport";

const ship = (over: Partial<ReportShipment>): ReportShipment => ({
  id: "s1", jobNumber: "J1", customer: "C", freightMode: "Sea", status: "active", tradeDirection: "Import",
  estimatedArrival: null, estimatedDeparture: null, actualArrival: null, actualDeparture: null, ...over,
});
const AVG: MonthAverages = new Map([
  ["2026-09", { EUR: 24.3, USD: 21.0 }],
  ["2026-10", { EUR: 24.4, USD: 21.8 }],
]);

const NO_DOCUMENTS: DocumentedRows = { billed: new Set(), credited: new Set() };

describe("jobPeriod", () => {
  it("uses ATA for imports and ATD for exports, else ETA / ETD provisionally", () => {
    expect(jobPeriod(ship({ actualArrival: "2026-10-12", estimatedArrival: "2026-09-30" }))).toEqual({ basis: "ata", date: "2026-10-12", provisional: false });
    expect(jobPeriod(ship({ tradeDirection: "Export", actualDeparture: "2026-09-29", actualArrival: "2026-10-20" }))).toEqual({ basis: "atd", date: "2026-09-29", provisional: false });
    expect(jobPeriod(ship({ estimatedArrival: "2026-10-20" }))).toEqual({ basis: "eta", date: "2026-10-20", provisional: true });
    expect(jobPeriod(ship({}))).toBeNull();
  });

  it("dates Domestic and Road Department jobs by the delivery, planned provisionally (C5)", () => {
    expect(jobPeriod(ship({ tradeDirection: "Domestic", actualDeliveryDate: "2026-10-09", plannedDeliveryDate: "2026-10-08" }))).toEqual({ basis: "delivery", date: "2026-10-09", provisional: false });
    expect(jobPeriod(ship({ tradeDirection: "Domestic", plannedDeliveryDate: "2026-10-08" }))).toEqual({ basis: "planned delivery", date: "2026-10-08", provisional: true });
    expect(jobPeriod(ship({ department: "Road Department", estimatedArrival: "2026-10-20", plannedDeliveryDate: "2026-10-08" }))).toEqual({ basis: "planned delivery", date: "2026-10-08", provisional: true });
    expect(jobPeriod(ship({ tradeDirection: "Domestic" }))).toBeNull();
  });
});

describe("buildJobProfit", () => {
  it("converts at the job month's average, real cost before estimate, invoiced selling only", () => {
    const { rows } = buildJobProfit(
      [ship({ actualArrival: "2026-10-12" })],
      [
        { shipmentId: "s1", estQty: null, estAmount: "900", estCurrency: "USD", realQty: null, realAmount: "1000", realCurrency: "USD" }, // real wins
        { shipmentId: "s1", estQty: "2", estAmount: "50", estCurrency: "EUR", realQty: null, realAmount: null, realCurrency: "CZK" }, // est 2 × 50
      ],
      [
        { id: "row", shipmentId: "s1", qty: null, amount: "1200", currency: "USD", invoice: true },
        { id: "row", shipmentId: "s1", qty: null, amount: "3000", currency: "CZK", invoice: true },
        { id: "row", shipmentId: "s1", qty: null, amount: "999", currency: "EUR", invoice: false }, // not invoiced
      ],
      NO_DOCUMENTS,
      AVG,
      "2026-01",
      "2026-12",
    );
    expect(rows[0]).toMatchObject({ month: "2026-10", provisional: false, costCzk: 21800 + 2440, revenueCzk: 26160 + 3000, profitCzk: 29160 - 24240 });
  });

  it("uses each month's own average and filters by period", () => {
    const { rows } = buildJobProfit(
      [ship({ id: "a", jobNumber: "A", actualArrival: "2026-09-15" }), ship({ id: "b", jobNumber: "B", actualArrival: "2026-10-15" }), ship({ id: "c", jobNumber: "C", actualArrival: "2026-08-15" })],
      [],
      [
        { id: "row", shipmentId: "a", qty: null, amount: "100", currency: "EUR", invoice: true },
        { id: "row", shipmentId: "b", qty: null, amount: "100", currency: "EUR", invoice: true },
      ],
      NO_DOCUMENTS,
      AVG,
      "2026-09",
      "2026-10",
    );
    expect(rows.map((r) => [r.jobNumber, r.revenueCzk])).toEqual([["B", 2440], ["A", 2430]]);
  });

  it("puts the jobs of one day in the order of their reference numbers, whatever their letters", () => {
    const { rows } = buildJobProfit(
      [
        ship({ id: "a", jobNumber: "CZROAD00000025", actualArrival: "2026-10-15" }),
        ship({ id: "b", jobNumber: "CZ00000024", actualArrival: "2026-10-15" }),
        ship({ id: "c", jobNumber: "CZAIR00000103", actualArrival: "2026-10-15" }),
        ship({ id: "d", jobNumber: "CZFCL00000023", actualArrival: "2026-10-15" }),
      ],
      [],
      [],
      NO_DOCUMENTS,
      AVG,
      "2026-10",
      "2026-10",
    );
    expect(rows.map((r) => r.jobNumber)).toEqual(["CZFCL00000023", "CZ00000024", "CZROAD00000025", "CZAIR00000103"]);
  });

  it("leaves out and reports a currency with no average, never counting it at 1", () => {
    const { rows } = buildJobProfit([ship({ actualArrival: "2026-10-01" })], [], [{ id: "row", shipmentId: "s1", qty: null, amount: "100", currency: "XYZ", invoice: true }], NO_DOCUMENTS, AVG, "2026-10", "2026-10");
    expect(rows[0]).toMatchObject({ revenueCzk: 0, unconverted: ["XYZ"] });
  });

  it("counts jobs without any date separately", () => {
    expect(buildJobProfit([ship({})], [], [], NO_DOCUMENTS, AVG, "2026-01", "2026-12")).toEqual({ rows: [], undated: 1 });
  });
});

describe("buildJobProfit quantities", () => {
  it("keeps a typed 0 and counts a real cost of 0 once it is filled in", () => {
    const { rows } = buildJobProfit(
      [ship({ actualArrival: "2026-10-12" })],
      [{ shipmentId: "s1", estQty: null, estAmount: "500", estCurrency: "CZK", realQty: null, realAmount: "0", realCurrency: "CZK" }],
      [
        { id: "row", shipmentId: "s1", qty: "0", amount: "1000", currency: "CZK", invoice: true },
        { id: "row", shipmentId: "s1", qty: null, amount: "300", currency: "CZK", invoice: true },
      ],
      NO_DOCUMENTS,
      AVG,
      "2026-10",
      "2026-10",
    );
    expect(rows[0]).toMatchObject({ revenueCzk: 300, costCzk: 0, profitCzk: 300 });
  });

  it("counts a real quantity of 0 typed over an estimate as 0, and needs no average for a 0", () => {
    const { rows } = buildJobProfit(
      [ship({ actualArrival: "2026-10-12" })],
      [
        { shipmentId: "s1", estQty: null, estAmount: "500", estCurrency: "CZK", realQty: "0", realAmount: "450", realCurrency: "CZK" },
        { shipmentId: "s1", estQty: null, estAmount: "200", estCurrency: "CZK", realQty: null, realAmount: "0", realCurrency: "XYZ" },
      ],
      [],
      NO_DOCUMENTS,
      AVG,
      "2026-10",
      "2026-10",
    );
    expect(rows[0]).toMatchObject({ costCzk: 0, unconverted: [] });
  });
});

describe("buildJobProfit of credited and cancelled jobs", () => {
  const sell = (id: string, amount: string): ReportSellRow => ({ id, shipmentId: "s1", qty: null, amount, currency: "CZK", invoice: true });
  const buy = (estAmount: string | null, realAmount: string | null): ReportBuyRow => ({ shipmentId: "s1", estQty: null, estAmount, estCurrency: "CZK", realQty: null, realAmount, realCurrency: "CZK" });
  const report = (over: Partial<ReportShipment>, buys: ReportBuyRow[], sells: ReportSellRow[], documented: DocumentedRows) =>
    buildJobProfit([ship({ actualArrival: "2026-10-12", ...over })], buys, sells, documented, AVG, "2026-10", "2026-10").rows[0];
  const docs = (billed: string[], credited: string[] = []): DocumentedRows => ({ billed: new Set(billed), credited: new Set(credited) });

  it("counts no revenue of an invoice credited in full, until its lines are invoiced again (SA30-3931)", () => {
    expect(report({}, [buy("4000", null)], [sell("a", "6000")], docs(["a"]))).toMatchObject({ revenueCzk: 6000, profitCzk: 2000 });
    expect(report({}, [buy("4000", null)], [sell("a", "6000")], docs([], ["a"]))).toMatchObject({ revenueCzk: 0, costCzk: 4000, profitCzk: -4000 });
  });

  it("lowers the revenue by a partial credit note's amount once, and by nothing more when the rest is credited too", () => {
    const rows = [sell("a", "6000"), sell("credit", "-1000")];
    expect(report({}, [], rows, docs(["a", "credit"]))).toMatchObject({ revenueCzk: 5000 });
    expect(report({}, [], rows, docs([], ["a", "credit"]))).toMatchObject({ revenueCzk: 0 });
  });

  it("keeps a line never invoiced in the revenue of a running job", () => {
    expect(report({}, [], [sell("a", "6000"), sell("b", "500")], docs([], ["a"]))).toMatchObject({ revenueCzk: 500, cancelled: false });
  });

  it("counts of a cancelled job only what is invoiced and the real costs, and keeps it marked in the list (SA30-3932)", () => {
    const cancelled = { status: "Cancelled Shipment" };
    expect(report(cancelled, [buy("1000", null)], [sell("a", "6000")], docs([]))).toMatchObject({ cancelled: true, revenueCzk: 0, costCzk: 0, profitCzk: 0 });
    expect(report(cancelled, [buy("1000", "800"), buy("500", null)], [sell("fee", "2000"), sell("a", "6000")], docs(["fee"]))).toMatchObject({ revenueCzk: 2000, costCzk: 800, profitCzk: 1200 });
  });
});
