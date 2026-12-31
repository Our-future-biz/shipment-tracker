import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import { billingQueueService } from "../services/billingQueue.service";
import { invoiceDocumentService } from "../services/invoiceDocument.service";
import type { BillingQueueCounts, BillingQueueItem, InvoiceDocItem, InvoicePreviewItem, QueueView } from "../interfaces/interfaces";

/**
 * Tax documents of a shipment: preview (nothing stored), issue, list, detail and credit
 * note. Every role may issue and credit (owner's decision, 2026-10-13).
 */

interface PreviewRequest {
  shipmentId: string;
  /** The money collected for a handling agent, on an invoice of its own to the consignee; left out, everything else. */
  collect?: boolean;
  /** Defaults to the customer linked to the shipment; of `collect`, to its consignee */
  customerId?: string;
  /** YYYY-MM-DD; defaults to ETA (import) / ETD (export) / today */
  duzp?: string;
}

interface PreviewResponse {
  preview: InvoicePreviewItem;
}

export const invoiceDocPreview = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/invoices/preview" },
  async (req: PreviewRequest): Promise<PreviewResponse> => {
    const actor = requireRole();
    const { shipmentId, ...params } = req;
    return { preview: await invoiceDocumentService.preview(shipmentId, actor.companyID, params) };
  },
);

interface IssueRequest {
  shipmentId: string;
  collect?: boolean;
  customerId?: string;
  duzp?: string;
  note?: string & MaxLen<4000>; // bytes; the service counts the characters
  /** Sent again on retry / double click: returns the invoice already issued instead of a second one */
  idempotencyKey?: string & MaxLen<200>;
  /** The total with VAT the user confirmed (the preview's gross): an invoice that would come to another one is refused */
  expectedGross?: number;
  /** The preview's stamp the user confirmed: an invoice that differs in anything they saw is refused, saying in what */
  expectedStamp?: string & MaxLen<500>;
}

interface InvoiceDocResponse {
  invoice: InvoiceDocItem;
}

export const invoiceDocIssue = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/invoices" },
  async (req: IssueRequest): Promise<InvoiceDocResponse> => {
    const actor = requireRole();
    const { shipmentId, ...params } = req;
    return { invoice: await invoiceDocumentService.issue(shipmentId, actor.companyID, actor.userID, params) };
  },
);

interface ListRequest {
  shipmentId: string;
}

interface ListResponse {
  invoices: InvoiceDocItem[];
}

export const invoiceDocList = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/:shipmentId/invoices" },
  async (req: ListRequest): Promise<ListResponse> => {
    const actor = requireRole();
    return { invoices: await invoiceDocumentService.list(req.shipmentId, actor.companyID) };
  },
);

interface GetRequest {
  invoiceId: string;
}

export const invoiceDocGet = api(
  { expose: true, auth: true, method: "GET", path: "/invoices/:invoiceId" },
  async (req: GetRequest): Promise<InvoiceDocResponse> => {
    const actor = requireRole();
    return { invoice: await invoiceDocumentService.get(req.invoiceId, actor.companyID) };
  },
);

interface CreditRequest {
  invoiceId: string;
  /** Why the invoice is reversed (printed on the credit note) */
  reason: string & MinLen<1> & MaxLen<2000>; // bytes; the service counts the characters
  idempotencyKey?: string & MaxLen<200>;
}

export const invoiceDocCredit = api(
  { expose: true, auth: true, method: "POST", path: "/invoices/:invoiceId/credit-note" },
  async (req: CreditRequest): Promise<InvoiceDocResponse> => {
    const actor = requireRole();
    return { invoice: await invoiceDocumentService.credit(req.invoiceId, actor.companyID, actor.userID, req.reason, req.idempotencyKey) };
  },
);

interface PdfRequest {
  invoiceId: string;
}

interface PdfResponse {
  fileName: string;
  /** The official stored PDF, base64 */
  contentBase64: string;
  sha256: string;
}

/**
 * The stored PDF of an invoice / credit note. Behind login and scoped to the company
 * (unlike shipment attachments, invoices are never served by a public URL).
 */
export const invoiceDocPdf = api(
  { expose: true, auth: true, method: "GET", path: "/invoices/:invoiceId/pdf" },
  async (req: PdfRequest): Promise<PdfResponse> => {
    const actor = requireRole();
    return invoiceDocumentService.pdf(req.invoiceId, actor.companyID);
  },
);

interface QueueRequest {
  /** Default to_bill; all = released for billing (Shipment Status Billing) or invoiced, not cancelled */
  view?: QueueView;
  search?: string & MaxLen<200>;
}

interface QueueResponse {
  queue: BillingQueueItem[];
  counts: BillingQueueCounts;
  /** More shipments match than are listed - narrow it with the search */
  truncated: boolean;
  /** The check "Invoiced, charges or credits open" only: how many older invoiced jobs it did not look at (0 = it looked at all). */
  notChecked: number;
  /**
   * The jobs with a charge added after their invoice could not be read just now: To bill and All (and their counts)
   * are without them (mock council S5-2). The page warns above the queue.
   */
  lateChargesNotRead: boolean;
}

/** The Invoicing queue: shipments by Shipment Status Billing / Invoicing Status, or both together, with the amounts to bill. */
export const invoiceQueue = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/queue" },
  async (req: QueueRequest): Promise<QueueResponse> => {
    const actor = requireRole();
    return billingQueueService.queue(actor.companyID, req.view ?? "to_bill", req.search);
  },
);
