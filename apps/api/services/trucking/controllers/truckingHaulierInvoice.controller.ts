import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { haulierInvoiceService } from "../services/haulierInvoice.service";
import { exportToPohoda, notInPohoda, pohodaExportFile, pohodaExports } from "../services/pohodaExport.service";
import type { HaulierPohodaExport, HaulierPohodaExportItem, PohodaNotExported } from "../interfaces/haulierInvoice.interfaces";
import type { FileDownload } from "../interfaces/interfaces";
import type {
  HaulierInvoice,
  HaulierInvoiceCandidate,
  HaulierInvoiceCounts,
  HaulierInvoiceLineInput,
  HaulierInvoiceStatus,
  HaulierInvoiceView,
  HaulierInvoiceViewCounts,
} from "../interfaces/haulierInvoice.interfaces";

// Haulier invoices (Phase 6 B). Any user enters and corrects them; a manager approves one with a
// difference or rejects one, with a reason. Approval is refused for everyone while the haulier
// fails the VAT bank-account check (ručení za DPH).

interface HaulierInvoiceBody {
  haulierCustomerId: string;
  invoiceNumber: string;
  /** YYYY-MM-DD */
  issueDate: string;
  /** The due date printed on the invoice; ours counts the haulier's agreed days from receivedOn */
  dueDate: string | null;
  /** The day we received the invoice (YYYY-MM-DD; today when not given) */
  receivedOn?: string | null;
  /** Date of taxable supply */
  duzp: string | null;
  currency: "CZK" | "EUR";
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  /** "prefix-number/bank" or IBAN, as on the invoice */
  bankAccount: string;
  /** The copy of the invoice: PDF or photo, at most 10 MB. No payment is approved without it */
  fileName?: string;
  fileBase64?: string;
  lines: HaulierInvoiceLineInput[];
}

interface HaulierInvoiceResponse {
  invoice: HaulierInvoice;
}

export const truckingHaulierInvoiceCreate = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices", bodyLimit: 15 * 1024 * 1024 },
  async (req: HaulierInvoiceBody): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.create(requireRole(), req) };
  },
);

interface HaulierCreditNoteRequest {
  /** The approved invoice the credit note gives part of back */
  id: string;
  /** The credit note's own number */
  invoiceNumber: string;
  /** YYYY-MM-DD */
  issueDate: string;
  /** The day we received it (YYYY-MM-DD); today when not given */
  receivedOn?: string | null;
  /** Datum uskutečnění zdanitelného plnění of the correction; a VAT payer's credit note needs it */
  duzp: string | null;
  /** What it gives back (positive), without VAT, its VAT and with VAT */
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  /** Its copy: PDF or photo, at most 10 MB. No credit note is approved without it */
  fileName?: string;
  fileBase64?: string;
  /** Each trip or delivery of the invoice it gives back on, with how much (`invoiced`) */
  lines: HaulierInvoiceLineInput[];
}

// Any user enters the haulier's credit note to an approved invoice (Owl Council 3, F4 · H4 · F7): an exact match
// of the credit owed for claims accepted since is approved at once, anything else waits for a manager. It is then
// corrected, approved, rejected and noted as settled through the invoice endpoints, by its own id.
export const truckingHaulierCreditNoteCreate = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/credit-notes", bodyLimit: 15 * 1024 * 1024 },
  async ({ id, ...req }: HaulierCreditNoteRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.createCreditNote(requireRole(), id, req) };
  },
);

interface HaulierInvoiceUpdateRequest extends HaulierInvoiceBody {
  id: string;
  /** The version read; a save on top of a newer one is refused with 409 */
  version: number;
}

// DRAFT, NEEDS_APPROVAL or BLOCKED only; the status is worked out again.
export const truckingHaulierInvoiceUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/haulier-invoices/:id", bodyLimit: 15 * 1024 * 1024 },
  async ({ id, ...req }: HaulierInvoiceUpdateRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.update(requireRole(), id, req) };
  },
);

interface HaulierInvoiceIdRequest {
  id: string;
}

export const truckingHaulierInvoiceGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/haulier-invoices/:id" },
  async ({ id }: HaulierInvoiceIdRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.get(requireRole(), id) };
  },
);

interface HaulierInvoiceListRequest {
  status?: HaulierInvoiceStatus;
  /** Instead of a status: invoices to pay, overdue ones, or documents that never went to Pohoda */
  view?: HaulierInvoiceView;
  haulierCustomerId?: string;
}

interface HaulierInvoiceListResponse {
  invoices: HaulierInvoice[];
  /** How many of the newest invoices were read (at most 1000) */
  listed: number;
  /** How many invoices the status or view, and haulier match, listed or not */
  total: number;
  /** More invoices match than were read: the oldest are not listed */
  truncated: boolean;
  /** Every status counted over all the haulier's (or all) invoices, not only those listed */
  counts: HaulierInvoiceCounts;
  /** Every view counted the same way */
  views: HaulierInvoiceViewCounts;
}

export const truckingHaulierInvoiceList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/haulier-invoices" },
  async (req: HaulierInvoiceListRequest): Promise<HaulierInvoiceListResponse> => {
    return haulierInvoiceService.list(requireRole(), req);
  },
);

interface HaulierInvoiceCandidatesRequest {
  haulierCustomerId: string;
}

