import { createHash } from "node:crypto";
import type { StoredOrderCopy, TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { CarrierConditions } from "../interfaces/interfaces";
import type { DepotSite } from "./ltlDocs";
import { deliveryStopOf, docLoad, docStop, loadingText, unloadByText } from "./truckingDocs";

// What the copies of the orders sent keep of the haulier's answers (see StoredOrderCopy). Pure.

/** A stop's cargo as an order lists it: an LTL run's leg and its consignment, a full truck's consignment alone. */
export interface OrderCargo {
  leg?: Pick<TruckingLegRecord, "id" | "kind" | "toText" | "toPostcode" | "depotSiteId">;
  /** A line haul's depot as its partner has it now; undefined when it could not be read */
  depot?: DepotSite | null;
  consignment: Pick<TruckingConsignmentRecord, "id" | "pickup" | "delivery" | "load" | "pickupTime" | "serviceLevel" | "promisedDate" | "promisedTime" | "avizace"> & { pickupDate: string };
}

/** What an order says, kept with its copy (StoredOrderCopy) and compared with the order as it is now. */
export interface OrderSays {
  /** The fingerprint of its legs, stops, loads, day, vehicle and price */
  says: string;
  /** The fingerprint of its truck and driver; null when it names none */
  truck: string | null;
  /** The fingerprint of its depots' addresses; null when one could not be read */
  depots: string | null;
  /** The version of our carrier conditions it carries, 0 = the SSL terms; null when it is not known (heldConditions) */
  conditions: number | null;
}

const fingerprint = (facts: unknown) => createHash("sha256").update(JSON.stringify(facts)).digest("hex");

/**
 * What an order tells the haulier, in stop order: the places with their windows and contacts, the loads, the day, the
 * vehicle, the agreed price, the truck and our conditions. Kept with the copy of an order sent, so the copy is handed
 * out only while it says what the haulier's page says.
 */
export function orderSays(
  trip: Pick<TruckingTripRecord, "kind" | "plannedPickupDate" | "vehicleTypeCode" | "buy" | "tractorPlate" | "trailerPlate" | "driverName" | "driverPhone">,
  cargo: readonly OrderCargo[],
  conditions: number | null,
): OrderSays {
  const stops = cargo.map(({ leg, consignment: c }) => [
    leg?.id ?? null,
    c.id,
    leg?.kind ?? null,
    !leg || leg.kind === "PICKUP" ? docStop(c.pickup, loadingText(leg ? c.pickupDate : trip.plannedPickupDate, c.pickupTime)) : null,
    !leg || leg.kind === "DELIVERY" ? docStop(deliveryStopOf(c.delivery, c), unloadByText(c)) : null,
    leg?.kind === "LINEHAUL" ? [leg.toText, leg.toPostcode] : null,
    docLoad(c.load),
  ]);
  const price = trip.buy ? [trip.buy.total, trip.buy.currency] : null;
  const truck = [trip.tractorPlate, trip.trailerPlate, trip.driverName, trip.driverPhone];
  const atDepot = cargo.flatMap(({ leg, depot }) => (leg?.kind === "LINEHAUL" ? [{ leg, depot }] : []));
  return {
    says: fingerprint([trip.plannedPickupDate, trip.vehicleTypeCode, price, stops]),
    truck: truck.some(Boolean) ? fingerprint(truck) : null,
    depots: atDepot.some(({ leg, depot }) => leg.depotSiteId && !depot) ? null : fingerprint(atDepot.map(({ depot }) => (depot?.postcode ? [depot.street, depot.postcode, depot.city] : null))),
    conditions,
  };
}

/** The version of our carrier conditions an order sent now carries; 0 = none (the SSL terms). */
export const conditionsNow = (ours: Pick<CarrierConditions, "text" | "version">): number => (ours.text ? ours.version : 0);

/** The conditions a haulier's order carries, and whether it accepted them itself, on the link or in the portal. */
export interface HeldConditions {
  /** 0 = the SSL terms; null = those of the order as sent, which one is not known any more */
  version: number | null;
  accepted: boolean;
}

/**
 * The conditions the haulier's order carries, whatever we saved since: those it accepted with its Confirm; confirmed to
 * us by phone or e-mail, those printed on the order it then had; until then, those its page asks it to accept.
 */
export function heldConditions(
  trip: Pick<TruckingTripRecord, "orderCopies" | "confirmedAt" | "confirmedVia" | "conditionsAccepted">,
  ours: Pick<CarrierConditions, "text" | "version" | "savedAt">,
): HeldConditions {
  const { confirmedAt } = trip;
  if (!confirmedAt) return { version: conditionsNow(ours), accepted: false };
  // Nothing is kept of a Confirm that was asked to accept none.
  if (trip.confirmedVia !== "USER") return { version: trip.conditionsAccepted?.version ?? 0, accepted: true };
  const copies = trip.orderCopies ?? [];
  // Sent again since, the confirmation standing: it confirmed the order before.
  const confirmed = copies.filter((c) => new Date(c.at) <= confirmedAt).at(-1) ?? copies[0];
  if (confirmed?.conditions !== undefined) return { version: confirmed.conditions, accepted: false };
  // Sent before copies kept the version: today's when they were saved before that, none when they are our first.
  if (!ours.savedAt || (confirmed && ours.savedAt <= confirmed.at)) return { version: conditionsNow(ours), accepted: false };
  return { version: confirmed && ours.version === 1 ? 0 : null, accepted: false };
}

/**
 * Whether the haulier may be handed the copy filed at the send, or its order is to be made again as it now reads:
 * the page and the PDF never say two things without a word. `now`: orderSays of the order as it is now, with the
 * conditions it carries (heldConditions). `delivered`: a full truck's goods are.
 */
export function copyStillHolds(
  trip: Pick<TruckingTripRecord, "kind" | "orderCopies" | "orderChangedAt" | "confirmedAt" | "rejectedAt" | "pinPrinted">,
  now: OrderSays,
  delivered = false,
): boolean {
  const copy = (trip.orderCopies ?? []).at(-1);
  if (!copy) return false;
  // It does not say that the dispatcher gives the PIN, and there is one: made again, it does.
  if (trip.pinPrinted && !copy.pinNoted) return false;
  // Changed and not sent again. While a full truck's order waits for its answer, the page says so and the haulier holds
  // the order it was sent; confirmed, rejected or delivered, the page shows the order as it is now without a word.
  if (trip.orderChangedAt && (trip.confirmedAt || trip.rejectedAt || delivered)) return false;
  if (trip.kind === "FTL" && trip.orderChangedAt) return true;
  // Sent while our company's details were missing or could not be read: made again, it names us once they can.
  if (!copy.ourCompany?.name) return false;
  // Stops, loads and a run's legs can change after the send with no mark: a copy that does not say what it lists (sent
  // before copies did) is not used, and the order is made again.
  if (copy.says !== now.says) return false;
  // So can the truck. A full-truck order that named none stays as it was sent: its haulier gives the truck itself.
  if (copy.truck !== now.truck && (copy.truck || trip.kind !== "FTL")) return false;
  // A depot that can't be read now is not taken for a changed one: made again, the order would lose its street.
  if (now.depots !== null && copy.depots !== now.depots) return false;
  return copy.conditions === now.conditions;
}

/**
 * The trip's order copies with the haulier's confirmation kept on the order it confirmed, as a patch for the
 * trip's write - for the moment OUR OWN change of the order clears that confirmation and asks for the order to be
 * sent again (Review 4, B minor 4). The haulier did answer: without this its confirmation was gone from
 * "confirmed", and when the truck then loaded without a second Confirm the scorecard counted "never answered".
 * `{}` when there is no confirmation or no copy to keep it on. A confirmation a person voids is not kept: that
 * one is taken back.
 */
export function keepingConfirmation(trip: { orderCopies?: StoredOrderCopy[] | null; confirmedAt: Date | null }): { orderCopies?: StoredOrderCopy[] } {
  const copies = trip.orderCopies ?? [];
  const last = copies.at(-1);
  if (!last || !trip.confirmedAt || last.confirmedAt) return {};
  return { orderCopies: [...copies.slice(0, -1), { ...last, confirmedAt: trip.confirmedAt.toISOString() }] };
}

/**
 * Whether the haulier's confirmation of the order still stands on its copies: it confirmed the order, our own change of
 * the order then cleared that (keepingConfirmation), and it has said no to no order since - its last answer on the
 * copies is the Confirm, and the trip holds no rejection now. Running work it accepted, as an order confirmed now is
 * (lib/haulierOpenWork orderRunning): a change of a detail does not make it new work.
 */
export function confirmationKept(trip: { orderCopies?: readonly StoredOrderCopy[] | null; rejectedAt: Date | null }): boolean {
  if (trip.rejectedAt) return false;
  const answered = [...(trip.orderCopies ?? [])].reverse().find((c) => c.confirmedAt || c.rejectedAt);
  return !!answered?.confirmedAt;
}
