import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import type { InvoiceElsewhere } from "../interfaces/interfaces";
import { leavesItsInvoice } from "../lib/billedLock";
import { sameNumberOf } from "../lib/supplierInvoices";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";

// A supplier invoice number typed on a job's or a master job's line may put the line on an invoice others are on too:
// the save goes through, as one invoice for several jobs is common, and answers where else that invoice is.

/** The job or the master job the line is on. */
type Origin = { shipmentId: string } | { masterJobId: string };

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
 * Where else these supplier invoices are: the numbers of their other jobs, and their master jobs - by number from a
 * master job, as "a Master Job" from a job. A master job's shares on the jobs are its own line, so they are not named.
 */
async function othersOn(companyId: string, invoiceIds: string[], from: Origin): Promise<string[]> {
  if (!invoiceIds.length) return [];
  const [lines, masterLines] = await Promise.all([
    supplierInvoiceRepository.costLinesOf(companyId, invoiceIds),
    supplierInvoiceRepository.masterLinesOf(companyId, invoiceIds),
  ]);
  const own = "shipmentId" in from ? from.shipmentId : null;
  const ids = [...new Set(lines.filter((l) => l.shipmentId !== own && !l.sourceMasterJobRef).map((l) => l.shipmentId))];
  const jobs = ids.length ? (await shipments._internalShipmentBasics({ ids })).shipments.map((s) => s.jobNumber) : [];
  const masterJobs = "masterJobId" in from ? await otherMasterJobs(masterLines, from.masterJobId) : masterLines.length ? ["a Master Job"] : [];
  return [...jobs, ...masterJobs];
}

/**
 * The same supplier's other invoices of this number: one linked to its supplier, the other under a typed name, as
 * Accounts Payable marks them ("typed", sameNumberOf). A master job's line always names its supplier by text only.
 */
async function typedTwinsOf(companyId: string, supplierInvoiceId: string): Promise<string[]> {
  const invoice = await supplierInvoiceRepository.byId(companyId, supplierInvoiceId);
  if (!invoice) return [];
  const others = await supplierInvoiceRepository.withNumbers(companyId, [invoice.numberKey]);
  return others.filter((o) => sameNumberOf(invoice, "", [o]) === "typed").map((o) => o.id);
}

/**
 * Where else the invoice a line was put on is, to warn of it (interfaces: invoiceAlsoOn, invoiceTwiceOn); only what
 * there is to say. Never stops the save it goes with.
 */
export async function invoiceElsewhere(companyId: string, supplierInvoiceId: string, from: Origin): Promise<InvoiceElsewhere> {
  try {
    const [alsoOn, twiceOn] = await Promise.all([
      othersOn(companyId, [supplierInvoiceId], from),
      typedTwinsOf(companyId, supplierInvoiceId).then((ids) => othersOn(companyId, ids, from)),
    ]);
    return { ...(alsoOn.length ? { invoiceAlsoOn: alsoOn } : {}), ...(twiceOn.length ? { invoiceTwiceOn: twiceOn } : {}) };
  } catch (err) {
    log.warn(err, "the other jobs of a supplier invoice could not be read", { ...from });
    return {};
  }
}