interface HaulierInvoiceCandidatesResponse {
  targets: HaulierInvoiceCandidate[];
}

// The haulier's done trips and partner deliveries not yet on an approved invoice.
export const truckingHaulierInvoiceCandidates = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/haulier-invoices/candidates" },
  async ({ haulierCustomerId }: HaulierInvoiceCandidatesRequest): Promise<HaulierInvoiceCandidatesResponse> => {
    return { targets: await haulierInvoiceService.candidates(requireRole(), haulierCustomerId) };
  },
);

interface HaulierInvoiceReasonRequest {
  id: string;
  reason: string;
}

interface HaulierInvoiceApproveRequest {
  id: string;
  reason: string;
  /**
   * Asked when a line is above its expected cost (Owl Council 3, F8): RECHARGE to the customer under
   * a road charge code, CLAIM back from the haulier, or ABSORB
   */
  difference?: { action: "RECHARGE" | "CLAIM" | "ABSORB"; chargeCode?: string | null } | null;
  /**
   * The hold reasons the page showed the manager (Review 3 R3A-1): the approval is refused when the POD or the delivery
   * exceptions changed since - reload and look again
   */
  seenHoldReasons?: string[];
}

// Manager; refused while BLOCKED (for everyone).
export const truckingHaulierInvoiceApprove = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/approve" },
  async ({ id, reason, difference, seenHoldReasons }: HaulierInvoiceApproveRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.approve(requireRole(), id, reason, difference ?? null, seenHoldReasons) };
  },
);

// Manager.
export const truckingHaulierInvoiceReject = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/reject" },
  async ({ id, reason }: HaulierInvoiceReasonRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.reject(requireRole(), id, reason) };
  },
);

interface HaulierInvoicePaidRequest {
  id: string;
  /** The day it was paid, YYYY-MM-DD; today when left out */
  paidOn?: string;
  /**
   * Needed only while the invoice says why it may not be paid (its payReasons, worked out on the day
   * paid): why it was paid all the same. Kept in its history (Owl Council 3, D14 (a), H1).
   */
  reason?: string;
}

// Manager; an approved invoice only (Council Outlay 7, step 6b). Checked again on the day paid.
export const truckingHaulierInvoicePaid = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/paid" },
  async ({ id, paidOn, reason }: HaulierInvoicePaidRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.markPaid(requireRole(), id, paidOn, reason) };
  },
);

interface HaulierInvoicePohodaByHandRequest {
  id: string;
  /** true: entered in Pohoda by hand; false: take that mark back */
  entered: boolean;
  reason: string;
}

// Manager, with a reason (Review 3 R3A-3): an approved document the export leaves out was entered in Pohoda by hand.
export const truckingHaulierInvoicePohodaByHand = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/pohoda-by-hand" },
  async ({ id, entered, reason }: HaulierInvoicePohodaByHandRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.pohodaByHand(requireRole(), id, entered === true, reason) };
  },
);

// Manager, with a reason: a payment noted by mistake.
export const truckingHaulierInvoiceUnpaid = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/haulier-invoices/:id/unpaid" },
  async ({ id, reason }: HaulierInvoiceReasonRequest): Promise<HaulierInvoiceResponse> => {
    return { invoice: await haulierInvoiceService.markUnpaid(requireRole(), id, reason) };
  },
);

interface HaulierInvoiceFileResponse {
  file: FileDownload;
}

export const truckingHaulierInvoiceFile = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/haulier-invoices/:id/file" },
  async ({ id }: HaulierInvoiceIdRequest): Promise<HaulierInvoiceFileResponse> => {
    return { file: await haulierInvoiceService.file(requireRole(), id) };
  },
);

interface TruckingPohodaExportRequest {
  /** The first DUZP day (YYYY-MM-DD) */
  from: string;
  /** The last DUZP day (YYYY-MM-DD) */
  to: string;
  /** Put in again what an earlier export carried */
  includeExported?: boolean;
  /** Take in the approved documents with an earlier DUZP that never went in an export (on unless false; Test Council S11-04) */
  includeEarlier?: boolean;
}

// A manager exports the approved haulier invoices and credit notes of the DUZP days to Pohoda as received documents
// (Owl Council 3, D13); the export and its file are recorded.
export const truckingPohodaExport = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/pohoda-exports" },
  async (req: TruckingPohodaExportRequest): Promise<{ export: HaulierPohodaExport }> => {
    return { export: await exportToPohoda(requireRole(), req) };
  },
);

// The exports made, newest first (a manager).
export const truckingPohodaExportList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/pohoda-exports" },
  async (): Promise<{ exports: HaulierPohodaExportItem[] }> => {
    return { exports: await pohodaExports(requireRole()) };
  },
);

interface PohodaNotExportedResponse {
  documents: PohodaNotExported[];
  /** More than are listed (at most 500) */
  truncated: boolean;
}

// The approved invoices and credit notes in no export yet (a manager; Test Council S11-04).
export const truckingPohodaNotExported = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/pohoda-not-exported" },
  async (): Promise<PohodaNotExportedResponse> => {
    return notInPohoda(requireRole());
  },
);

// An export's file again, the same bytes (a manager).
export const truckingPohodaExportFile = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/pohoda-exports/:id" },
  async ({ id }: { id: string }): Promise<{ file: FileDownload }> => {
    return { file: await pohodaExportFile(requireRole(), id) };
  },
);
