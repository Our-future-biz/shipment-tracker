import { beforeEach, describe, expect, it, vi } from "vitest";

const clients = vi.hoisted(() => ({
  shipments: { _internalCustomerShipmentIds: vi.fn(), _internalCustomerJobs: vi.fn() },
  fx: { _internalFxJobRatesBatch: vi.fn() },
  invoicing: { _internalShipmentCostTotals: vi.fn(), _internalCustomerJobTotals: vi.fn() },
}));
const requireLive = vi.hoisted(() => vi.fn());
const currencies = vi.hoisted(() => vi.fn());
vi.mock("../repositories/customer.repository", () => ({ customerRepository: { currencies } }));
vi.mock("~encore/clients", () => clients);
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => ({ APIError: { invalidArgument: (m: string) => new Error(m) } }));
vi.mock("../services/customer.service", () => ({ customerService: { requireLive } }));

import { currencyOf, shipmentFinancialsService } from "../services/shipmentFinancials.service";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const totals = (shipmentId: string, revenueCzk: number) => ({
  shipmentId, revenueCzk, costCzk: 0, profitCzk: revenueCzk, revenue: revenueCzk, cost: 0, profit: revenueCzk, missingCurrencies: [],
});

beforeEach(() => vi.clearAllMocks());

describe("shipment financials of a customer", () => {
  // Changed: one fx.fxJobRates call per shipment (each reading the shipment and its invoices) became one batch call.
  it("answers only the customer's own shipments, at each job's rates read in one call, in the order given", async () => {
    clients.shipments._internalCustomerShipmentIds.mockResolvedValue({ shipmentIds: ["s2", "s1"] });
    clients.fx._internalFxJobRatesBatch.mockResolvedValue({
      jobs: [{ shipmentId: "s2", rates: [{ currency: "EUR", rate: 24, fixingDate: "2026-10-13" }] }, { shipmentId: "s1", rates: [{ currency: "EUR", rate: 25, fixingDate: "2026-10-13" }] }],
      unreadable: [],
    });
    clients.invoicing._internalShipmentCostTotals.mockResolvedValue({ items: [totals("s1", 100), totals("s2", 200)] });

    const items = await shipmentFinancialsService.forShipments(COMPANY, "c1", ["s2", "s1", "someone-elses"], "EUR");
    expect(clients.shipments._internalCustomerShipmentIds).toHaveBeenCalledWith({ customerId: "c1", shipmentIds: ["s2", "s1", "someone-elses"] });
    expect(clients.fx._internalFxJobRatesBatch).toHaveBeenCalledTimes(1);
    expect(clients.fx._internalFxJobRatesBatch).toHaveBeenCalledWith({ shipmentIds: ["s2", "s1"] });
    expect(clients.invoicing._internalShipmentCostTotals).toHaveBeenCalledWith({
      jobs: [{ shipmentId: "s2", rates: [{ currency: "EUR", rate: 24 }] }, { shipmentId: "s1", rates: [{ currency: "EUR", rate: 25 }] }],
      currency: "EUR",
    });
    expect(items.map((i) => [i.shipmentId, i.revenueCzk, i.currency])).toEqual([["s2", 200, "EUR"], ["s1", 100, "EUR"]]);
  });

  it("gives a job whose rates can't be read no totals instead of failing the list", async () => {
    clients.shipments._internalCustomerShipmentIds.mockResolvedValue({ shipmentIds: ["s1", "s2"] });
    clients.fx._internalFxJobRatesBatch.mockResolvedValue({ jobs: [{ shipmentId: "s1", rates: [] }], unreadable: ["s2"] });
    clients.invoicing._internalShipmentCostTotals.mockResolvedValue({ items: [totals("s1", 50)] });
    const items = await shipmentFinancialsService.forShipments(COMPANY, "c1", ["s1", "s2"], "CZK");
    expect(clients.invoicing._internalShipmentCostTotals).toHaveBeenCalledWith({ jobs: [{ shipmentId: "s1", rates: [] }], currency: "CZK" });
    expect(items[1]).toMatchObject({ shipmentId: "s2", revenueCzk: null, profit: null });
  });

  it("lists every job without totals when fx does not answer, rather than failing", async () => {
    clients.shipments._internalCustomerShipmentIds.mockResolvedValue({ shipmentIds: ["s1", "s2"] });
    clients.fx._internalFxJobRatesBatch.mockRejectedValue(new Error("fx down"));
    const items = await shipmentFinancialsService.forShipments(COMPANY, "c1", ["s1", "s2"], "CZK");
    expect(clients.invoicing._internalShipmentCostTotals).not.toHaveBeenCalled();
    expect(items.map((i) => [i.shipmentId, i.revenueCzk])).toEqual([["s1", null], ["s2", null]]);
  });

  it("asks nothing more when none of the shipments is the customer's", async () => {
    clients.shipments._internalCustomerShipmentIds.mockResolvedValue({ shipmentIds: [] });
    await expect(shipmentFinancialsService.forShipments(COMPANY, "c1", ["x"], "CZK")).resolves.toEqual([]);
    expect(clients.fx._internalFxJobRatesBatch).not.toHaveBeenCalled();
  });

  it("takes a 3-letter currency, CZK by default", () => {
    expect(currencyOf(undefined)).toBe("CZK");
    expect(currencyOf(" eur ")).toBe("EUR");
    expect(() => currencyOf("euro")).toThrow("3-letter");
  });
});

