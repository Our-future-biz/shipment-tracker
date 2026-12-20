"use client";

import { Alert } from "antd";
import type { interfaces } from "@/lib/api";

interface CreditSettleHintProps {
  /** The invoice the credit note gives back on, with where it stands (read with the credit note) */
  invoice: NonNullable<interfaces.HaulierInvoice["creditsInvoice"]>;
}

// Said before a credit note is noted as settled while its own invoice is still to be paid: until then "What we owe" takes
// the note off the invoice; settled first, the invoice is owed in full again (TRC-2713).
export const CreditSettleHint = ({ invoice }: CreditSettleHintProps) => {
  if (invoice.paidOn || invoice.status !== "APPROVED") return null;
  return (
    <Alert
      type="warning"
      showIcon
      className="mb-3"
      message={`Invoice ${invoice.invoiceNumber} is not paid yet`}
      description="Paying it less this credit note? Note both on the day of that payment. Settled now, the credit no longer lowers what we owe and the invoice shows in full."
    />
  );
};
