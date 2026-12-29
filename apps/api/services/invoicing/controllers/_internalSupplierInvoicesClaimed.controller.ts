import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { supplierInvoiceService } from "../services/supplierInvoice.service";

/** An open claim on costs that is tied to no supplier invoice but has a number typed on it. */
interface NumberedClaim {
  id: string;
  invoiceNumber: string;
  /** When it was raised (ISO). */
  createdAt: string;
}

interface SupplierInvoicesClaimedRequest {
  shipmentId: string;
  /** The Master Job the shipment is on: its invoices are the shipment's too. */
  masterJobId?: string;
  claims: NumberedClaim[] & MaxLen<500>;
}

interface SupplierInvoicesClaimedResponse {
  /** The claims whose number is that of an unpaid supplier invoice of the job, with that invoice. */
  held: { claimId: string; supplierInvoiceId: string }[];
}

// Internal API of the shipments service: which claims hold a supplier invoice's payment by their number alone, by the
// rule Accounts Payable holds it, so the Claim tab says so too (system-31 fault 49). Company from the caller's auth.
export const _internalSupplierInvoicesClaimed = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/supplier-invoices/claimed" },
  async ({ shipmentId, masterJobId, claims }: SupplierInvoicesClaimedRequest): Promise<SupplierInvoicesClaimedResponse> => ({
    held: await supplierInvoiceService.claimedByNumber(getAuthData()!.companyID, shipmentId, masterJobId ?? null, claims),
  }),
);
