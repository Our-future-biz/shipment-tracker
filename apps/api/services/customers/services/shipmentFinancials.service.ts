import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { fx, invoicing, shipments } from "~encore/clients";
import { customerRepository } from "../repositories/customer.repository";
import { customerService } from "./customer.service";
import type { CustomerListMoney, ShipmentFinancials } from "../interfaces/interfaces";

/** The invoicing service values at most this many jobs per call. */
const JOBS_PER_CALL = 2000;

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Revenue, cost and profit of a customer's shipments, worked out on the server exactly as each
 * job's Costs Breakdown does (invoicing lib/jobCostTotals) at the job's own ČNB rates (fx).
 * Authoritative for the customer's own page and for the money columns of the Customer Database list, so the
 * two agree. The stored rollups on the customer (totalRevenue / totalProfit, written by the shipments
 * service from the shipment's own selling/buying fields, not converted) are shown nowhere.
 */
class ShipmentFinancialsService {
  /**
   * Revenue and profit of every company of the list, each in its own currency: worked out when asked, from the same
   * lines, rates and rule as its own page - never stored, because a cost line, an invoice, a locked rate or a day's new
   * ČNB rate changes them without touching the customer. A few reads for the whole list, none per company, and it
   * fixes no rate. A company without shipments has 0; one with a shipment that could not be valued has null.
   */
  async forList(companyId: string): Promise<CustomerListMoney[]> {
    const [companies, { jobs }] = await Promise.all([customerRepository.currencies(companyId), shipments._internalCustomerJobs()]);
    const sums = new Map(companies.map((c) => [c.id, { currency: c.currency || "CZK", revenue: 0, profit: 0, unvalued: 0, missing: new Set<string>() }]));
    const known = jobs.filter((j) => sums.has(j.customerId));
    // One call after the other: each reads the lines of two thousand jobs.
    for (let i = 0; i < known.length; i += JOBS_PER_CALL) {
      const batch = known.slice(i, i + JOBS_PER_CALL);
      const { items } = await invoicing._internalCustomerJobTotals({
        jobs: batch.map(({ customerId, ...job }) => ({ ...job, currency: sums.get(customerId)!.currency })),
      });
      const byId = new Map(items.map((t) => [t.shipmentId, t]));
      for (const job of batch) {
        const sum = sums.get(job.customerId)!;
        const t = byId.get(job.shipmentId);
        if (!t || t.revenue === null || t.profit === null) {
          sum.unvalued += 1;
          for (const c of t?.missingCurrencies ?? []) sum.missing.add(c);
          // The job is valued, its company's own currency is not.
          if (t && t.revenueCzk !== null) sum.missing.add(sum.currency);
          continue;
        }
        sum.revenue += t.revenue;
        sum.profit += t.profit;
      }
    }
    return [...sums].map(([customerId, s]) => ({
      customerId,
      currency: s.currency,
      revenue: s.unvalued ? null : round2(s.revenue),
      profit: s.unvalued ? null : round2(s.profit),
      unvalued: s.unvalued,
      missingCurrencies: [...s.missing].sort(),
    }));
  }

  async forShipments(companyId: string, customerId: string, shipmentIds: string[], currency: string): Promise<ShipmentFinancials[]> {
    await customerService.requireLive(customerId, companyId);
    // Only the customer's own live shipments: ids of anyone else's are simply not answered.
    const { shipmentIds: own } = await shipments._internalCustomerShipmentIds({ customerId, shipmentIds: [...new Set(shipmentIds)] });
    if (!own.length) return [];

    // The rates each job is valued at (locked at ATA/ATD, provisional before), all in one call to fx.
    // A job whose rates can't be read gets no totals rather than failing the whole list; fx not
    // answering at all leaves every one without.
    let readable: { shipmentId: string; rates: { currency: string; rate: number }[] }[] = [];
    try {
      const { jobs, unreadable } = await fx._internalFxJobRatesBatch({ shipmentIds: own });
      if (unreadable.length) log.warn("customer financials: job rates not readable", { shipmentIds: unreadable });
      readable = jobs.map((j) => ({ shipmentId: j.shipmentId, rates: j.rates.map((x) => ({ currency: x.currency, rate: x.rate })) }));
    } catch (err) {
      log.warn("customer financials: job rates not readable", { count: own.length, error: err instanceof Error ? err.message : String(err) });
    }
    const totals = readable.length
      ? (await invoicing._internalShipmentCostTotals({ jobs: readable, currency })).items
      : [];
    const byId = new Map(totals.map((t) => [t.shipmentId, t]));
    return own.map((shipmentId) => {
      const t = byId.get(shipmentId);
      return t
        ? { ...t, currency }
        : { shipmentId, currency, revenueCzk: null, costCzk: null, profitCzk: null, revenue: null, cost: null, profit: null, missingCurrencies: [] };
    });
  }
}

export const shipmentFinancialsService = new ShipmentFinancialsService();

/** The currency asked for: three letters, upper case. */
export function currencyOf(raw: string | undefined): string {
  const c = (raw || "CZK").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw APIError.invalidArgument("currency must be a 3-letter code");
  return c;
}
