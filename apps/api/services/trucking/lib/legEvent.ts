import type { TruckingEventInput } from "../repositories/event.repository";
import type { TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";

const LEG_NAME = { PICKUP: "Pick-up", LINEHAUL: "Line haul", DELIVERY: "Delivery" } as const;

/** A consignment's history: which of its legs went on or off which trip, and who did it. */
export function legEvent(trip: TruckingTripRecord, leg: TruckingLegRecord, who: { by: string; userId: string | null | undefined }, way: "on" | "off", consignmentRef = ""): TruckingEventInput {
  return {
    kind: "legs_planned",
    consignmentId: leg.consignmentId,
    tripId: trip.id,
    byUserId: who.userId || null,
    byName: who.by,
    payload: {
      changes: { tripId: { before: way === "on" ? null : trip.id, after: way === "on" ? trip.id : null } },
      summary: `${LEG_NAME[leg.kind as keyof typeof LEG_NAME] ?? "Delivery"} ${way === "on" ? "planned on" : "taken off"} ${trip.ref} (${trip.haulierName})`,
      facts: { legId: leg.id, consignmentRef },
    },
  };
}
