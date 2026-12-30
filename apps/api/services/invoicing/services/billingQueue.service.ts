import { shipments } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import type { BillingQueueCounts, BillingQueueItem, QueueView } from "../interfaces/interfaces";
import { buildBillingQueue, byInvoiceNumber, countCreditsOwed, countInvoicedLines, countNotTicked } from "../lib/billingQueue";
import { defaultDuzp } from "../lib/invoiceCalc";
import { invoiceRepository } from "../repositories/invoice.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";

/** Queue views and the shipments-list filter behind each. */
export const QUEUE_VIEWS: Record<QueueView, string> = {
  all: "all",
  to_bill: "billing",
  not_invoiced: "not-invoiced",
  invoiced: "invoiced",
  unbilled_arrivals: "unbilled-arrivals",
  // the invoiced jobs, of which only those with a charge not on an invoice, or a credit owed, are kept
  invoiced_charges_open: "invoiced",
};

/** How many shipments one queue view shows at most (shipments are fetched 200 per page). */
const QUEUE_MAX = 1000;
/** How many invoiced jobs the check "Marked Invoiced, not every charge on an invoice" looks through, the newest first. */
const CHECK_SCAN_MAX = 5000;
/** How many jobs' selling lines and invoices are read in one go by that check. */
const CHECK_CHUNK = 1000;

type ListedShipment = Awaited<ReturnType<typeof shipments.shipmentList>>["data"][number];

/**
 * What the shipments are searched for: an invoice or credit note number is written after its job
 * ("INV2026CZ00000028-001"), and a shipment does not hold it, so the job's number is searched instead.
 */
export function queueSearch(typed: string | undefined): string | undefined {
  const q = typed?.trim();
  if (!q) return undefined;
  return /^(?:INV|CN)\d{4}(CZ[A-Z]*\d+)(?:-\d*)?$/i.exec(q)?.[1] ?? q;
}

/**
 * The shipments of a shipments-list filter, 200 per page (the list endpoint's maximum), newest first,
 * at most `max`: past it it is the oldest that are left out, never the latest. Also how many match.
 */
async function listedShipments(filter: string, search: string | undefined, max: number): Promise<{ listed: ListedShipment[]; total: number; lateChargesNotRead: boolean }> {
  const listed: ListedShipment[] = [];
  let total = 0;
  let lateChargesNotRead = false;
  do {
    const page = await shipments.shipmentList({ invoicing: filter, search, limit: 200, offset: listed.length, sortDirection: "desc" });
    total = page.pagination.total;
    if (page.lateChargesNotRead) lateChargesNotRead = true;
    listed.push(...page.data);
    if (page.data.length === 0) break;
  } while (listed.length < total && listed.length < max);
  return { listed, total, lateChargesNotRead };
}

/**
 * The one-time check of P16: of the jobs that read Invoiced (the newest CHECK_SCAN_MAX), those with a
 * charge on no open invoice - the queue's Lines Invoiced below its Selling Lines - or with a credit owed
 * (M3: a price lowered after the invoice, on no credit note yet; it leaves the job Invoiced, so it would
 * show nowhere else once the Money tab no longer reads the job). A job with no charge at all and nothing
 * owed has nothing left to do and is not listed.
 */
async function invoicedWithChargesOpen(companyId: string, search: string | undefined): Promise<{ listed: ListedShipment[]; scanned: number; total: number }> {
  const { listed, total } = await listedShipments(QUEUE_VIEWS.invoiced_charges_open, search, CHECK_SCAN_MAX);
  const open: ListedShipment[] = [];
  for (let i = 0; i < listed.length; i += CHECK_CHUNK) {
    const chunk = listed.slice(i, i + CHECK_CHUNK);
    const ids = chunk.map((s) => s.id);
    const [rows, openInvoices] = await Promise.all([sellingCostRepository.listLiveByShipments(ids, companyId), invoiceRepository.listOpenInvoicesWithSources(ids, companyId)]);
    const counts = countInvoicedLines(rows, openInvoices);
    const owed = countCreditsOwed(rows, openInvoices);
    open.push(...chunk.filter((s) => {
      const c = counts.get(s.id);
      return (!!c && c.invoiced < c.total) || (owed.get(s.id) ?? 0) > 0;
    }));
  }
  return { listed: open, scanned: listed.length, total };
}

export interface BillingQueue {
  queue: BillingQueueItem[];
  counts: BillingQueueCounts;
  truncated: boolean;
  /** The check of invoiced jobs only: how many older invoiced jobs it did not look at (0 = it looked at all). */
  notChecked: number;
  lateChargesNotRead: boolean;
}

