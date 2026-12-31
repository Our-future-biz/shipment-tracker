import type { interfaces } from "@/lib/api/client";
import { round2 } from "@/lib/money";

// Which of a job's selling lines are invoiced: read by Finance → Invoicing and by the shipment's page.

type Doc = interfaces.InvoiceDocItem;

/** An open invoice: issued and not credited. A credit note never is one. */
export const isOpenInvoice = (d: Pick<Doc, "kind" | "status">) => d.kind === "invoice" && d.status === "issued";

/** An open invoice with nothing but money collected for an agent on it: the job is not billed by it (API invoice.repository ownOpenInvoice). */
export const onlyCollects = (d: Pick<Doc, "lines">, rows: readonly Pick<interfaces.SellingCostItem, "id" | "collect">[]) => {
  const collected = new Set(rows.filter((r) => r.collect).map((r) => r.id));
  return d.lines.length > 0 && d.lines.every((l) => !!l.sourceSellingCostId && collected.has(l.sourceSellingCostId));
};

type Billing = Pick<Doc, "kind" | "status" | "lines"> & Partial<Pick<Doc, "id" | "correctsInvoiceId">>;

/**
 * The documents that bill selling rows now (API invoice.repository billsNow): the open invoices, and
 * the partial credit notes of them - the negative rows such a credit note put on the shipment are
 * settled by it while the invoice stands. A credit note of an invoice credited to its end settles nothing.
 */
export function billingDocs<T extends Billing>(docs: readonly T[]): T[] {
  const open = new Set(docs.filter(isOpenInvoice).map((d) => d.id));
  return docs.filter((d) => isOpenInvoice(d) || (d.kind === "credit_note" && !!d.correctsInvoiceId && open.has(d.correctsInvoiceId)));
}

/** The selling rows on an open invoice (or on a partial credit note of one): billed already, so they are not on the next one. */
export function openInvoiceRowIds(docs: readonly Billing[]): Set<string> {
  return new Set(
    billingDocs(docs)
      .flatMap((d) => d.lines.map((l) => l.sourceSellingCostId))
      .filter((id): id is string => !!id),
  );
}

/** A quantity left empty counts as 1, as on the invoice (API invoiceCalc qtyOrOne). */
const qtyOrOne = (v: string | null | undefined) => {
  if (v === null || v === undefined || v.trim() === "") return 1;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Whether a selling line has a value (amount × quantity), as the invoice requires: one without is never invoiced, and
 * neither is one that comes to 0.00 (0.01 × 0.10).
 */
export const hasLineValue = (r: Pick<interfaces.SellingCostItem, "qty" | "amount">) => !!round2(Number(r.amount ?? 0) * qtyOrOne(r.qty));

/**
 * How many of a job's selling lines are on an open (issued, not credited) invoice, of all of
 * them. The same count as the queue's Lines Invoiced column (API lib/billingQueue countInvoicedLines):
 * a line with no value is left out, as it is never invoiced; so is a line below nothing on no open
 * invoice (a credit owed, not a charge) and the row a partial credit note put on the job (user council
 * B19: 5 charges and that row read "5/6").
 */
export function invoicedLineCount(
  sellingCosts: readonly (Pick<interfaces.SellingCostItem, "id" | "qty" | "amount"> & { sourceCreditNoteId?: string | null })[],
  docs: readonly (Pick<interfaces.InvoiceDocItem, "kind" | "status" | "lines"> & Partial<Pick<interfaces.InvoiceDocItem, "id" | "correctsInvoiceId">>)[],
): { invoiced: number; total: number } {
  const onOpenInvoice = openInvoiceRowIds(docs);
  const lines = sellingCosts.filter(
    (r) => hasLineValue(r) && !r.sourceCreditNoteId && (onOpenInvoice.has(r.id) || Number(r.amount ?? 0) * qtyOrOne(r.qty) > 0),
  );
  return { invoiced: lines.filter((r) => onOpenInvoice.has(r.id)).length, total: lines.length };
}

/**
 * Why a job started to be invoiced still reads Not Invoiced, or null when there is nothing to say: "1 of 2 - 1 line not
 * ticked for Invoice" (fault 22). A line taken off the invoice is a charge all the same: it leaves the selling total but
 * keeps the status back until it is invoiced or deleted. Nothing is said of a job whose charges just wait for their
 * first invoice.
 */
export function notInvoicedReason(
  sellingCosts: (Parameters<typeof invoicedLineCount>[0][number] & { invoice: boolean })[],
  docs: Parameters<typeof invoicedLineCount>[1],
): { text: string; title: string } | null {
  const { invoiced, total } = invoicedLineCount(sellingCosts, docs);
  if (invoiced >= total) return null;
  const all = invoicedLineCount(sellingCosts.filter((r) => r.invoice), docs);
  const unticked = total - invoiced - (all.total - all.invoiced);
  if (!invoiced && !unticked) return null;
  return {
    text: `${invoiced} of ${total}${unticked > 0 ? ` - ${unticked} line${unticked === 1 ? "" : "s"} not ticked for Invoice` : ""}`,
    title: `The shipment reads Invoiced once every selling line with an amount is on an invoice, ticked for Invoice or not. ${
      unticked > 0 ? "Tick and invoice the rest, or delete what will not be billed, on Costs Breakdown." : "Issue the invoice of the rest on Costs Breakdown."
    }`,
  };
}
