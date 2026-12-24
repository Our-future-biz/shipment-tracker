import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { supplierInvoiceService } from "../services/supplierInvoice.service";

interface PaidSupplierInvoicesRequest {
  shipmentId: string & MaxLen<64>;
}

interface PaidSupplierInvoicesResponse {
  /** The numbers of the supplier invoices marked paid that bill a line of the job */
  invoiceNumbers: string[];
  /** The numbers of those approved and not paid yet */
  approvedNumbers: string[];
}

// Internal API of the shipments service: a job whose costs are on a supplier invoice approved or marked
// paid can't be deleted (Finance → Accounts Payable). Company from the caller's auth.
export const _internalPaidSupplierInvoices = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/paid-supplier-invoices/:shipmentId" },
  async ({ shipmentId }: PaidSupplierInvoicesRequest): Promise<PaidSupplierInvoicesResponse> => {
    const { paid, approved } = await supplierInvoiceService.decidedInvoicesOfShipment(getAuthData()!.companyID, shipmentId);
    return { invoiceNumbers: paid, approvedNumbers: approved };
  },
);
