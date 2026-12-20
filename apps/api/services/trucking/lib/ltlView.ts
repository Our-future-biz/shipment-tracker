import type { Leg, LegKind, LegStatus, PlanningLeg, TripLeg } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { deadlineOf, neededBy, type LtlFacts } from "./ltlRules";

// Rows → API objects for LTL legs and their trips. Pure.

/** Whom an LTL consignment's legs name: their trips' refs and hauliers, and the partners of the partner deliveries. */
export interface LegParties {
  /** By trip id */
  trips: ReadonlyMap<string, { ref: string; haulierName: string }>;
  /** The partners' names from the Customer Database, by customer id; null when it did not answer */
  partners: ReadonlyMap<string, string> | null;
}

export const NO_LEG_PARTIES: LegParties = { trips: new Map(), partners: new Map() };

/** A leg as the API shows it (an FTL DIRECT leg is never shown), with its trip's ref and its haulier's name. */
export function legItem(l: TruckingLegRecord, parties: LegParties): Leg {
  const trip = l.tripId ? parties.trips.get(l.tripId) : undefined;
  const partner = !l.tripId && l.haulierCustomerId ? (parties.partners?.get(l.haulierCustomerId) ?? null) : null;
  return {
    id: l.id,
    consignmentId: l.consignmentId,
    seq: l.seq,
    kind: l.kind as LegKind,
    fromText: l.fromText,
    toText: l.toText,
    tripId: l.tripId,
    tripRef: trip?.ref ?? null,
    haulierCustomerId: l.haulierCustomerId,
    haulierName: l.tripId ? (trip?.haulierName ?? null) : partner,
    depotSiteId: l.depotSiteId,
    buy: l.buy,
    costShareCzk: l.costShareCzk,
    status: l.status as LegStatus,
  };
}

/** The ids of the partners an LTL consignment's legs name (delivered by a partner, not on a trip of ours). */
export const partnerIdsOf = (legs: readonly TruckingLegRecord[]): string[] => [...new Set(legs.flatMap((l) => (!l.tripId && l.haulierCustomerId ? [l.haulierCustomerId] : [])))];

const isLtlLeg = (l: TruckingLegRecord) => l.kind !== "DIRECT";

/** A consignment's LTL legs in road order. */
export const ltlLegsOf = (consignmentId: string, legs: TruckingLegRecord[]) =>
  legs.filter((l) => l.consignmentId === consignmentId && isLtlLeg(l)).sort((a, b) => a.seq - b.seq);

/** The facts an LTL consignment's status is worked out from: its stamps, gate times and legs. */
export function ltlFactsOf(c: TruckingConsignmentRecord, legs: TruckingLegRecord[], tripOf: Map<string, TruckingTripRecord>): LtlFacts {
  return {
    cancelledAt: c.cancelledAt,
    pickedUpAt: c.pickedUpAt,
    gateInAt: c.gateInAt,
    gateOutAt: c.gateOutAt,
    deliveredAt: c.deliveredAt,
    podReceivedAt: c.podReceivedAt,
    readyToBillAt: c.readyToBillAt,
    legs: ltlLegsOf(c.id, legs).map((l) => {
      const trip = l.tripId ? tripOf.get(l.tripId) : undefined;
      const live = !!trip && !trip.cancelledAt;
      return { kind: l.kind as LegKind, status: l.status as LegStatus, orderSent: live && !!trip?.orderSentAt, departed: live && !!trip?.departedAt };
    }),
  };
}

/** Legs in the order of the trip's stops (legs missing from the order last, by consignment). */
export function inStopOrder<T extends { id: string }>(legs: T[], stopOrder: string[]): T[] {
  const at = (id: string) => {
    const i = stopOrder.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...legs].sort((a, b) => at(a.id) - at(b.id));
}

export function tripLeg(l: TruckingLegRecord, c: TruckingConsignmentRecord): TripLeg {
  return {
    legId: l.id,
    kind: l.kind as LegKind,
    status: l.status as LegStatus,
    consignmentId: c.id,
    consignmentRef: c.ref,
    jobNumber: c.jobNumber,
    shipmentId: c.shipmentId,
    customerName: c.customerName,
    fromText: l.fromText,
    toText: l.toText,
    fromPostcode: c.pickup.postcode,
    fromCity: c.pickup.city,
    toPostcode: c.delivery.postcode,
    toCity: c.delivery.city,
    pieces: c.load.pieces,
    palletPlaces: c.load.palletPlaces,
    ldm: c.load.ldm,
    weightKg: c.load.weightKg,
    chargeableKg: c.chargeableKg,
    adr: c.load.adr,
    tailLift: c.load.tailLift,
    promisedDate: c.promisedDate,
    costShareCzk: l.costShareCzk,
  };
}

export function planningLeg(l: TruckingLegRecord, c: TruckingConsignmentRecord, zoneLabel: string, today: string): PlanningLeg {
  const kind = l.kind as LegKind;
  return {
    legId: l.id,
    kind,
    status: l.status as LegStatus,
    seq: l.seq,
    consignmentId: c.id,
    consignmentRef: c.ref,
    jobNumber: c.jobNumber,
    customerName: c.customerName,
    fromText: l.fromText,
    toText: l.toText,
    fromPostcode: c.pickup.postcode,
    fromCity: c.pickup.city,
    toPostcode: c.delivery.postcode,
    toCity: c.delivery.city,
    // Where the leg itself goes, as ltl.service ratedEnds prices it: a line haul ends at the depot, not the consignee.
    endPostcode: kind === "PICKUP" ? l.fromPostcode : l.toPostcode,
    zoneLabel,
    serviceLevel: c.serviceLevel,
    pieces: c.load.pieces,
    palletPlaces: c.load.palletPlaces,
    ldm: c.load.ldm,
    weightKg: c.load.weightKg,
    chargeableKg: c.chargeableKg,
    adr: c.load.adr,
    tailLift: c.load.tailLift,
    pickupDate: c.pickupDate,
    promisedDate: c.promisedDate,
    // The day agreed for Express fixed date is no estimate (Q13).
    promisedFinal: c.serviceLevel === "EXP_FIXED" ? c.promisedDate !== null : c.promisedFinal,
    deadline: deadlineOf(neededBy(kind, c), today),
  };
}
