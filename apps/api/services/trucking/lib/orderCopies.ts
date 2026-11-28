import type { StoredOrderCopy } from "../schemas/truckingConsignment.schema";

// What the copies of the orders sent keep of the haulier's answers (see StoredOrderCopy). Pure.

/**
 * The trip's order copies with the haulier's confirmation kept on the order it confirmed, as a patch for the
 * trip's write - for the moment OUR OWN change of the order clears that confirmation and asks for the order to be
 * sent again (Review 4, B minor 4). The haulier did answer: without this its confirmation was gone from
 * "confirmed", and when the truck then loaded without a second Confirm the scorecard counted "never answered".
 * `{}` when there is no confirmation or no copy to keep it on. A confirmation a person voids is not kept: that
 * one is taken back.
 */
export function keepingConfirmation(trip: { orderCopies?: StoredOrderCopy[] | null; confirmedAt: Date | null }): { orderCopies?: StoredOrderCopy[] } {
  const copies = trip.orderCopies ?? [];
  const last = copies.at(-1);
  if (!last || !trip.confirmedAt || last.confirmedAt) return {};
  return { orderCopies: [...copies.slice(0, -1), { ...last, confirmedAt: trip.confirmedAt.toISOString() }] };
}
