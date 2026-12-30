import { APIError } from "encore.dev/api";
import { fx, shipments } from "~encore/clients";
import { jobProfitAccess } from "../../../lib/jobProfitAccess";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import type { Actor } from "../../../lib/rbac";
import { JOB_PROFIT_REFUSAL } from "../../../lib/salesPolicy";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { invoiceRepository } from "../repositories/invoice.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { masterJobCostRepository } from "../repositories/masterJobCost.repository";
import { buildJobProfit, buildMasterCosts, inReport, type MonthAverages, type ReportMasterJob, type ReportShipment } from "../lib/jobProfitReport";
import type { JobProfitReport, MonthSummary } from "../interfaces/interfaces";
import { moneyOfMasterJobs } from "./masterJobCostStates.service";

const PAGE = 200;

// The shipments of the caller's company the list endpoint gives, a page of 200 at a time: every one, or
// only those whose Sales Person is `salesPerson` (an e-mail).
async function allShipments(salesPerson: string | null): Promise<ReportShipment[]> {
  const out: ReportShipment[] = [];
  let read = 0;
  for (let offset = 0; ; offset += PAGE) {
    const res = await shipments.shipmentList({ limit: PAGE, offset });
    read += res.data.length;
    for (const s of res.data) {
      if (salesPerson !== null && personEmail(s.salesPerson) !== salesPerson) continue;
      out.push({
        id: s.id,
        jobNumber: s.jobNumber,
        customer: s.customer ?? "",
        freightMode: s.freightMode ?? "",
        status: s.status ?? "",
        tradeDirection: s.tradeDirection ?? "",
        estimatedArrival: s.estimatedArrival,
        estimatedDeparture: s.estimatedDeparture,
        actualArrival: s.actualArrival,
        actualDeparture: s.actualDeparture,
        department: s.department,
        actualDeliveryDate: s.actualDeliveryDate,
        plannedDeliveryDate: s.plannedDeliveryDate,
      });
    }
    if (res.data.length < PAGE || read >= res.pagination.total) return out;
  }
}

// ČNB monthly averages (all currencies, no ROE) for every month from..to.
async function monthAverages(from: string, to: string): Promise<{ map: MonthAverages; final: Map<string, boolean> }> {
  const map: MonthAverages = new Map();
  const final = new Map<string, boolean>();
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const res = await fx.fxAverages({ year: y, all: true });
    for (const p of res.periods) {
      if (p.type !== "month") continue;
      map.set(p.key, Object.fromEntries(p.averages.map((a) => [a.currency, a.average])));
      final.set(p.key, p.final);
    }
  }
  return { map, final };
}

/** The company's master jobs of the report's months with what no shipment carries of their costs. */
async function masterCosts(companyId: string, from: string, to: string): Promise<ReportMasterJob[]> {
  const money = await moneyOfMasterJobs(companyId, await masterJobCostRepository.masterJobsWithCosts(companyId), (m) => inReport(m, from, to));
  return money.map(({ masterJob, leftOver }) => ({ ...masterJob, leftOver }));
}

const cents = (v: number) => Math.round(v * 100) / 100;

class JobProfitReportService {
  /**
   * Job revenue, cost and profit in CZK at each month's fixed ČNB average; from/to are YYYY-MM. Every job
   * for a manager, those naming the caller as Sales Person for Sales, refused to everybody else (owner's
   * decision, 22 Dec 2026).
   */
  async build(actor: Actor, from: string, to: string): Promise<JobProfitReport> {
    const companyId = actor.companyID;
    const { scope, email } = await jobProfitAccess(actor);
    if (scope === "none" || (scope === "own" && !email)) throw APIError.permissionDenied(JOB_PROFIT_REFUSAL);
    if (from > to) throw APIError.invalidArgument("The first month must not be after the last one");
    const ships = await allShipments(scope === "own" ? personEmail(email) : null);
    const ids = ships.map((s) => s.id);
    const [buys, sells, documented, avg, masterJobs] = await Promise.all([
      invoiceCostRepository.listByShipmentIds(companyId, ids),
      sellingCostRepository.listByShipmentIds(companyId, ids),
      invoiceRepository.documentedSellingRows(ids, companyId),
      monthAverages(from, to),
      // Whose costs they are is nobody's of Sales: only a report of every job has them.
      scope === "own" ? [] : masterCosts(companyId, from, to),
    ]);

    const { rows, undated } = buildJobProfit(ships, buys, sells, documented, avg.map, from, to);
    const uncarried = buildMasterCosts(masterJobs, avg.map, from, to);

    const byMonth = new Map<string, MonthSummary>();
    const summaryOf = (month: string): MonthSummary =>
      byMonth.get(month) ?? {
        month,
        jobs: 0,
        revenueCzk: 0,
        costCzk: 0,
        profitCzk: 0,
        masterCostCzk: 0,
        final: avg.final.get(month) ?? false,
        averages: ["EUR", "USD"].flatMap((c) => {
          const a = avg.map.get(month)?.[c];
          return a ? [{ currency: c, average: a }] : [];
        }),
      };
    for (const r of rows) {
      const m = summaryOf(r.month);
      if (!r.cancelled) m.jobs += 1;
      m.revenueCzk += r.revenueCzk;
      m.costCzk += r.costCzk;
      m.profitCzk += r.profitCzk;
      byMonth.set(r.month, m);
    }
    for (const r of uncarried.rows) {
      const m = summaryOf(r.month);
      m.masterCostCzk += r.costCzk;
      byMonth.set(r.month, m);
    }
    const months = [...byMonth.values()]
      .map((m) => ({ ...m, revenueCzk: cents(m.revenueCzk), costCzk: cents(m.costCzk), profitCzk: cents(m.profitCzk), masterCostCzk: cents(m.masterCostCzk) }))
      .sort((a, b) => b.month.localeCompare(a.month));
    return { from, to, scope: scope === "own" ? "own" : "all", rows, months, undated, masterCosts: uncarried.rows, masterCostsUndated: uncarried.undated };
  }
}

export const jobProfitReportService = new JobProfitReportService();
