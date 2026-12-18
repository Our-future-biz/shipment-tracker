import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import { pragueInstant } from "./pragueInstant";
import type { ExpectArrivalInput } from "./warehouseLink";

// A groupage consignment whose goods the customer brings to our warehouse has no pick-up run, so no
// trip announces it there. The booking does: our warehouse expects the goods on the pick-up day, under
// the consignment's reference - without it there was no position to gate in, and so nothing to hand to
// a delivery run or a partner (TRC-2905).

/** The `tripKind` of such an announcement (Warehouse: services/tripSource CUSTOMER_DELIVERY). */
export const CUSTOMER_DELIVERY = "CUSTOMER_DELIVERY";
/** When the goods are expected with no time given: as a pick-up run arrives. */
const DEFAULT_TIME = "14:00";

type Announced = Pick<
  TruckingConsignmentRecord,
  "id" | "ref" | "shipmentId" | "scope" | "selfDelivered" | "cancelledAt" | "gateInAt" | "customerName" | "pickupDate" | "pickupTime" | "load"
>;

/** What our warehouse is told of the goods the customer brings; null when it expects none from the customer. */
export function customerDelivery(c: Announced): ExpectArrivalInput | null {
  if (c.scope !== "LTL" || !c.selfDelivered || c.cancelledAt || c.gateInAt) return null;
  return {
    shipmentId: c.shipmentId,
    tripRef: c.ref,
    tripKind: CUSTOMER_DELIVERY,
    // The booking's id: the warehouse's marker links to the consignment.
    tripId: c.id,
    haulierName: c.customerName,
    // The customer's truck is not known here: the gate types it.
    plate: "",
    driver: "",
    driverPhone: "",
    expectedAt: pragueInstant(c.pickupDate, c.pickupTime || DEFAULT_TIME).toISOString(),
    pieces: c.load.pieces,
    weightKg: c.load.weightKg,
    cbm: c.load.cbm,
  };
}
