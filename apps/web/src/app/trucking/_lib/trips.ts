import type { TripListItem, TripStatus, TruckingEvent } from "@/hooks/useTruckingConsignments";

// The work queues of the Trips tab (?view=): tiles over the grid. The server counts them over every
// trip (the list holds only the newest 1000) and lists a queue of one status by it; the grid keeps
// the queue's trips of what it holds. Tested in trips.test.ts.

export type TripView = "draft" | "notConfirmed" | "inTransitToday";

type TripFacts = Pick<TripListItem, "status" | "plannedPickupDate">;

export const TRIP_TILES: { id: TripView; label: string; hint: string; danger?: boolean }[] = [
  // The trip state is DRAFT; it reads "Planned", as its consignment does (user council T15).
  { id: "draft", label: "Planned", hint: "Haulier chosen; the transport order is not recorded as sent yet" },
  { id: "notConfirmed", label: "Trips not confirmed", hint: "Trips, the LTL runs too, whose transport order is recorded as sent and the haulier has not confirmed it (or rejected it). The Consignments tab counts FTL consignments", danger: true },
  { id: "inTransitToday", label: "In transit today", hint: "On the road today: picked up and not delivered yet, or ordered for pick-up today (Prague)" },
];

/** Whether a trip is in a work queue; `today` is the company's day (Prague). */
export function inTripView(t: TripFacts, view: TripView, today: string): boolean {
  switch (view) {
    case "draft":
      return t.status === "DRAFT";
    case "notConfirmed":
      return t.status === "ORDERED";
    case "inTransitToday":
      return t.status === "IN_TRANSIT" || (t.plannedPickupDate === today && (t.status === "ORDERED" || t.status === "CONFIRMED"));
  }
}

/** The status the server lists a queue by, when one status is the queue (In transit today is not). */
export const tripViewStatus = (view: TripView | null): TripStatus | undefined => (view === "draft" ? "DRAFT" : view === "notConfirmed" ? "ORDERED" : undefined);

/** The work queue a ?view= value names, or null. */
export const tripViewOf = (param: string | null): TripView | null => TRIP_TILES.find((t) => t.id === param)?.id ?? null;

/** The facts of a trip's transport order its state line reads (TripDetail.transportOrder). */
export interface OrderStateFacts {
  sentAt: string | null;
  confirmedAt: string | null;
  confirmedVia: string | null;
  rejectedAt: string | null;
  rejectReason: string | null;
}

/**
 * The transport order's state on the trip card. A confirmation wins over an earlier rejection: after
 * "Record confirmation…" following a rejection the card said "Rejected by the haulier" still; the
 * rejection is then named in brackets. `when` formats a time.
 */
export function orderStateText(order: OrderStateFacts | null | undefined, when: (iso: string) => string): string {
  if (order?.confirmedAt) {
    const by = order.confirmedVia === "LINK" ? "by the haulier through the link" : "— recorded by a user";
    const rejected = order.rejectedAt ? ` (the haulier had rejected it on ${when(order.rejectedAt)})` : "";
    return `Confirmed ${when(order.confirmedAt)} ${by}${rejected}`;
  }
  if (order?.rejectedAt) return `Rejected by the haulier ${when(order.rejectedAt)}${order.rejectReason ? `: “${order.rejectReason}”` : ""}`;
  if (order?.sentAt) return "Waiting for the haulier to confirm";
  return "Not recorded as sent yet";
}

/** The events of `events` that `shown` does not list yet: one of a consignment and its trip belongs to both (its history says it once). */
export const eventsNotIn = (events: readonly TruckingEvent[], shown: readonly TruckingEvent[]): TruckingEvent[] => {
  const ids = new Set(shown.map((e) => e.id));
  return events.filter((e) => !ids.has(e.id));
};
