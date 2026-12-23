import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { supplierInvoiceService } from "../services/supplierInvoice.service";

interface SupplierOpenInvoiceCountRequest {
  customerId: string & MaxLen<64>;
}

interface SupplierOpenInvoiceCountResponse {
  /** Its invoices and credit notes on Finance → Accounts Payable not paid and not refused */
  count: number;
}

// Internal API of the customers service: a supplier is not deleted while an invoice of it waits to be approved or
// paid. Trucking's haulier invoices are counted by Trucking. Company from the caller's auth.
export const _internalSupplierOpenInvoiceCount = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/supplier-open-invoice-count/:customerId" },
  async ({ customerId }: SupplierOpenInvoiceCountRequest): Promise<SupplierOpenInvoiceCountResponse> => ({
    count: await supplierInvoiceService.openCountOfSupplier(getAuthData()!.companyID, customerId),
  }),
);
