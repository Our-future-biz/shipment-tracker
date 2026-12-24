import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { supplierInvoiceService } from "../services/supplierInvoice.service";

interface SupplierInvoiceOfDocumentRequest {
  attachmentId: string & MaxLen<64>;
}

interface SupplierInvoiceOfDocumentResponse {
  /** The approved or paid supplier invoice whose document it is; null when none */
  invoice: { invoiceNumber: string; paid: boolean } | null;
}

// Internal API of the shipments service: the document of a supplier invoice a manager approved, or that is paid,
// is not deleted from the job (Finance → Accounts Payable). Company from the caller's auth.
export const _internalSupplierInvoiceOfDocument = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/supplier-invoice-of-document/:attachmentId" },
  async ({ attachmentId }: SupplierInvoiceOfDocumentRequest): Promise<SupplierInvoiceOfDocumentResponse> => ({
    invoice: await supplierInvoiceService.approvedInvoiceOfDocument(getAuthData()!.companyID, attachmentId),
  }),
);
