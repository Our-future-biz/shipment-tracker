import type { WaitingFreeTime } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { freeMinutesFor } from "./avizaceRules";
import { BEFORE_PICKUP } from "./consignmentRules";
import type { JobClaimFact, WaitingFacts } from "./consignmentSignals";
import { waitingOver } from "./stopTimes";
import { ltlLegsOf } from "./ltlView";

// What the signal rule (lib/consignmentSignals) is told of a consignment beside its own rows (Council
// Outlay 16, step 3). Pure: services/signalFacts.service reads it, for the list and the page alike.

/** What was read for a consignment's signals; a part left out was not read, and is not said. */
export interface ReadFacts {
  adrStops?: readonly string[];
  waiting?: WaitingFacts;
  jobClaims?: readonly JobClaimFact[];
}

/**
 * Why the order of dangerous goods may not go out, as the order's own check refuses it (consignmentRules
 * transportOrderRefusal): the adviser and the document while it still has to go, the haulier until the
 * goods are loaded. Before there is a trip only the adviser can stop it.
 */
export function adrStops(
  c: Pick<TruckingConsignmentRecord, "status" | "cancelledAt" | "load">,
  trip: Pick<TruckingTripRecord, "haulierName" | "orderSentAt" | "orderChangedAt"> | null,
  known: { adviserNamed: boolean; haulierCapable: boolean; documentOnFile: boolean },
): string[] {
  if (!c.load.adr || c.cancelledAt || !BEFORE_PICKUP.includes(c.status)) return [];
  const toSend = !trip?.orderSentAt || !!trip.orderChangedAt;
  return [
    ...(trip && !known.haulierCapable ? [`${trip.haulierName} is not approved as ADR-capable`] : []),
    ...(toSend && !known.adviserNamed ? ["no ADR safety adviser is named in Trucking settings"] : []),
    ...(toSend && trip && !known.documentOnFile ? ["the ADR transport document is not uploaded"] : []),
  ];
}

/** The stops where the truck stood beyond the company's free time. */
export function waitingStops(c: Pick<TruckingConsignmentRecord, "scope" | "pickup" | "delivery">, free: WaitingFreeTime): WaitingFacts["stops"] {
  const minutes = freeMinutesFor(c.scope, free);
  return (["pick-up", "delivery"] as const).flatMap((place) => {
    const w = waitingOver(place === "pick-up" ? c.pickup : c.delivery, minutes);
    return w && w.over > 0 ? [{ place, ...w }] : [];
  });
}

/** LTL goods at our warehouse whose next leg nobody has taken: on no trip, or a partner's delivery not given to it. */
export function onwardMissing(c: Pick<TruckingConsignmentRecord, "id" | "scope" | "status">, legs: TruckingLegRecord[]): boolean {
  if (c.scope !== "LTL" || c.status !== "AT_HUB") return false;
  const next = ltlLegsOf(c.id, legs).find((l) => l.kind !== "PICKUP" && l.status !== "DONE");
  return next?.status === "OPEN";
}
