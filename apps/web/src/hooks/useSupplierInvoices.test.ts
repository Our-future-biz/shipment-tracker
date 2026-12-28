import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { supplierInvoiceKeys } from "./supplierInvoiceKeys";
import { customerShipmentFinancialsKeys } from "./useCustomerShipmentFinancials";
import { INVOICE_KEYS } from "./useInvoiceQueue";
import { invoicingKey } from "./useInvoicing";
import { refreshSupplierLinesWritten } from "./useSupplierInvoices";

// An invoice read in Document Reading refreshed only Accounts Payable and the jobs' costs: the shipments list,
// the Invoicing queue and the supplier's What we owe kept the figures from before.
describe("refreshSupplierLinesWritten", () => {
  it("marks stale every screen that counts a supplier's lines on the jobs, and only the jobs written to", () => {
    const qc = new QueryClient();
    const keys = [
      supplierInvoiceKeys.list,
      invoicingKey("s1"),
      ["shipments", "list"],
      [...INVOICE_KEYS.queueAll, "to-bill", ""],
      [...INVOICE_KEYS.previewAll, "s1"],
      [...customerShipmentFinancialsKeys.all, "c1"],
      ["supplier-costs", "c1"],
      ["supplier-usage", "c1"],
    ];
    for (const key of [...keys, invoicingKey("s2")]) qc.setQueryData(key, { held: true });
    refreshSupplierLinesWritten(qc, ["s1"]);
    for (const key of keys) expect(qc.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    expect(qc.getQueryState(invoicingKey("s2"))?.isInvalidated).toBe(false);
  });
});
