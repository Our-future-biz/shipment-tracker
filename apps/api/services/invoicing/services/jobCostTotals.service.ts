import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { fx } from "~encore/clients";
import { billingSettingsRepository } from "../repositories/billingSettings.repository";
import { invoiceRepository } from "../repositories/invoice.repository";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { countingRows, jobCostTotals, quoteCardTotals, realCounts, type CzkRates } from "../lib/jobCostTotals";
import { masterJobIdOfRef } from "../lib/masterJobSplit";
import type { CustomerJobInput, JobCostInput, MasterJobResultHouse, OperationsMoneyJobDates, ShipmentCostTotals, ShipmentListTotals } from "../interfaces/interfaces";

/** The rows of each shipment. */
function byShipment<T extends { shipmentId: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const of = out.get(r.shipmentId);
    if (of) of.push(r);
    else out.set(r.shipmentId, [r]);
  }
  return out;
}

type MasterJobHouseMoney = Omit<MasterJobResultHouse, "jobNumber" | "cancelled" | "leftBehind" | "billed">;

class JobCostTotalsService {
  /**
   * Many customers' jobs at once, each in its customer's currency, for the Customer Database list: the same totals
   * as forJobs. READ ONLY: the rates are asked of fx's read that fixes none (looking at the list must not fix the
   * rates of every job), and only of the jobs that need one. A job fx cannot value has no totals; fx not answering
   * fails the call, so the list says the figures could not be loaded rather than that a rate is missing.
   */
  async forCustomerJobs(companyId: string, jobs: CustomerJobInput[]): Promise<ShipmentCostTotals[]> {
    const { buysOf, sellsOf, billingOf, rates } = await this.linesAndRates(companyId, jobs, (job) => job.currency);
    return jobs.map((job) => ({
      shipmentId: job.shipmentId,
      ...jobCostTotals(
        buysOf.get(job.shipmentId) ?? [],
        sellsOf.get(job.shipmentId) ?? [],
        billingOf.get(job.shipmentId) || "CZK",
        rates.get(job.shipmentId) ?? {},
        job.currency,
      ),
    }));
  }

  /** What each job's Quote card shows of its costs (lib/jobCostTotals quoteCardTotals), for the Shipments list. Read only, as forCustomerJobs. */
  async forShipmentList(companyId: string, jobs: OperationsMoneyJobDates[]): Promise<ShipmentListTotals[]> {
    const { buysOf, sellsOf, billingOf, rates } = await this.linesAndRates(companyId, jobs);
    return jobs.map(({ shipmentId }) => ({
      shipmentId,
      ...quoteCardTotals(buysOf.get(shipmentId) ?? [], sellsOf.get(shipmentId) ?? [], billingOf.get(shipmentId) || "CZK", rates.get(shipmentId) ?? {}),
    }));
  }

  /**
   * Each shipment of a master job: what it sells, what its own costs come to and what it carries of the master job's,
   * in CZK. A cancelled one counts as in Job Profit: what is on an invoice now, and its real costs.
   */
  async forMasterJobHouses(companyId: string, masterJobId: string, jobs: OperationsMoneyJobDates[], cancelled: ReadonlySet<string>): Promise<MasterJobHouseMoney[]> {
    const { buysOf, sellsOf, rates } = await this.linesAndRates(companyId, jobs);
    const { billed } = await invoiceRepository.documentedSellingRows([...cancelled], companyId);
    return jobs.map(({ shipmentId }) => {
      const off = cancelled.has(shipmentId);
      const buying = countingRows(buysOf.get(shipmentId) ?? []).filter((r) => !off || realCounts(r));
      const selling = (sellsOf.get(shipmentId) ?? []).filter((r) => !off || billed.has(r.id));
      const isShare = (r: { sourceMasterJobRef: string | null }) => masterJobIdOfRef(r.sourceMasterJobRef) === masterJobId;
      const of = (rows: typeof buying) => jobCostTotals(rows, [], "CZK", rates.get(shipmentId) ?? {}, "CZK");
      const all = jobCostTotals(buying, selling, "CZK", rates.get(shipmentId) ?? {}, "CZK");
      const known = !all.missingCurrencies.length;
      return {
        shipmentId,
        sellingCzk: all.revenueCzk,
        ownCostsCzk: known ? of(buying.filter((r) => !isShare(r))).costCzk : null,
        shareCzk: known ? of(buying.filter(isShare)).costCzk : null,
        profitCzk: all.profitCzk,
        missingCurrencies: all.missingCurrencies,
      };
    });
  }

