import { isInvoicingDepartment, isSalesDepartment } from "@/lib/departments";

/**
 * What changes for a department's people when it is renamed to `after`, or removed (null): Job Profit, the Sales
 * owner filled in on a new customer and "Quantities checked" go by its name. Empty when the name decides nothing.
 */
export function rightsChange(before: string, after: string | null): string {
  const lines: string[] = [];
  const sales = isSalesDepartment(before);
  if (sales !== isSalesDepartment(after)) {
    lines.push(
      sales
        ? 'Its users who are not managers lose Job Profit and are no longer filled in as the Sales owner of the customers they add: both need the word "Sales" in the department\'s name.'
        : 'Its users who are not managers get Job Profit for their own jobs and are filled in as the Sales owner of the customers they add: both go by the word "Sales" in the department\'s name.',
    );
  }
  const invoicing = isInvoicingDepartment(before);
  if (invoicing !== isInvoicingDepartment(after)) {
    lines.push(
      invoicing
        ? 'Its users who are not managers can no longer mark the quantities checked on every job: that needs a department name that starts with "Invoic".'
        : 'Its users who are not managers can mark the quantities checked on every job: that goes by a department name that starts with "Invoic".',
    );
  }
  return lines.join(" ");
}
