import { shipments } from "~encore/clients";
import type { MasterJobCostState, MasterJobLeftOver } from "../interfaces/interfaces";
import { costStateOf, leftOverOf } from "../lib/masterJobLeftOver";
import { quotedShares } from "../lib/quoteStanding";
import { masterJobRefPrefix, splitStandingOf, splitStateOf, type CarriedShare } from "../lib/masterJobSplit";
import type { InvoiceCostRecord } from "../schemas/invoiceCost.schema";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { masterJobCostRepository } from "../repositories/masterJobCost.repository";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";
import { truckingLinesRepository } from "../repositories/truckingLines.repository";
import { codesOfLines, fromElsewhere, splitFrom, splitRows } from "./masterJobCost.service";

/** The most master jobs one call of Shipments takes. */
const PER_CALL = 500;

type MasterJob = Awaited<ReturnType<typeof shipments._internalMasterJobsForCosts>>["masterJobs"][number];

/** Where one master job's costs are, and what of them no shipment carries. */
export interface MasterJobMoney {
  masterJob: MasterJob;
  state: MasterJobCostState;
  leftOver: MasterJobLeftOver[];
}

const carriedOf = (rows: readonly InvoiceCostRecord[], masterJobId: string): CarriedShare[] =>
  rows.map((r) => ({
    lineId: r.sourceMasterJobRef!.slice(masterJobRefPrefix(masterJobId).length),
    shipmentId: r.shipmentId,
    est: r.estAmount,
    estCurrency: r.estCurrency,
    real: r.realAmount,
    realCurrency: r.realCurrency,
  }));

/**
 * The costs of many master jobs at once, judged by the rules of one (masterJobCostService): the same split and the same
 * look at what the shipments carry, read in a fixed number of queries for each batch. One deleted, or of another
 * company, is left out, and one not `wanted`.
 */
export async function moneyOfMasterJobs(companyId: string, masterJobIds: readonly string[], wanted: (masterJob: MasterJob) => boolean = () => true): Promise<MasterJobMoney[]> {
  const ids = [...new Set(masterJobIds.map((id) => id.toLowerCase()))];
  const out: MasterJobMoney[] = [];
  for (let from = 0; from < ids.length; from += PER_CALL) out.push(...(await moneyOfBatch(companyId, ids.slice(from, from + PER_CALL), wanted)));
  return out;
}

async function moneyOfBatch(companyId: string, masterJobIds: string[], wanted: (masterJob: MasterJob) => boolean): Promise<MasterJobMoney[]> {
  const masterJobs = (await shipments._internalMasterJobsForCosts({ masterJobIds })).masterJobs.filter(wanted);
  if (!masterJobs.length) return [];
  const ids = masterJobs.map((m) => m.id);
  const shipmentIds = masterJobs.flatMap((m) => m.houses.map((h) => h.shipmentId));
  const linesOf = await masterJobCostRepository.listMany(companyId, ids);
  const lines = [...linesOf.values()].flat();
  const [facts, quotes, keptByTrucking, paidOn] = await Promise.all([
    masterJobCostRepository.splitFactsOf(companyId, ids, shipmentIds),
    invoiceCostRepository.quoteStandingOf(companyId, shipmentIds),
    truckingLinesRepository.keptBuyingCodes(companyId, shipmentIds, codesOfLines(lines)),
    supplierInvoiceRepository.paidDays(companyId, [...new Set(lines.flatMap((l) => l.supplierInvoiceId ?? []))]),
  ]);
  return masterJobs.map((masterJob) => {
    const [own, now, { houses }] = [linesOf.get(masterJob.id) ?? [], facts.get(masterJob.id)!, masterJob];
    const written = carriedOf(now.written, masterJob.id);
    const given = { carried: written.filter((c) => now.billed.has(c.shipmentId)), billed: now.billed, quotes, keptByTrucking };
    const split = splitFrom(given, own, houses);
    const standing = splitStandingOf(splitStateOf(now, splitRows(masterJob.id, own, [...split.shares, ...split.wouldGet], paidOn)));
    const lineById = new Map(own.map((l) => [l.id, l]));
    const has = fromElsewhere(given);
    const carries = new Set(written.map((c) => `${c.lineId} ${c.shipmentId}`));
    const quoted = quotedShares(own, houses, quotes.estimates, (line, id) => carries.has(`${line.id} ${id}`) || has(line, id).real);
    const leftOver = leftOverOf(own, houses, { written, billed: now.billed, elsewhere: (lineId, shipmentId) => has(lineById.get(lineId)!, shipmentId), quoted });
    return { masterJob, state: costStateOf(masterJob.id, own, standing, houses, now.billed, leftOver), leftOver };
  });
}
