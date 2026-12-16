/** What still names a customer in the other services, as they count it. */
export interface CustomerUses {
  /** Live shipments of the customer. */
  shipments: number;
  /** Sales quotes still in play: not won, lost, replaced or expired. */
  openQuotes: number;
  /** Issued invoices billed to it with something left to pay (Finance → Accounts Receivable). */
  unpaidInvoices: number;
  /** As a haulier in Trucking: its trips and partner deliveries not done and not cancelled. */
  truckingTrips: number;
  /** As a haulier in Trucking: its invoices and credit notes not rejected and not paid or settled. */
  haulierInvoices: number;
  /** As a haulier in Trucking: its trips done (or full trucks cancelled with its charge) and deliveries delivered that no invoice of it names yet. */
  haulierNotInvoiced: number;
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Why the customer can't be deleted yet - its live shipments, open quotes and open trips in Trucking would
 * name a deleted company, an unpaid invoice is still to be collected from it, a haulier invoice of it is
 * still to be paid or rejected, and its work done in Trucking is still to be invoiced (its invoice could not
 * be entered for a deleted haulier) - with what to do instead; null when nothing holds it.
 */
export function customerDeleteRefusal(companyName: string, uses: CustomerUses): string | null {
  const held: string[] = [];
  const todo: string[] = [];
  if (uses.shipments > 0) {
    held.push(counted(uses.shipments, "shipment", "shipments"));
    todo.push(`give ${uses.shipments === 1 ? "the shipment" : "the shipments"} another customer`);
  }
  if (uses.openQuotes > 0) {
    held.push(counted(uses.openQuotes, "open quote", "open quotes"));
    todo.push(`mark ${uses.openQuotes === 1 ? "the quote" : "the quotes"} Lost`);
  }
  if (uses.truckingTrips > 0) {
    held.push(`${counted(uses.truckingTrips, "open trip", "open trips")} in Trucking`);
    todo.push(`finish or cancel ${uses.truckingTrips === 1 ? "the trip" : "the trips"} in Trucking`);
  }
  const owes = uses.unpaidInvoices > 0 ? `still owes ${counted(uses.unpaidInvoices, "invoice", "invoices")}` : "";
  const owed = uses.haulierInvoices > 0 ? `has ${counted(uses.haulierInvoices, "haulier invoice", "haulier invoices")} not paid or rejected in Trucking` : "";
  const toInvoice =
    uses.haulierNotInvoiced > 0 ? `has ${counted(uses.haulierNotInvoiced, "trip", "trips")} done in Trucking whose haulier invoice is not entered yet` : "";
  if (!held.length && !owes && !owed && !toInvoice) return null;
  const why = [held.length ? `has ${held.join(" and ")}` : "", owes, owed, toInvoice].filter(Boolean).join(" and ");
  const instead = todo.length ? `set it Inactive instead, or first ${todo.join(" and ")}` : "set it Inactive instead";
  return `${companyName} can't be deleted while it ${why}: ${instead}`;
}
