import type { HaulierInvoiceKind, HaulierInvoiceStatus } from "../interfaces/haulierInvoice.interfaces";
import type { StoredOrderCopy } from "../schemas/truckingConsignment.schema";
import { confirmationKept } from "./orderCopies";

// What a haulier still owes us or is owed in Trucking, for the Customer Database's delete (mock test TRC-1496), and
// which of its orders run, for what a block lets go on. Pure.

/** A haulier invoice or credit note as the open-work count reads it. */
export interface OpenWorkInvoice {
  kind: HaulierInvoiceKind;
  status: HaulierInvoiceStatus;
  paidOn: string | null;
  approvedAt: Date | null;
}

/**
 * Whether an order sent to the haulier is running work: it confirmed it - also when our own change of a detail before the
 * pick-up cleared that confirmation, which stays on the order's copy (lib/orderCopies confirmationKept) - or took the
 * goods all the same and did not say no (an FTL pick-up stamped, `pickedUp`; a run that left). A block lets running work
 * go on and stops new work (Council Outlay 16, D25 (c)): an order sent and never confirmed is new work. The rule of
 * haulierOpenWork.repository hasRunningOrder, which asks besides that the order is not finished.
 */
export function orderRunning(
  trip: { orderSentAt: Date | null; confirmedAt: Date | null; rejectedAt: Date | null; departedAt: Date | null; orderCopies?: readonly StoredOrderCopy[] | null },
  pickedUp: boolean,
): boolean {
  return !!trip.orderSentAt && (!!trip.confirmedAt || confirmationKept(trip) || (!trip.rejectedAt && (!!trip.departedAt || pickedUp)));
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
