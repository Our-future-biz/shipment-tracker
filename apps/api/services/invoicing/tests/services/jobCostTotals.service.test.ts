import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
const repo = vi.hoisted(() => ({ buys: vi.fn(), sells: vi.fn(), currencies: vi.fn(), billed: vi.fn() }));
vi.mock("~encore/clients", () => ({ fx: { _internalFxJobRatesRead: read } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: { listByShipmentIds: repo.buys } }));
vi.mock("../../repositories/sellingCost.repository", () => ({ sellingCostRepository: { listByShipmentIds: repo.sells } }));
vi.mock("../../repositories/billingSettings.repository", () => ({ billingSettingsRepository: { currenciesOf: repo.currencies } }));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: { billedShipmentIds: repo.billed } }));

import { jobCostTotalsService } from "../../services/jobCostTotals.service";

const job = (shipmentId: string, currency: string) => ({
  shipmentId, currency, tradeDirection: "Import", estimatedArrival: "2026-12-01", estimatedDeparture: null, actualArrival: null, actualDeparture: null,
});
const buy = (shipmentId: string, estAmount: string, realAmount: string | null, currency: string) => ({
  shipmentId, estQty: null, estAmount, estCurrency: currency, realQty: null, realAmount, realCurrency: currency,
});
const sell = (shipmentId: string, amount: string, currency: string) => ({ shipmentId, qty: null, amount, currency, invoice: true });

beforeEach(() => {
  vi.resetAllMocks();
  repo.buys.mockResolvedValue([buy("s1", "50", "60", "EUR"), buy("s2", "10", null, "CZK")]);
  repo.sells.mockResolvedValue([sell("s1", "100", "EUR"), sell("s2", "30", "CZK")]);
  repo.currencies.mockResolvedValue([]);
  repo.billed.mockResolvedValue(new Set(["s1"]));
});

describe("many customers' jobs, for the Customer Database list", () => {
  it("values each in its customer's currency, the real cost over the estimate, asking fixed-nothing rates only where one is needed", async () => {
    read.mockResolvedValue({ jobs: [{ shipmentId: "s1", rates: [{ currency: "EUR", rate: 25 }], ratesMissing: false }], notFixed: [], unreadable: [] });
    const [a, b] = await jobCostTotalsService.forCustomerJobs("company", [job("s1", "EUR"), job("s2", "CZK")]);
    expect(a).toMatchObject({ shipmentId: "s1", revenue: 100, cost: 60, profit: 40, profitCzk: 1000 });
    expect(b).toMatchObject({ shipmentId: "s2", revenue: 30, cost: 10, profit: 20 });
    expect(read).toHaveBeenCalledWith({
      jobs: [{ shipmentId: "s1", dates: { tradeDirection: "Import", estimatedArrival: "2026-12-01", estimatedDeparture: null, actualArrival: null, actualDeparture: null }, invoiced: true }],
      currencies: ["EUR"],
    });
    expect(repo.buys).toHaveBeenCalledWith("company", ["s1", "s2"]);
  });

  it("fails when fx does not answer, rather than say a job that needs a rate has none", async () => {
    read.mockRejectedValue(new Error("down"));
    await expect(jobCostTotalsService.forCustomerJobs("company", [job("s1", "EUR"), job("s2", "CZK")])).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/try again/) });
  });

  it("leaves a job fx could not value without totals, the others with theirs", async () => {
    read.mockResolvedValue({ jobs: [], notFixed: [], unreadable: ["s1"] });
    const [a, b] = await jobCostTotalsService.forCustomerJobs("company", [job("s1", "EUR"), job("s2", "CZK")]);
    expect(a).toMatchObject({ revenue: null, profit: null, missingCurrencies: ["EUR"] });
    expect(b).toMatchObject({ profit: 20 });
  });

  it("asks fx nothing when no job needs a rate, so its being down does not fail an all-CZK list", async () => {
    read.mockRejectedValue(new Error("down"));
    const [b] = await jobCostTotalsService.forCustomerJobs("company", [job("s2", "CZK")]);
    expect(b).toMatchObject({ profit: 20 });
    expect(read).not.toHaveBeenCalled();
  });
});