  /** The jobs' lines and billing currencies, three queries for all of them, and the rates of those that need one (`shownIn`: the currency a job is shown in besides). */
  private async linesAndRates<J extends OperationsMoneyJobDates>(companyId: string, jobs: J[], shownIn?: (job: J) => string) {
    const ids = [...new Set(jobs.map((j) => j.shipmentId))];
    const [buys, sells, billing] = await Promise.all([
      invoiceCostRepository.listByShipmentIds(companyId, ids),
      sellingCostRepository.listByShipmentIds(companyId, ids),
      billingSettingsRepository.currenciesOf(companyId, ids),
    ]);
    const buysOf = byShipment(buys);
    const sellsOf = byShipment(sells);
    const billingOf = new Map(billing.map((b) => [b.shipmentId, b.billingCurrency]));
    const currencies = new Set<string>();
    const foreign = jobs.filter((job) => {
      const used = [
        shownIn?.(job),
        billingOf.get(job.shipmentId),
        ...(buysOf.get(job.shipmentId) ?? []).flatMap((r) => [r.estCurrency, r.realCurrency]),
        ...(sellsOf.get(job.shipmentId) ?? []).map((r) => r.currency),
      ].filter((c): c is string => !!c && c !== "CZK");
      for (const c of used) currencies.add(c);
      return used.length > 0;
    });
    return { buysOf, sellsOf, billingOf, rates: await this.readRates(companyId, foreign, [...currencies]) };
  }

  /** The rates of these jobs as their Costs Breakdown shows them, fixing none; a job that could not be read is left out, fx not answering throws. */
  private async readRates(companyId: string, jobs: OperationsMoneyJobDates[], currencies: string[]): Promise<Map<string, CzkRates>> {
    if (!jobs.length) return new Map();
    // An open invoice holds the job's fixed rates where they are.
    const billed = await invoiceRepository.billedShipmentIds(jobs.map((j) => j.shipmentId), companyId);
    try {
      const read = await fx._internalFxJobRatesRead({
        jobs: jobs.map((j) => ({
          shipmentId: j.shipmentId,
          dates: {
            tradeDirection: j.tradeDirection,
            estimatedArrival: j.estimatedArrival,
            estimatedDeparture: j.estimatedDeparture,
            actualArrival: j.actualArrival,
            actualDeparture: j.actualDeparture,
            // A Domestic or Road Department job is dated by its delivery (fault 252).
            department: j.department,
            plannedDeliveryDate: j.plannedDeliveryDate,
            actualDeliveryDate: j.actualDeliveryDate,
          },
          invoiced: billed.has(j.shipmentId),
        })),
        currencies,
      });
      if (read.unreadable.length) log.warn("list money: job rates not readable", { count: read.unreadable.length });
      return new Map(read.jobs.map((j) => [j.shipmentId, Object.fromEntries(j.rates.map((r) => [r.currency, r.rate]))]));
    } catch (err) {
      // Not as a job with no rate: an outage would read as "no ČNB rate for EUR" on every foreign-currency job.
      log.warn(err, "list money: job rates not readable", { count: jobs.length });
      throw APIError.unavailable("The ČNB rates of the jobs could not be read just now: try again in a moment");
    }
  }

  /** Each job's revenue, cost and profit (see lib/jobCostTotals), read in three queries for all of them. */
  async forJobs(companyId: string, jobs: JobCostInput[], currency: string): Promise<ShipmentCostTotals[]> {
    const ids = [...new Set(jobs.map((j) => j.shipmentId))];
    const [buys, sells, billing] = await Promise.all([
      invoiceCostRepository.listByShipmentIds(companyId, ids),
      sellingCostRepository.listByShipmentIds(companyId, ids),
      billingSettingsRepository.currenciesOf(companyId, ids),
    ]);
    const billingOf = new Map(billing.map((b) => [b.shipmentId, b.billingCurrency]));
    return jobs.map((job) => ({
      shipmentId: job.shipmentId,
      ...jobCostTotals(
        buys.filter((r) => r.shipmentId === job.shipmentId),
        sells.filter((r) => r.shipmentId === job.shipmentId),
        billingOf.get(job.shipmentId) || "CZK",
        Object.fromEntries(job.rates.map((r) => [r.currency, r.rate])),
        currency,
      ),
    }));
  }
}

export const jobCostTotalsService = new JobCostTotalsService();
