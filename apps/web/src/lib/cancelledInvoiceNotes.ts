import type { interfaces } from "@/lib/api/client";
import { businessDateTime } from "@/lib/date";
import { money } from "@/lib/money";

type Standing = Pick<interfaces.InvoiceChangeRequestItem, "paid" | "exportedToPohoda">;

/** The shortest reason a request takes (the server refuses a shorter one). */
export const REASON_MIN = 3;
export const REASON_HINT = `At least ${REASON_MIN} characters`;

/** What is paid on the invoice, "363.00 EUR"; "" for nothing. */
export const paidText = (r: Pick<Standing, "paid">, currency: string): string => (Number(r.paid) > 0 ? `${money(Number(r.paid))} ${currency}` : "");

/** What cancelling the invoice leaves to do: the money the customer paid on it, and the copy in Pohoda. */
export function cancelledInvoiceNotes(r: Standing, number: string, currency: string): string[] {
  const paid = paidText(r, currency);
  return [
    ...(paid ? [`The customer has already paid ${paid} on ${number}: once cancelled, the payment waits in Accounts Receivable as To refund`] : []),
    ...(r.exportedToPohoda
      ? [
          `Exported to Pohoda on ${businessDateTime(r.exportedToPohoda.at).slice(0, 10)} (${r.exportedToPohoda.fileName}): once cancelled, remove ${number} in Pohoda, and export the corrected invoice`,
        ]
      : []),
  ];
}
