import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { haulierInvoiceService } from "../services/haulierInvoice.service";
import type { BankDocumentNames, BankPayableDocument, BankPaymentEntry } from "../interfaces/haulierInvoice.interfaces";

// Internal API of Invoicing's bank statements (Owl Council 4, step 8: payments read back). Invoicing keeps the bank's
// entries, Trucking its haulier invoices: what an entry paid is kept here, on the invoice, and nowhere else.

interface HaulierBankDocumentsRequest {
  /** The entries of the statement that are money out */
  entryIds: string[];
  /** Documents noted as paid on or after this day (by hand, or from another bank entry) are handed too (YYYY-MM-DD) */
  handSince: string;
}

interface HaulierBankDocumentsResponse {
  documents: BankPayableDocument[];
  /** More documents wait than are handed at once */
  cut: boolean;
}

export const _internalHaulierBankDocuments = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/haulier-invoices/bank-documents" },
  async ({ entryIds, handSince }: HaulierBankDocumentsRequest): Promise<HaulierBankDocumentsResponse> => haulierInvoiceService.bankDocuments(requireRole(), entryIds, handSince),
);

interface HaulierBankNamedRequest {
  names: BankDocumentNames;
}

interface HaulierBankNamedResponse {
  /** Each `from_bank`: Invoicing keeps the windowed read's copy of one it handed already (a document an entry asked about paid is `noted` there) */
  documents: BankPayableDocument[];
  /** More documents are named than are handed at once */
  cut: boolean;
}

// The documents paid from a bank entry that a statement's payments name again, whenever they were paid (re-review of
// system-29): asked after the windowed read, only for the entries whose answer they can change.
export const _internalHaulierBankNamed = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/haulier-invoices/bank-named" },
  async ({ names }: HaulierBankNamedRequest): Promise<HaulierBankNamedResponse> => haulierInvoiceService.bankNamedDocuments(requireRole(), names),
);

interface HaulierPaidFromBankRequest {
  entry: BankPaymentEntry;
  items: { id: string; version: number }[];
  reason?: string;
}

interface HaulierPaidFromBankResponse {
  /** False: nothing was noted, `reasons` ask for the manager's own reason first */
  noted: boolean;
  reasons: string[];
}

export const _internalHaulierPaidFromBank = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/haulier-invoices/paid-from-bank" },
  async ({ entry, items, reason }: HaulierPaidFromBankRequest): Promise<HaulierPaidFromBankResponse> => haulierInvoiceService.paidFromBank(requireRole(), entry, items, reason),
);
