// Trucking does not hear a job's cancel or a change of its customer: a consignment there would stay
// ordered on a cancelled job, or stay with the old customer's price on a job of another one (mock-test
// run of system-28, TRC-2676 / TRC-2678). So Shipments refuses a cancel while Trucking still has a
// consignment of the job in work (not cancelled, not delivered), and a new customer while one is not
// billed yet (delivered but not Ready to bill counts too). Deleting the job is refused while either is there:
// a cancelled job still bills what was delivered, a deleted one has nothing left to bill it to. Pure.

/** A consignment of the job Trucking has not finished with: in work, or delivered and not billed yet. */
export interface HeldConsignment {
  ref: string;
  customerId: string;
  customerName: string;
  /** Delivered, not Ready to bill yet: it no longer holds a cancel, still holds a new customer and a delete (absent = in work). */
  delivered?: boolean;
}

/** Logged, never shown: Trucking does not block the job when it cannot be asked. */
export const TRUCKING_HOLD_UNCHECKED = "whether Trucking still has consignments on the job could not be checked; the write goes through";

const refsOf = (list: readonly HeldConsignment[]) => list.map((c) => c.ref).join(", ");

/** Why the job may not be deleted, or null when it may: what is in work is cancelled first, what was delivered is billed first. */
export function truckingDeleteRefusal(held: readonly HeldConsignment[]): string | null {
  const delivered = held.filter((c) => c.delivered);
  const cancelFirst = truckingHoldRefusal({ cancelling: true, customerChanging: false, newCustomerId: null }, held);
  if (!delivered.length) return cancelFirst;
  const billFirst =
    delivered.length === 1
      ? `Consignment ${delivered[0]!.ref} in Trucking is delivered and not billed yet: finish its POD check in Trucking so it is Ready to bill first`
      : `Consignments ${refsOf(delivered)} in Trucking are delivered and not billed yet: finish their POD checks in Trucking so they are Ready to bill first`;
  return cancelFirst ? `${cancelFirst}. ${billFirst}` : billFirst;
}

/** Why the write may not cancel the job or change its customer, or null when it may. */
export function truckingHoldRefusal(
  change: { cancelling: boolean; customerChanging: boolean; newCustomerId: string | null },
  held: readonly HeldConsignment[],
): string | null {
  if (change.cancelling) {
    // A delivered consignment has nothing left to cancel; its billing goes on as it is.
    const live = held.filter((c) => !c.delivered);
    if (!live.length) return null;
    return live.length === 1
      ? `Cancel consignment ${live[0]!.ref} in Trucking first: it is still in work on this job`
      : `Cancel consignments ${refsOf(live)} in Trucking first: they are still in work on this job`;
  }
  if (change.customerChanging) {
    // A consignment already of the new customer stands in no one's way.
    const other = held.filter((c) => c.customerId !== change.newCustomerId);
    if (!other.length) return null;
    const names = [...new Set(other.map((c) => c.customerName).filter(Boolean))].join(", ") || "the old customer";
    const live = other.filter((c) => !c.delivered);
    const delivered = other.filter((c) => c.delivered);
    const what = (list: readonly HeldConsignment[], word = "Consignment") => (list.length === 1 ? `${word} ${list[0]!.ref}` : `${word}s ${refsOf(list)}`);
    const isAre = (list: readonly HeldConsignment[]) => (list.length === 1 ? "is" : "are");
    const cancelThem = live.length === 1 ? "cancel it in Trucking" : "cancel them in Trucking";
    const checkThem = delivered.length === 1 ? "finish its POD check in Trucking so it is Ready to bill" : "finish their POD checks in Trucking so they are Ready to bill";
    if (!delivered.length) return `${what(live)} in Trucking ${isAre(live)} for ${names}: ${cancelThem} first, then change the job's customer`;
    if (!live.length) return `${what(delivered)} in Trucking ${isAre(delivered)} for ${names}, delivered and not billed yet: ${checkThem}, then change the job's customer`;
    return `Trucking still bills this job to ${names}: ${what(live, "consignment")} ${isAre(live)} in work (${cancelThem}) and ${what(delivered, "consignment")} ${isAre(delivered)} delivered and not billed yet (${checkThem}) - then change the job's customer`;
  }
  return null;
}
