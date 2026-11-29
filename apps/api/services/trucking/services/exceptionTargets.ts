import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { exceptionRepository } from "../repositories/exception.repository";
import { legRepository } from "../repositories/leg.repository";
import { tripRepository } from "../repositories/trip.repository";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import type { ClaimTargetKind, TruckingExceptionRecord } from "../schemas/avizace.schema";
import type { ExceptionClaimAgainst, NoShowChoice, NoShowTrip } from "../interfaces/avizace.interfaces";
import { NO_SHOW_CAME, NO_SHOW_NOBODY, NO_SHOW_RECORDED, NOTHING_TO_CLAIM, noShowClaimRefusal } from "../lib/avizaceRules";
import { ltlLegsOf } from "../lib/ltlView";

// Whom a delivery exception's claim from the haulier goes against, and whom "Haulier did not come" can name: the
// rules the decision and the no-show are recorded by (exception.service), shown with the consignment the dialogs
// open from (consignment.service get) - one rule for both. Apart from exception.service, which brings the
// documents store with it.

/** A trip or a partner's delivery a claim goes against, with its haulier and its price's currency (null: no price). */
export type ClaimTargetFound = { kind: ClaimTargetKind; id: string; haulierCustomerId: string; haulierName: string; ref: string; currency: "CZK" | "EUR" | null };

/**
 * What a claim on the exception is against, or why none can be raised (Test Council S9-01). A no-show: the
 * trip it recorded - the haulier that did not come, an LTL one's pick-up run - while that trip is live;
 * refused once it is cancelled (noShowClaimRefusal), and never the consignment's trip of today. Any other
 * exception: the exception's leg (its trip, or the partner's delivery), else the FTL trip, else the LTL
 * delivery leg's.
 */
export async function claimAgainst(companyId: string, c: TruckingConsignmentRecord, e: TruckingExceptionRecord): Promise<{ target: ClaimTargetFound | null; refusal: string | null }> {
  if (e.kind === "NO_SHOW") {
    const trip = e.tripId ? await tripRepository.find(companyId, e.tripId) : null;
    const refusal = noShowClaimRefusal(e, trip);
    if (refusal || !trip) return { target: null, refusal: refusal ?? NOTHING_TO_CLAIM };
    return { target: { kind: "TRIP", id: trip.id, haulierCustomerId: trip.haulierCustomerId, haulierName: trip.haulierName, ref: `Trip ${trip.ref}`, currency: trip.buy?.currency ?? null }, refusal: null };
  }
  const target = await claimTarget(companyId, c, e);
  return { target, refusal: target ? null : NOTHING_TO_CLAIM };
}

/** The same as the Decide dialog shows it: the haulier, the trip or delivery and its price's currency, or why not. */
export async function claimAgainstShown(companyId: string, c: TruckingConsignmentRecord, e: TruckingExceptionRecord): Promise<ExceptionClaimAgainst> {
  const { target, refusal } = await claimAgainst(companyId, c, e);
  return { target: target ? { haulierName: target.haulierName, ref: target.ref, currency: target.currency } : null, refusal };
}

// The exception's leg (its trip, or the partner's delivery), else the FTL trip, else the LTL delivery leg's; null
// when there is nothing. The target's buy currency comes with it (null when it has no price).
async function claimTarget(companyId: string, c: TruckingConsignmentRecord, e: TruckingExceptionRecord): Promise<ClaimTargetFound | null> {
  const legs = c.scope === "LTL" ? ltlLegsOf(c.id, await legRepository.forConsignments(companyId, [c.id])) : [];
  const leg = e.legId ? legs.find((l) => l.id === e.legId) : legs.find((l) => l.kind === "DELIVERY");
  const tripId = leg ? leg.tripId : c.tripId;
  if (tripId) {
    const trip = await tripRepository.find(companyId, tripId);
    return trip && !trip.cancelledAt
      ? { kind: "TRIP", id: trip.id, haulierCustomerId: trip.haulierCustomerId, haulierName: trip.haulierName, ref: `Trip ${trip.ref}`, currency: trip.buy?.currency ?? null }
      : null;
  }
  if (leg?.buy && leg.haulierCustomerId) {
    return {
      kind: "PARTNER_LEG",
      id: leg.id,
      haulierCustomerId: leg.haulierCustomerId,
      haulierName: await partnerName(leg.haulierCustomerId),
      ref: `The partner delivery of ${c.ref}`,
      currency: leg.buy.currency,
    };
  }
  return null;
}

/** A partner's name for the claims file; "" when the Customer Database does not answer (the claim keeps the haulier's id). */
async function partnerName(customerId: string): Promise<string> {
  try {
    const { hauliers } = await customers._internalHaulierList({ ids: [customerId] });
    return hauliers.find((h) => h.id === customerId)?.companyName ?? "";
  } catch (err) {
    log.warn(err, "trucking: the partner's name for a claim was not read", { customerId });
    return "";
  }
}

/**
 * The hauliers a no-show on the consignment can name (Test Council S9-04): the trip it is on, while its order
 * is out and the goods are not loaded - an LTL one's pick-up run - and every full-truck trip it was taken
 * off after its order was sent (the haulier that did not come is often swapped away first). One no-show per
 * truck (S9-08): a trip that has its no-show for this consignment is not offered again. A cancelled
 * consignment names nobody.
 */
export async function noShowChoice(companyId: string, c: TruckingConsignmentRecord): Promise<NoShowChoice> {
  if (c.cancelledAt) return { trips: [], refusal: "The consignment is cancelled" };
  let liveId = c.tripId;
  if (c.scope === "LTL") liveId = (await legRepository.forConsignments(companyId, [c.id])).find((l) => l.kind === "PICKUP" && l.tripId)?.tripId ?? null;
  const [live, takenOff, exceptions] = await Promise.all([
    liveId ? tripRepository.find(companyId, liveId) : Promise.resolve(null),
    tripRepository.takenOffFor(companyId, c.id),
    exceptionRepository.forConsignments(companyId, [c.id]),
  ]);
  const loaded = !!c.pickedUpAt || !!c.gateInAt;
  const ordered = [...(live && !live.cancelledAt && live.orderSentAt && !loaded ? [live] : []), ...takenOff];
  const recorded = new Set(exceptions.filter((e) => e.kind === "NO_SHOW" && e.tripId).map((e) => e.tripId));
  const trips = ordered
    .filter((t) => !recorded.has(t.id))
    .map((t): NoShowTrip => ({ tripId: t.id, ref: t.ref, haulierName: t.haulierName, day: t.plannedPickupDate, live: !t.cancelledAt, cancelledAt: t.cancelledAt?.toISOString() ?? null }));
  const refusal = trips.length ? null : ordered.length ? NO_SHOW_RECORDED : loaded ? NO_SHOW_CAME : NO_SHOW_NOBODY;
  return { trips, refusal };
}
