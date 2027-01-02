import { APIError } from "encore.dev/api";
import { shipments } from "~encore/clients";
import { canDecideQuoteInquiry } from "../../../lib/salesPolicy";
import type { Actor } from "../../../lib/rbac";
import type { MasterJobResult } from "../interfaces/interfaces";
import { invoiceRepository } from "../repositories/invoice.repository";
import { jobCostTotalsService } from "./jobCostTotals.service";
import { czkRatesToday, masterJobIdOf } from "./masterJobCost.service";
import { moneyOfMasterJobs } from "./masterJobCostStates.service";

/** The most shipments one call of Shipments' job dates takes. */
const PER_CALL = 200;

const cents = (v: number) => Math.round(v * 100) / 100;

class MasterJobResultService {
  /**
   * What the master job earned: each shipment's selling, its own costs and its share of the master job's, and what no
   * shipment carries. Managers only (Council Outlay 17, D23): the buying costs themselves are everybody's, as before.
   */
  async get(actor: Actor, masterJobId: string): Promise<MasterJobResult> {
    if (!canDecideQuoteInquiry(actor.role)) throw APIError.permissionDenied("Only a manager sees what a master job earned");
    masterJobId = masterJobIdOf(masterJobId);
    const [money] = await moneyOfMasterJobs(actor.companyID, [masterJobId]);
    if (!money) throw APIError.notFound("Master job not found");
    const { houses } = money.masterJob;
    const ids = houses.map((h) => h.shipmentId);
    const batches = Array.from({ length: Math.ceil(ids.length / PER_CALL) }, (_, i) => ids.slice(i * PER_CALL, (i + 1) * PER_CALL));
    const [dates, billed, czkPer] = await Promise.all([
      Promise.all(batches.map((batch) => shipments._internalJobDates({ ids: batch }))),
      invoiceRepository.billedShipmentIds(ids, actor.companyID),
      money.leftOver.length ? czkRatesToday() : null,
    ]);
    const jobs = dates.flatMap((d) => d.jobs.map(({ salesPerson: _salesPerson, ...job }) => job));
    const cancelled = new Set(houses.filter((h) => h.cancelled).map((h) => h.shipmentId));
    const totals = new Map((await jobCostTotalsService.forMasterJobHouses(actor.companyID, masterJobId, jobs, cancelled)).map((t) => [t.shipmentId, t]));
    const rows = houses.flatMap((h) => {
      const of = totals.get(h.shipmentId);
      return of ? [{ ...of, jobNumber: h.jobNumber, cancelled: !!h.cancelled, leftBehind: !!h.leftBehind, billed: billed.has(h.shipmentId) }] : [];
    });
    const leftOver = money.leftOver.map((l) => {
      const rate = czkPer!(l.currency);
      return { ...l, czk: rate === null ? null : cents(Number(l.amount) * rate) };
    });
    const known = rows.every((r) => r.profitCzk !== null) && leftOver.every((l) => l.czk !== null);
    const profit = rows.reduce((sum, r) => sum + (r.profitCzk ?? 0), 0) - leftOver.reduce((sum, l) => sum + (l.czk ?? 0), 0);
    return { houses: rows, leftOver, profitCzk: known ? cents(profit) : null };
  }
}

export const masterJobResultService = new MasterJobResultService();
