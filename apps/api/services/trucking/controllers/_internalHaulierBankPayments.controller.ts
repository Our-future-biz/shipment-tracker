import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { haulierInvoiceService } from "../services/haulierInvoice.service";
import type { BankDocumentNames, BankPayableDocument, BankPaymentEntry } from "../interfaces/haulierInvoice.interfaces";

// Internal API of Invoicing's bank statements (Owl Council 4, step 8: payments read back). Invoicing keeps the bank's
// entries, Trucking its haulier invoices: what an entry paid is kept here, on the invoice, and nowhere else.

interface HaulierBankDocumentsRequest {
  /** The entries of the statement that are money out */
  entryIds: string[];
  /** Documents noted as paid by hand on or after this day are handed too (YYYY-MM-DD) */
  handSince: string;
  /** Documents noted as paid from another bank entry are handed too when these name them, whenever they were paid */
  names: BankDocumentNames;
}

interface HaulierBankDocumentsResponse {
  documents: BankPayableDocument[];
  /** More documents wait than are handed at once */
  cut: boolean;
}

export const _internalHaulierBankDocuments = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/haulier-invoices/bank-documents" },
  async ({ entryIds, handSince, names }: HaulierBankDocumentsRequest): Promise<HaulierBankDocumentsResponse> => haulierInvoiceService.bankDocuments(requireRole(), entryIds, handSince, names),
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