describe("the money of the Customer Database list", () => {
  const job = (shipmentId: string, customerId: string) => ({
    shipmentId, customerId, tradeDirection: "Import", estimatedArrival: "2026-12-01", estimatedDeparture: null, actualArrival: null, actualDeparture: null,
  });

  it("sums each company's jobs, valued in its own currency; one without shipments has 0", async () => {
    currencies.mockResolvedValue([{ id: "c1", currency: "EUR" }, { id: "c2", currency: "CZK" }, { id: "c3", currency: "" }]);
    clients.shipments._internalCustomerJobs.mockResolvedValue({ jobs: [job("s1", "c1"), job("s2", "c1"), job("s3", "c2"), job("s4", "someone-elses")] });
    clients.invoicing._internalCustomerJobTotals.mockResolvedValue({
      items: [{ ...totals("s1", 2500), revenue: 100.1, profit: 10.2 }, { ...totals("s2", 5000), revenue: 200.2, profit: -20 }, totals("s3", 70)],
    });
    const items = await shipmentFinancialsService.forList(COMPANY);
    expect(currencies).toHaveBeenCalledWith(COMPANY);
    // One call for every company's jobs, each with its company's currency.
    expect(clients.invoicing._internalCustomerJobTotals).toHaveBeenCalledTimes(1);
    expect(clients.invoicing._internalCustomerJobTotals.mock.calls[0]![0].jobs.map((j: { shipmentId: string; currency: string }) => [j.shipmentId, j.currency])).toEqual([["s1", "EUR"], ["s2", "EUR"], ["s3", "CZK"]]);
    expect(items).toEqual([
      { customerId: "c1", currency: "EUR", revenue: 300.3, profit: -9.8, unvalued: 0, missingCurrencies: [] },
      { customerId: "c2", currency: "CZK", revenue: 70, profit: 70, unvalued: 0, missingCurrencies: [] },
      { customerId: "c3", currency: "CZK", revenue: 0, profit: 0, unvalued: 0, missingCurrencies: [] },
    ]);
  });

  it("shows no total of a company with a job that could not be valued, and names the currencies with no rate", async () => {
    currencies.mockResolvedValue([{ id: "c1", currency: "EUR" }, { id: "c2", currency: "CHF" }]);
    clients.shipments._internalCustomerJobs.mockResolvedValue({ jobs: [job("s1", "c1"), job("s2", "c1"), job("s3", "c2")] });
    clients.invoicing._internalCustomerJobTotals.mockResolvedValue({
      items: [
        totals("s1", 100),
        { shipmentId: "s2", revenueCzk: null, costCzk: null, profitCzk: null, revenue: null, cost: null, profit: null, missingCurrencies: ["USD"] },
        { ...totals("s3", 100), revenue: null, cost: null, profit: null },
      ],
    });
    expect(await shipmentFinancialsService.forList(COMPANY)).toEqual([
      { customerId: "c1", currency: "EUR", revenue: null, profit: null, unvalued: 1, missingCurrencies: ["USD"] },
      { customerId: "c2", currency: "CHF", revenue: null, profit: null, unvalued: 1, missingCurrencies: ["CHF"] },
    ]);
  });

  it("asks two thousand jobs at a time, and fails rather than answer a 0 when they cannot be read", async () => {
    currencies.mockResolvedValue([{ id: "c1", currency: "CZK" }]);
    clients.shipments._internalCustomerJobs.mockResolvedValue({ jobs: Array.from({ length: 2001 }, (_, i) => job(`s${i}`, "c1")) });
    clients.invoicing._internalCustomerJobTotals.mockImplementation(async ({ jobs }: { jobs: { shipmentId: string }[] }) => ({ items: jobs.map((j) => totals(j.shipmentId, 1)) }));
    expect((await shipmentFinancialsService.forList(COMPANY))[0]).toMatchObject({ revenue: 2001 });
    expect(clients.invoicing._internalCustomerJobTotals.mock.calls.map(([r]) => r.jobs.length)).toEqual([2000, 1]);
    clients.invoicing._internalCustomerJobTotals.mockRejectedValue(new Error("down"));
    await expect(shipmentFinancialsService.forList(COMPANY)).rejects.toThrow("down");
  });
});
