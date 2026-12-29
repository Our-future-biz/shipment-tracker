import log from "encore.dev/log";
import { fx } from "~encore/clients";
import { coLoadingMoney, masterJobBoxLines } from "../lib/coLoadingMoney";
import type { CzkRates } from "../lib/jobCostTotals";
import { invoiceRepository } from "../repositories/invoice.repository";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { masterJobCostRepository } from "../repositories/masterJobCost.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import type { CoLoadingMasterJobAsked, CoLoadingMasterJobLines, CoLoadingMoneyItem, CoLoadingMoneyJob } from "../interfaces/interfaces";

/** How many Master Jobs' lines are read at the same time: the database's connections are shared by every page. */
const MASTER_JOBS_AT_ONCE = 5;

class CoLoadingMoneyService {
  /**
   * Each shipment's money for a sailing's Earnings (lib/coLoadingMoney): four reads for all of
   * them and one question to fx, which fixes no rate. A shipment fx could not value keeps its CZK
   * amounts; its other currencies are named as missing.
   */
  async forJobs(companyId: string, jobs: CoLoadingMoneyJob[]): Promise<CoLoadingMoneyItem[]> {
    const ids = [...new Set(jobs.map((j) => j.shipmentId))];
    if (!ids.length) return [];
    const [buys, sells, open, documented] = await Promise.all([
      invoiceCostRepository.listByShipmentIds(companyId, ids),
      sellingCostRepository.listByShipmentIds(companyId, ids),
      invoiceRepository.listOpenInvoicesWithSources(ids, companyId),
      // The rows credited in full and not invoiced again are no revenue, by the rule Job Profit reads.
      invoiceRepository.documentedSellingRows(ids, companyId),
    ]);
    const invoiced = new Set(open.flatMap((i) => i.sourceSellingCostIds).filter((id): id is string => !!id));
    const invoicedJobs = new Set(open.map((i) => i.shipmentId));

    // Every job is asked for EUR, the currency the tab shows, and for the currencies its lines are in.
    const currencies = new Set<string>(["EUR"]);
    for (const r of sells) if (r.currency && r.currency !== "CZK") currencies.add(r.currency);
    for (const r of buys) for (const c of [r.estCurrency, r.realCurrency]) if (c && c !== "CZK") currencies.add(c);
    const rates = new Map<string, CzkRates>();
    try {
      const answer = await fx._internalFxJobRatesRead({
        // The rates follow the job's own dates and trade direction; the box's direction is no date of it.
        jobs: jobs.map(({ shipmentId, boxDirection: _box, ...dates }) => ({ shipmentId, dates, invoiced: invoicedJobs.has(shipmentId) })),
        currencies: [...currencies],
      });
      for (const j of answer.jobs) rates.set(j.shipmentId, Object.fromEntries(j.rates.map((r) => [r.currency, r.rate])));
      if (answer.unreadable.length) log.warn("Co-Loading earnings: job rates not readable", { count: answer.unreadable.length });
    } catch (err) {
      log.warn(err, "Co-Loading earnings: the job rates could not be read");
    }

    return ids.map((shipmentId) => {
      const job = jobs.find((j) => j.shipmentId === shipmentId);
      return {
        shipmentId,
        ...coLoadingMoney(
          buys.filter((r) => r.shipmentId === shipmentId),
          sells.filter((r) => r.shipmentId === shipmentId),
          rates.get(shipmentId) ?? {},
          invoiced,
          // At which end of the route a local line of the box is: by the sailing's service's direction, as the Master
          // Job's lines are sorted - a house with a blank or wrong direction no longer puts its local lines on the
          // other end (Review money minor 15). Its own trade direction only where the service's is not given.
          job?.boxDirection ?? job?.tradeDirection ?? "",
          documented.credited,
        ),
      };
    });
  }

  /**
   * The cost lines of Co-Loading sailings' Master Jobs as their boxes' booking reads them (Test
   * Council S2-01): each Master Job's own lines, summed by the box cost they stand for, whether their
   * supplier invoice is in, and currency (lib/coLoadingMoney masterJobBoxLines). A Master Job of
   * another company has no lines here. A few Master Jobs at a time.
   */
  async masterJobLines(companyId: string, asked: CoLoadingMasterJobAsked[]): Promise<CoLoadingMasterJobLines[]> {
    const once = [...new Map(asked.map((a) => [a.masterJobId, a])).values()];
    const out: CoLoadingMasterJobLines[] = [];
    for (let i = 0; i < once.length; i += MASTER_JOBS_AT_ONCE) {
      const read = await Promise.all(
        once.slice(i, i + MASTER_JOBS_AT_ONCE).map(async (a) => ({
          masterJobId: a.masterJobId,
          lines: masterJobBoxLines(await masterJobCostRepository.list(companyId, a.masterJobId), a.direction, a.mode),
        })),
      );
      out.push(...read);
    }
    return out;
  }
}

export const coLoadingMoneyService = new CoLoadingMoneyService();
