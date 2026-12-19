import type { LtlTripKind, WaitingFreeTime } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { freeMinutesFor } from "./avizaceRules";
import { BEFORE_PICKUP, type ScreeningFacts } from "./consignmentRules";
import type { ScreeningRead } from "./haulierScreening";
import type { JobClaimFact, RunFacts, WaitingFacts } from "./consignmentSignals";
import { waitingOver } from "./stopTimes";
import { ltlLegsOf } from "./ltlView";

// What the signal rule (lib/consignmentSignals) is told of a consignment beside its own rows (Council
// Outlay 16, step 3). Pure: services/signalFacts.service reads it, for the list and the page alike.

/** What was read for a consignment's signals; a part left out was not read, and is not said. */
export interface ReadFacts {
  adrStops?: readonly string[];
  waiting?: WaitingFacts;
  jobClaims?: readonly JobClaimFact[];
  runs?: readonly RunFacts[];
  freeMinutes?: number;
  redeliveryAt?: Date;
  closedStops?: readonly string[];
  /** Since when its margin waits for a manager */
  marginAskedAt?: Date;
}

export type RunTrip = Pick<
  TruckingTripRecord,
  "ref" | "kind" | "plannedPickupDate" | "createdAt" | "orderSentAt" | "confirmedAt" | "rejectedAt" | "tractorPlate" | "driverName" | "departedAt" | "arrivedAt" | "cancelledAt"
>;

/** The live runs of an LTL consignment's legs still to be done, in road order (Owl Council 4, F1-F3). */
export function runsOf(c: Pick<TruckingConsignmentRecord, "id" | "scope">, legs: TruckingLegRecord[], tripOf: ReadonlyMap<string, RunTrip>): RunFacts[] {
  if (c.scope !== "LTL") return [];
  return ltlLegsOf(c.id, legs).flatMap((l) => {
    const t = l.status === "PLANNED" && l.tripId ? tripOf.get(l.tripId) : undefined;
    if (!t || t.cancelledAt || t.kind === "FTL") return [];
    const kind: LtlTripKind = t.kind;
    return [{ ref: t.ref, kind, day: t.plannedPickupDate, createdAt: t.createdAt, orderSentAt: t.orderSentAt, confirmedAt: t.confirmedAt, rejectedAt: t.rejectedAt, truckMissing: !t.tractorPlate || !t.driverName, departedAt: t.departedAt, arrivedAt: t.arrivedAt }];
  });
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

/** The sanctions screening of a consignment's customer and haulier, judged before the pick-up (Owl Council 3, C7); undefined after it. `trip`: its live trip, or null. */
export function screeningFactsOf(
  c: Pick<TruckingConsignmentRecord, "status" | "cancelledAt" | "customerId">,
  trip: Pick<TruckingTripRecord, "haulierCustomerId" | "haulierName" | "cancelledAt"> | null,
  screenings: ReadonlyMap<string, ScreeningRead>,
): ScreeningFacts | undefined {
  if (!BEFORE_PICKUP.includes(c.status) || c.cancelledAt) return undefined;
  return { customer: screenings.get(c.customerId), haulier: trip && !trip.cancelledAt ? screenings.get(trip.haulierCustomerId) : undefined, haulierName: trip?.haulierName ?? "" };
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