class BillingQueueService {
  /**
   * The Invoicing queue. Which shipments are listed comes from the shipment itself
   * (owner's decision): "All shipments" = the jobs released for billing (Shipment Status Billing)
   * or invoiced, cancelled ones left out - and, as in To bill, every job with an open invoice and a
   * charge on no invoice (Q9); the unbilled arrivals are not released, so they are their own tab only.
   * "To bill" = Shipment Status Billing (or Billed without being Invoiced), not invoiced yet, every job
   * with an open invoice and a charge on no invoice, whatever its status (User Council B4, owner's answer
   * Q9), and every job whose invoice was credited or cancelled and waits to be billed again; "Not invoiced" /
   * "Invoiced" = Invoicing Status (the shipments list's invoicingPredicate). The selling lines add how
   * many wait to be billed, and the invoices issued. No exchange rate is read: the queue shows no amount to
   * bill, and one day the ČNB did not answer must not take the list away.
   */
  async queue(companyId: string, view: QueueView, search?: string): Promise<BillingQueue> {
    const q = queueSearch(search);
    // Whether a list or count went without the jobs with a charge added after their invoice (mock council S5-2).
    let lateChargesNotRead = false;
    const countOf = async (filter: string) => {
      const page = await shipments.shipmentList({ invoicing: filter, search: q, limit: 1 });
      if (page.lateChargesNotRead) lateChargesNotRead = true;
      return page.pagination.total;
    };

    // The shipments of this view, newest first: past QUEUE_MAX it is the oldest jobs that are left
    // out (the client is told), never the latest. The check reads every invoiced job up to its own
    // maximum and keeps those with a charge not on an invoice; how many it did not reach is told apart.
    const check = view === "invoiced_charges_open" ? await invoicedWithChargesOpen(companyId, q) : null;
    const viewed = check ? null : await listedShipments(QUEUE_VIEWS[view], q, QUEUE_MAX);
    if (viewed?.lateChargesNotRead) lateChargesNotRead = true;
    const { listed, total } = check ? { listed: check.listed, total: check.listed.length } : viewed!;
    // Shown oldest first, as before.
    listed.reverse();

    // Only the listed shipments' rows and invoices are read: the view shows no other.
    const shipmentIds = listed.map((s) => s.id);
    const [rows, openInvoices, all, toBill, notInvoiced, invoiced, unbilledArrivals] = await Promise.all([
      sellingCostRepository.listLiveByShipments(shipmentIds, companyId),
      invoiceRepository.listOpenInvoicesWithSources(shipmentIds, companyId),
      countOf(QUEUE_VIEWS.all),
      countOf(QUEUE_VIEWS.to_bill),
      countOf(QUEUE_VIEWS.not_invoiced),
      countOf(QUEUE_VIEWS.invoiced),
      countOf(QUEUE_VIEWS.unbilled_arrivals),
    ]);
    // The DUZP of each job's newest open invoice (the highest number).
    const invoiceDuzp = new Map<string, { number: string; duzp: string }>();
    for (const i of openInvoices) {
      const seen = invoiceDuzp.get(i.shipmentId);
      if (!seen || byInvoiceNumber(i.number, seen.number) > 0) invoiceDuzp.set(i.shipmentId, { number: i.number, duzp: i.duzp });
    }
    const today = businessDay(new Date());
    const lineCounts = countInvoicedLines(rows, openInvoices);
    const creditsOwed = countCreditsOwed(rows, openInvoices);
    const notTicked = countNotTicked(rows, openInvoices);
    const billing = new Map(buildBillingQueue({ rows: rows.filter((r) => r.invoice), openInvoices }).map((e) => [e.shipmentId, e]));

    const queue: BillingQueueItem[] = listed.map((s) => {
      const b = billing.get(s.id);
      return {
        shipmentId: s.id,
        jobNumber: s.jobNumber,
        customer: s.customer,
        shipper: s.shipper,
        consignee: s.consignee,
        customerId: s.customerId ?? null,
        department: s.department ?? "",
        houseBolType: s.houseBolType ?? "",
        masterBolType: s.masterBolType ?? "",
        originalsReceivedDate: s.originalsReceivedDate ?? null,
        telexReleaseReceivedDate: s.telexReleaseReceivedDate ?? null,
        carrierBlInHand: s.masterJobRelease ? !!(s.masterJobRelease.originalsReceivedDate || s.masterJobRelease.telexReleaseReceivedDate) : null,
        tradeDirection: s.tradeDirection,
        estimatedDeparture: s.estimatedDeparture,
        estimatedArrival: s.estimatedArrival,
        actualDeliveryDate: s.actualDeliveryDate ?? null,
        duzp: invoiceDuzp.get(s.id)?.duzp ?? defaultDuzp(s, today),
        shipmentStatus: s.status ?? "",
        invoicingStatus: s.invoicingStatus,
        billingState: b?.status ?? "none",
        rowsToBill: b?.rowsToBill ?? 0,
        invoiceNumbers: b?.invoiceNumbers ?? [],
        invoiced: b?.invoiced ?? [],
        sellingLines: lineCounts.get(s.id)?.total ?? 0,
        invoicedLines: lineCounts.get(s.id)?.invoiced ?? 0,
        creditsOwed: creditsOwed.get(s.id) ?? 0,
        notTickedLines: notTicked.get(s.id) ?? 0,
      };
    });
    const counts: BillingQueueCounts = { all, toBill, notInvoiced, invoiced, unbilledArrivals, ...(check ? { invoicedChargesOpen: check.listed.length } : {}) };
    return { queue, counts, truncated: total > listed.length, notChecked: check ? Math.max(0, check.total - check.scanned) : 0, lateChargesNotRead };
  }
}

export const billingQueueService = new BillingQueueService();
