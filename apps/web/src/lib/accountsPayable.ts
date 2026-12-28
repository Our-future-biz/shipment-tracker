// Finance → Accounts Payable links, shared by the job's Costs and Claims, a master job's Costs, Document Reading
// and the bell.

/** The Accounts Payable page opened on one supplier invoice. */
export const apInvoiceHref = (supplierInvoiceId: string): string => `/accounts-payable?invoice=${encodeURIComponent(supplierInvoiceId)}`;

/**
 * Said after a save that put a line on a supplier invoice other jobs are on too, or "" (fault no. 19). Often right -
 * one invoice for several jobs - so it is only said; with a mistyped number two invoices would be paid as one.
 */
export function invoiceAlsoOnText(cost: { invoiceNumber: string; vendor: string; invoiceAlsoOn?: string[] }): string {
  const on = cost.invoiceAlsoOn ?? [];
  if (!on.length) return "";
  const where = on.length > 3 ? `${on.slice(0, 3).join(", ")} and ${on.length - 3} more` : on.join(", ");
  return `Invoice ${cost.invoiceNumber.trim()}${cost.vendor.trim() ? ` of ${cost.vendor.trim()}` : ""} is also on ${where}: Accounts Payable takes them as one invoice. If yours is another invoice, correct the number.`;
}
