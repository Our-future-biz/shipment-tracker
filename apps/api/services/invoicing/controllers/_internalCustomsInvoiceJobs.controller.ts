import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { customsInvoicingService } from "../services/customsInvoicing.service";

interface CustomsInvoiceJobsResponse {
  /** The jobs whose customs invoice number holds the text, the newest first, at most CUSTOMS_INVOICE_JOB_LIMIT. */
  shipmentIds: string[];
}

// Internal API of the shipments service: its search finds a job by the number of its customs invoice (Customs →
// Invoicing), which is kept here. Read only. Company from the caller's auth.
export const _internalCustomsInvoiceJobs = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/customs-invoice-jobs" },
  async (input: { q: string }): Promise<CustomsInvoiceJobsResponse> => ({
    shipmentIds: await customsInvoicingService.jobsWithNumber(getAuthData()!.companyID, input.q),
  }),
);
