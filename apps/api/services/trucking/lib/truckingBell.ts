import { chaseNotConfirmed, pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import type { TruckingBellNotice } from "../interfaces/interfaces";

// The Trucking bell's lines (Owl Council 3, M7): worked out from the trips each time, the same
// working-day rule as the worklist and Shipments → Managers (lib/roadWork). Pure.

export interface BellTrip {
  id: string;
  ref: string;
  haulierName: string;
  plannedPickupDate: string;
  status: string;
  orderSentAt: Date | null;
  orderSentByUserId: string | null;
  rejectedAt: Date | null;
  rejectReason: string | null;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
}

/** How long a rejection stays a bell line. */
export const BELL_REJECTED_DAYS = 7;

/**
 * The lines for one user: the trips they sent, or every trip for a manager (the road managers of
 * the pilot - D8: a manager of any department). `seen` holds "tripId:kind" read before.
 */
export function bellLines(
  trips: readonly BellTrip[],
  day: RoadDay,
  viewer: { userId: string; manager: boolean },
  seen: ReadonlySet<string>,
  consignmentOf: ReadonlyMap<string, string> = new Map(),
): TruckingBellNotice[] {
  const out: TruckingBellNotice[] = [];
  for (const t of trips) {
    if (t.cancelledAt || t.confirmedAt || !t.orderSentAt) continue;
    if (!viewer.manager && t.orderSentByUserId !== viewer.userId) continue;
    const base = { tripId: t.id, tripRef: t.ref, consignmentId: consignmentOf.get(t.id) ?? null, haulierName: t.haulierName, pickupDate: t.plannedPickupDate };
    if (t.rejectedAt) {
      const id = `${t.id}:REJECTED`;
      out.push({
        ...base,
        id,
        kind: "REJECTED",
        text: `${t.haulierName} rejected ${t.ref}${t.rejectReason ? `: “${t.rejectReason}”` : ""} — swap the haulier (pick-up ${weekdayDate(t.plannedPickupDate)})`,
        at: t.rejectedAt.toISOString(),
        urgent: true,
        read: seen.has(id),
      });
      continue;
    }
    if (t.status !== "ORDERED") continue;
    const when = pickupWhen(t.plannedPickupDate, day);
    const chase = when === "passed" ? "urgent" : chaseNotConfirmed(t.plannedPickupDate, day);
    if (!chase) continue;
    const id = `${t.id}:NOT_CONFIRMED`;
    const pickup = when === "passed" ? `pick-up ${weekdayDate(t.plannedPickupDate)} passed` : when === "today" ? "pick-up today" : `pick-up ${weekdayDate(t.plannedPickupDate)}`;
    out.push({
      ...base,
      id,
      kind: "NOT_CONFIRMED",
      text: `${t.ref} not confirmed by ${t.haulierName} — ${pickup}`,
      at: t.orderSentAt.toISOString(),
      urgent: chase === "urgent",
      read: seen.has(id),
    });
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.pickupDate.localeCompare(b.pickupDate) || a.tripRef.localeCompare(b.tripRef));
}

// ---- a customer's contract list about to end (Owl Council 3, S8) ------------------------------------

/** How long before a customer's sell list ends the bell warns. */
export const SELL_LIST_WARN_DAYS = 30;

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const czDay = (d: string) => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}. ${d.slice(0, 4)}`;

/**
 * The customers' sell lists whose version binding today ends within 30 days with no binding version after it:
 * the customer would be priced at Standard from the day after. `versions` are the binding (activated, not
 * superseded) versions of the tariffs.
 */
export function sellListsEnding(
  tariffs: readonly { id: string; name: string; side: string; ownerCustomerId: string | null }[],
  versions: readonly { tariffId: string; validFrom: string; validTo: string | null }[],
  today: string,
): { tariffId: string; name: string; customerId: string; endsOn: string; daysLeft: number }[] {
  const out: { tariffId: string; name: string; customerId: string; endsOn: string; daysLeft: number }[] = [];
  for (const t of tariffs) {
    if (t.side !== "SELL" || !t.ownerCustomerId) continue;
    const own = versions.filter((v) => v.tariffId === t.id);
    const now = own.find((v) => v.validFrom <= today && (!v.validTo || v.validTo >= today));
    if (!now?.validTo) continue;
    const daysLeft = dayDiff(today, now.validTo);
    if (daysLeft > SELL_LIST_WARN_DAYS) continue;
    if (own.some((v) => v.validFrom > now.validTo!)) continue;
    out.push({ tariffId: t.id, name: t.name, customerId: t.ownerCustomerId, endsOn: now.validTo, daysLeft });
  }
  return out;
}

/** The bell lines of the lists ending: for the customer's sales owner and the managers. */
export function sellListLines(
  ending: readonly { tariffId: string; name: string; customerId: string; customerName: string; salesOwnerUserId: string | null; endsOn: string; daysLeft: number }[],
  viewer: { userId: string; manager: boolean },
  seen: ReadonlySet<string>,
  now: Date,
): TruckingBellNotice[] {
  return ending
    .filter((e) => viewer.manager || (!!e.salesOwnerUserId && e.salesOwnerUserId === viewer.userId))
    .map((e) => {
      const id = `${e.tariffId}:SELL_LIST_ENDING`;
      return {
        id,
        kind: "SELL_LIST_ENDING" as const,
        tripId: e.tariffId,
        tripRef: e.name,
        consignmentId: null,
        haulierName: e.customerName,
        pickupDate: e.endsOn,
        href: `/trucking/tariffs/${e.tariffId}`,
        text: `${e.customerName}'s contract list ${e.name} ends on ${czDay(e.endsOn)}${e.daysLeft <= 0 ? " (today)" : ` (in ${e.daysLeft} day${e.daysLeft === 1 ? "" : "s"})`} with no next version: agree its new prices, or the customer is priced at Standard`,
        at: now.toISOString(),
        urgent: e.daysLeft <= 7,
        read: seen.has(id),
      };
    });
}
