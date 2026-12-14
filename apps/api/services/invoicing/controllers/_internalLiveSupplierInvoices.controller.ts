import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { supplierInvoiceService } from "../services/supplierInvoice.service";

interface LiveSupplierInvoicesRequest {
  /** Supplier invoice ids to look up */
  ids: string[] & MaxLen<100>;
}

interface LiveSupplierInvoicesResponse {
  /** Those of the ids that name a live supplier invoice of the caller's company (lower case) */
  ids: string[];
}

// Internal API of the shipments service: a claim on costs names a supplier invoice of the company that is still
// there, not any id of the right form (SHP-2375). Company from the caller's auth.
export const _internalLiveSupplierInvoices = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/supplier-invoices/live" },
  async ({ ids }: LiveSupplierInvoicesRequest): Promise<LiveSupplierInvoicesResponse> => ({
    ids: await supplierInvoiceService.liveInvoiceIds(getAuthData()!.companyID, ids),
  }),
);
