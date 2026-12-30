/** What still names a customer in the other services, as they count it. */
export interface CustomerUses {
  /** Live shipments of the customer. */
  shipments: number;
  /** Live shipments that name it as another party by its record, and as what ("Shipper"). */
  asParty?: { count: number; roles: string[] };
  /** Live master jobs that name it as Shipper or Consignee by its record: their numbers, and as what. */
  onMasterJobs?: { mczNumbers: string[]; roles: string[] };
  /** As a handling agent in Co-Loading: the services that name it, its bookings waiting for an answer, and its people's accounts that can sign in. */
  asAgent?: { services: number; bookings: number; accounts: number };
  /** Sales quotes still in play: not won, lost, replaced or expired. */
  openQuotes: number;
  /** Issued invoices billed to it with something left to pay (Finance → Accounts Receivable). */
  unpaidInvoices: number;
  /** Unpaid invoices typed by hand into its list (its Finance tab), which Invoicing knows nothing of. */
  typedDebts: number;
  /** As a supplier: its invoices and credit notes in Accounts Payable not paid and not refused. */
  supplierInvoices: number;
  /** As a haulier in Trucking: its trips and partner deliveries not done and not cancelled. */
  truckingTrips: number;
  /** As a haulier in Trucking: its invoices and credit notes not rejected and not paid or settled. */
  haulierInvoices: number;
  /** As a haulier in Trucking: its trips done (or full trucks cancelled with its charge) and deliveries delivered that no invoice of it names yet. */
  haulierNotInvoiced: number;
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Several numbers in words, the first three by name: "MCZ1, MCZ2, MCZ3 and 4 more". */
const NAMED = 3;
const listed = (all: readonly string[]) => (all.length > NAMED ? `${all.slice(0, NAMED).join(", ")} and ${all.length - NAMED} more` : all.join(", "));

/**
 * Why the customer can't be deleted yet - its live shipments (or those it is another party of), the master jobs it is Shipper or Consignee on, open quotes and open trips in Trucking would
 * name a deleted company, an unpaid invoice (issued, or typed by hand) is still to be collected from it, a
 * supplier or haulier invoice of it is still to be paid or turned down, and its work done in Trucking is still to be invoiced (its invoice could not
 * be entered for a deleted haulier), and a handling agent's people would go on signing in and booking for it - with what to do instead; null when nothing holds it. Declining a new
 * company deletes it too, and is held by the same (`action`).
 */
export function customerDeleteRefusal(companyName: string, uses: CustomerUses, action: "deleted" | "declined" = "deleted"): string | null {
  const held: string[] = [];
  const todo: string[] = [];
  if (uses.shipments > 0) {
    held.push(counted(uses.shipments, "shipment", "shipments"));
    todo.push(`give ${uses.shipments === 1 ? "the shipment" : "the shipments"} another customer`);
  }
  const party = uses.asParty?.count ? `is ${uses.asParty.roles.join(" or ")} on ${counted(uses.asParty.count, "shipment", "shipments")}` : "";
  if (party) todo.push(`name another company as ${uses.asParty!.roles.join(" or ")} there`);
  const masterJobs = uses.onMasterJobs?.mczNumbers ?? [];
  const onMasterJobs = masterJobs.length ? `is ${uses.onMasterJobs!.roles.join(" or ")} on ${masterJobs.length === 1 ? "master job" : "master jobs"} ${listed(masterJobs)}` : "";
  if (onMasterJobs) todo.push(`name another company as ${uses.onMasterJobs!.roles.join(" or ")} on ${masterJobs.length === 1 ? "the master job" : "the master jobs"}`);
  if (uses.openQuotes > 0) {
    held.push(counted(uses.openQuotes, "open quote", "open quotes"));
    todo.push(`mark ${uses.openQuotes === 1 ? "the quote" : "the quotes"} Lost`);
  }
  if (uses.truckingTrips > 0) {
    held.push(`${counted(uses.truckingTrips, "open trip", "open trips")} in Trucking`);
    todo.push(`finish or cancel ${uses.truckingTrips === 1 ? "the trip" : "the trips"} in Trucking`);
  }
  const agent = uses.asAgent;
  if (agent?.bookings) {
    held.push(`${counted(agent.bookings, "booking", "bookings")} waiting in Co-Loading`);
    todo.push(`accept or refuse ${agent.bookings === 1 ? "the booking" : "the bookings"}`);
  }
  if (agent?.accounts) {
    held.push(`${counted(agent.accounts, "agent account", "agent accounts")} that can sign in`);
    todo.push(`deactivate ${agent.accounts === 1 ? "the account" : "the accounts"} in Settings → Users`);
  }
  const handles = agent?.services ? `is the handling agent of ${counted(agent.services, "Co-Loading service", "Co-Loading services")}` : "";
  if (handles) todo.push(`name another handling agent there`);
  if (uses.typedDebts > 0) todo.push(`mark ${uses.typedDebts === 1 ? "the invoice" : "the invoices"} entered by hand paid or delete ${uses.typedDebts === 1 ? "it" : "them"} on its Finance tab`);
  const owes = uses.unpaidInvoices > 0 ? `still owes ${counted(uses.unpaidInvoices, "invoice", "invoices")}` : "";
  const owesTyped = uses.typedDebts > 0 ? `has ${counted(uses.typedDebts, "unpaid invoice", "unpaid invoices")} entered by hand` : "";
  const payable = uses.supplierInvoices > 0 ? `has ${counted(uses.supplierInvoices, "supplier invoice", "supplier invoices")} not paid or refused in Accounts Payable` : "";
  const owed = uses.haulierInvoices > 0 ? `has ${counted(uses.haulierInvoices, "haulier invoice", "haulier invoices")} not paid or rejected in Trucking` : "";
  const toInvoice =
    uses.haulierNotInvoiced > 0 ? `has ${counted(uses.haulierNotInvoiced, "trip", "trips")} done in Trucking whose haulier invoice is not entered yet` : "";
  if (!held.length && !party && !onMasterJobs && !handles && !owes && !owesTyped && !payable && !owed && !toInvoice) return null;
  const why = [held.length ? `has ${held.join(" and ")}` : "", party, onMasterJobs, handles, owes, owesTyped, payable, owed, toInvoice].filter(Boolean).join(" and ");
  const other = action === "declined" ? "approve it instead" : "set it Inactive instead";
  const instead = todo.length ? `${other}, or first ${todo.join(" and ")}` : other;
  return `${companyName} can't be ${action} while it ${why}: ${instead}`;
}
