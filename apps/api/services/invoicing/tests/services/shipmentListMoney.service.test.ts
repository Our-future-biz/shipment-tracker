import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ jobDates: vi.fn(), access: vi.fn(), rates: vi.fn(), buys: vi.fn(), sells: vi.fn(), currencies: vi.fn(), billed: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalJobDates: m.jobDates }, fx: { _internalFxJobRatesRead: m.rates } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../../../lib/jobProfitAccess", () => ({ jobProfitAccess: m.access }));
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: { listByShipmentIds: m.buys } }));
vi.mock("../../repositories/sellingCost.repository", () => ({ sellingCostRepository: { listByShipmentIds: m.sells } }));
vi.mock("../../repositories/billingSettings.repository", () => ({ billingSettingsRepository: { currenciesOf: m.currencies } }));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: { billedShipmentIds: m.billed } }));

import { shipmentListMoney } from "../../services/shipmentListMoney.service";

const actor = { userID: "u1", companyID: "company", role: "user" };
const job = (shipmentId: string, salesPerson = "") => ({
  shipmentId, salesPerson, tradeDirection: "Import", estimatedArrival: "2026-12-01", estimatedDeparture: null, actualArrival: null, actualDeparture: null,
  department: "", plannedDeliveryDate: null, actualDeliveryDate: null,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.jobDates.mockResolvedValue({ jobs: [job("s1", "eva@cto.cz"), job("s2", "Jan@cto.cz")] });
  m.buys.mockResolvedValue([{ shipmentId: "s1", estQty: "2", estAmount: "10", estCurrency: "EUR", realQty: null, realAmount: null, realCurrency: "EUR" }]);
  m.sells.mockResolvedValue([
    { shipmentId: "s1", qty: null, amount: "30", currency: "EUR", invoice: true },
    { shipmentId: "s2", qty: "1", amount: "500", currency: "CZK", invoice: true },
  ]);
  m.currencies.mockResolvedValue([{ shipmentId: "s1", billingCurrency: "EUR" }]);
  m.billed.mockResolvedValue(new Set());
  m.rates.mockResolvedValue({ jobs: [{ shipmentId: "s1", rates: [{ currency: "EUR", rate: 25 }] }], notFixed: [], unreadable: [] });
});

describe("the money columns of the Shipments list (fault 18)", () => {
  it("gives a manager every job as its Costs Breakdown has it, in its billing currency, in one batch", async () => {
    m.access.mockResolvedValue({ scope: "all", email: "" });
    expect(await shipmentListMoney(actor, ["s1", "s2"])).toEqual({
      scope: "all",
      items: [
        { shipmentId: "s1", currency: "EUR", selling: 30, buying: 20, profit: 10, missingCurrencies: [] },
        { shipmentId: "s2", currency: "CZK", selling: 500, buying: 0, profit: 500, missingCurrencies: [] },
      ],
    });
    for (const read of [m.jobDates, m.buys, m.sells, m.currencies, m.rates]) expect(read).toHaveBeenCalledTimes(1);
    expect(m.buys).toHaveBeenCalledWith("company", ["s1", "s2"]);
  });

  it("gives Sales only the jobs they are the Sales Person of", async () => {
    m.access.mockResolvedValue({ scope: "own", email: "jan@cto.cz" });
    const { scope, items } = await shipmentListMoney(actor, ["s1", "s2"]);
    expect(scope).toBe("own");
    expect(items.map((i) => i.shipmentId)).toEqual(["s2"]);
    expect(m.buys).toHaveBeenCalledWith("company", ["s2"]);
  });

  it("gives everybody else none, and reads nothing", async () => {
    m.access.mockResolvedValue({ scope: "none", email: "ops@cto.cz" });
    expect(await shipmentListMoney(actor, ["s1"])).toEqual({ scope: "none", items: [] });
    m.access.mockResolvedValue({ scope: "own", email: "" });
    expect(await shipmentListMoney(actor, ["s1"])).toEqual({ scope: "none", items: [] });
    expect(m.jobDates).not.toHaveBeenCalled();
  });
});
