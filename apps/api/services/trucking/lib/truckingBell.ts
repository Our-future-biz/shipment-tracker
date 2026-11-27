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
