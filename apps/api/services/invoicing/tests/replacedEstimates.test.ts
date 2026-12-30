import { describe, expect, it } from "vitest";
import { countingRows, jobCostTotals, quoteCardTotals, replacedEstimates, type CostBuyRow } from "../lib/jobCostTotals";
import { coLoadingMoney } from "../lib/coLoadingMoney";
import { buildJobProfit } from "../lib/jobProfitReport";
import { moneyTotals, notRechargedOf } from "../lib/operationsMoney";

// Council Outlay 17, R2 (owner's decision D3): a quote's estimate stays to be seen and no longer counts once the master
// job has brought the real cost of the same charge. The proof case: 800 EUR of sea freight quoted, 914 EUR from the box.

type Row = CostBuyRow & { id: string; shipmentId: string; category: string; sourceQuoteNumber: string; sourceMasterJobRef: string | null; sourceTruckingRef: null; supplierInvoiceId: null; createdAt: Date };
const row = (id: string, over: Partial<Row>): Row => ({
  id, shipmentId: "s1", category: "ocean_freight", estQty: null, estAmount: null, estCurrency: "EUR", realQty: null, realAmount: null, realCurrency: "EUR",
  sourceQuoteNumber: "", sourceMasterJobRef: null, sourceTruckingRef: null, supplierInvoiceId: null, createdAt: new Date("2026-12-01T09:00:00Z"), ...over,
});
const quoted = (over: Partial<Row> = {}) => row("quoted", { estAmount: "800.00", sourceQuoteNumber: "QCZLCL1", ...over });
const share = (over: Partial<Row> = {}) => row("share", { realAmount: "914.00", sourceMasterJobRef: "master:m:l", ...over });
const RATES = { EUR: 25 };
const replaced = (...rows: Row[]) => [...replacedEstimates(rows)].map((r) => r.id);

describe("a quote's estimate the master job has brought at its real cost", () => {
  it("is replaced by the real cost of the same charge, a real cost of 0 and an older name of the charge too", () => {
    expect(replaced(quoted(), share())).toEqual(["quoted"]);
    expect(replaced(quoted(), share({ realAmount: "0" }))).toEqual(["quoted"]);
    expect(replaced(quoted({ category: "Ocean freight" }), share())).toEqual(["quoted"]);
    expect(replaced(quoted(), quoted({ id: "quoted 2" }), share())).toEqual(["quoted", "quoted 2"]);
  });

  it("still counts while the box has only an estimate, brings another charge, or the line has its own real cost", () => {
    expect(replaced(quoted(), share({ realAmount: null, estAmount: "900.00" }))).toEqual([]);
    expect(replaced(quoted(), share({ category: "customs" }))).toEqual([]);
    expect(replaced(quoted({ realAmount: "790.00" }), share())).toEqual([]);
    expect(replaced(quoted({ category: "" }), share({ category: "" }))).toEqual([]);
  });

  it("is never an estimate typed by hand, nor replaced by a real cost that is not the master job's", () => {
    expect(replaced(quoted({ sourceQuoteNumber: "" }), share())).toEqual([]);
    expect(replaced(quoted(), row("own", { realAmount: "914.00" }))).toEqual([]);
  });

  it("leaves every other row, in its order", () => {
    const customs = row("customs", { category: "customs", estAmount: "50.00", sourceQuoteNumber: "QCZLCL1" });
    expect(countingRows([customs, quoted(), share()]).map((r) => r.id)).toEqual(["customs", "share"]);
  });
});

describe("the job's figures then", () => {
  const rows = [quoted(), share()];
  const sell = { id: "sell", shipmentId: "s1", category: "ocean_freight", qty: null, amount: "1000.00", currency: "EUR", invoice: true, sourceBuyId: null };

  it("carry the cost once: the totals, the Quote card and the Money tab", () => {
    expect(jobCostTotals(rows, [sell], "EUR", RATES, "EUR")).toMatchObject({ cost: 914, profit: 86, costCzk: 22850 });
    expect(quoteCardTotals(rows, [sell], "EUR", RATES)).toMatchObject({ buying: 914, profit: 86 });
    // What was estimated is still said beside it.
    expect(moneyTotals(rows, [sell], "EUR", RATES)).toMatchObject({ costCzk: 22850, realCzk: 22850, estimateCzk: 20000, profitCzk: 2150 });
  });

  it("need no rate for the estimate that no longer counts", () => {
    expect(jobCostTotals([quoted({ estCurrency: "GBP" }), share()], [sell], "EUR", RATES, "EUR")).toMatchObject({ cost: 914, missingCurrencies: [] });
  });

  it("carry it once in the Job Profit report and in a sailing's Earnings", () => {
    const ship = { id: "s1", jobNumber: "CZ1", customer: "", freightMode: "Sea Freight", status: "Arrived", tradeDirection: "Import", estimatedArrival: "2026-12-05", estimatedDeparture: null, actualArrival: "2026-12-05", actualDeparture: null };
    const none = { billed: new Set<string>(), credited: new Set<string>() };
    const report = buildJobProfit([ship as unknown as Parameters<typeof buildJobProfit>[0][number]], rows, [sell], none as unknown as Parameters<typeof buildJobProfit>[3], new Map([["2026-12", { EUR: 25 }]]), "2026-12", "2026-12");
    expect(report.rows[0]).toMatchObject({ costCzk: 22850, profitCzk: 2150 });
    // The box is priced on the sailing: the quote's line is no longer an estimate of the shipment's own waiting for an invoice.
    const earnings = coLoadingMoney(rows, [], RATES, new Set(), "Import");
    expect(earnings.ownBoxLines).toEqual([]);
    expect(coLoadingMoney([quoted()], [], RATES, new Set(), "Import").ownBoxLines).toHaveLength(1);
  });

  it("ask a delay charge to be sold on once", () => {
    const [q, s] = [quoted({ category: "container_demurrage" }), share({ category: "container_demurrage" })];
    expect(notRechargedOf([q, s], [])).toEqual([expect.objectContaining({ code: "container_demurrage", currency: "EUR", amount: 914 })]);
  });
});
