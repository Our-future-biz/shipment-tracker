// Finance → Accounts Payable links, shared by the job's Costs and Claims, a master job's Costs, Document Reading
// and the bell.

/** The Accounts Payable page opened on one supplier invoice. */
export const apInvoiceHref = (supplierInvoiceId: string): string => `/accounts-payable?invoice=${encodeURIComponent(supplierInvoiceId)}`;

/** "CZ1, CZ2, CZ3 and 2 more" */
const named = (on: string[]) => (on.length > 3 ? `${on.slice(0, 3).join(", ")} and ${on.length - 3} more` : on.join(", "));

/**
 * Said after a save that put a line on a supplier invoice other jobs are on too, or "" (fault no. 19). Often right -
 * one invoice for several jobs - so it is only said; with a mistyped number two invoices would be paid as one. Those
 * that have it under the supplier's other name, linked or typed, are on a second invoice in Accounts Payable.
 */
export function invoiceAlsoOnText(cost: { invoiceNumber: string; vendor: string; invoiceAlsoOn?: string[]; invoiceTwiceOn?: string[] }): string {
  const { invoiceAlsoOn: on = [], invoiceTwiceOn: twice = [] } = cost;
  const where = [
    ...(on.length ? [`on ${named(on)}: Accounts Payable takes them as one invoice`] : []),
    ...(twice.length ? [`on ${named(twice)}: Accounts Payable has it twice, until the supplier typed by hand is linked there`] : []),
  ];
  if (!where.length) return "";
  return `Invoice ${cost.invoiceNumber.trim()}${cost.vendor.trim() ? ` of ${cost.vendor.trim()}` : ""} is also ${where.join("; and ")}. If yours is another invoice, correct the number.`;
}
