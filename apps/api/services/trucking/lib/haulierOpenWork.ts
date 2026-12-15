import type { HaulierInvoiceKind, HaulierInvoiceStatus } from "../interfaces/haulierInvoice.interfaces";

// What a haulier still owes us or is owed in Trucking, for the Customer Database's delete (mock test TRC-1496). Pure.

/** A haulier invoice or credit note as the open-work count reads it. */
export interface OpenWorkInvoice {
  kind: HaulierInvoiceKind;
  status: HaulierInvoiceStatus;
  paidOn: string | null;
  approvedAt: Date | null;
}

/**
 * Whether an invoice or credit note is still unpaid, so the haulier is not deleted meanwhile. Settled is one way for
 * both: an invoice paid and a credit note settled (paid back, or taken off a payment - there is no separate offset
 * record) are both noted with `paidOn` (haulierInvoiceService.markPaid). A rejected one is owed nothing. One approved
 * before payments were noted in this system (`trackingSince`, Council Review 5, K2) and never marked since may have been
 * paid or settled already, as "What we owe" marks it: it does not count as unpaid.
 */
export function countsAsUnpaid(inv: OpenWorkInvoice, trackingSince: Date | null): boolean {
  if (inv.status === "REJECTED" || inv.paidOn) return false;
  if (inv.status === "APPROVED" && inv.approvedAt && trackingSince && inv.approvedAt < trackingSince) return false;
  return true;
}
