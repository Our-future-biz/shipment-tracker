import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { leavesItsInvoice } from "../lib/billedLock";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";

// A supplier invoice number typed on a job's or a master job's line may put the line on an invoice others are on too:
// the save goes through, as one invoice for several jobs is common, and answers where else that invoice is.

type NamesInvoice = Parameters<typeof leavesItsInvoice>[0] & { vendor?: string };

/** Whether a save typed the line's invoice number or supplier anew. */
export const namesItsInvoice = (changes: NamesInvoice, current: NamesInvoice): boolean =>
  leavesItsInvoice(changes, current) || (changes.vendor !== undefined && changes.vendor !== current.vendor);

/** The numbers of the other master jobs among these lines. */
async function otherMasterJobs(lines: { masterJobId: string }[], masterJobId: string): Promise<string[]> {
  const ids = [...new Set(lines.map((l) => l.masterJobId).filter((id) => id !== masterJobId))];
  return ids.length ? (await shipments._internalMasterJobBasics({ ids })).masterJobs.map((m) => m.mczNumber) : [];
}

/**
 * Where else a supplier invoice is, to warn of it (interfaces: invoiceAlsoOn): the numbers of its other jobs, and its
 * master jobs - by number from a master job, as "a Master Job" from a job. A master job's shares on the jobs are its own
 * line, so they are not named. Never stops the save it goes with.
 */
export async function invoiceAlsoOn(companyId: string, supplierInvoiceId: string, from: { shipmentId: string } | { masterJobId: string }): Promise<string[]> {
  try {
    const [lines, masterLines] = await Promise.all([
      supplierInvoiceRepository.costLinesOf(companyId, [supplierInvoiceId]),
      supplierInvoiceRepository.masterLinesOf(companyId, [supplierInvoiceId]),
    ]);
    const own = "shipmentId" in from ? from.shipmentId : null;
    const ids = [...new Set(lines.filter((l) => l.shipmentId !== own && !l.sourceMasterJobRef).map((l) => l.shipmentId))];
    const jobs = ids.length ? (await shipments._internalShipmentBasics({ ids })).shipments.map((s) => s.jobNumber) : [];
    const masterJobs = "masterJobId" in from ? await otherMasterJobs(masterLines, from.masterJobId) : masterLines.length ? ["a Master Job"] : [];
    return [...jobs, ...masterJobs];
  } catch (err) {
    log.warn(err, "the other jobs of a supplier invoice could not be read", { ...from });
    return [];
  }
}
