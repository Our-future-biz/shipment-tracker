// Rules of bringing a shipment into Warehouse as a position: which shipments are refused, and the
// received day a shipment's cargo already has, carried into its position. Pure rules.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Shipments' status of a cancelled job (CANCELLED_STATUS in the shipments service). */
export const CANCELLED_SHIPMENT = "Cancelled Shipment";

/** What the import reads of a shipment to carry it over. */
export interface CarriedShipment {
  jobNumber?: string | null;
  status?: string | null;
  warehouseReceivedDate?: string | null;
  warehouseReleasedDate?: string | null;
}

/**
 * Why a shipment is not imported as a position, or null. A cancelled one brings no cargo. One the
 * warehouse already released has no cargo left to receive or release: importing it made a position
 * "Expected" for cargo long gone.
 */
export function importRefusal(s: CarriedShipment): string | null {
  if ((s.status ?? "").trim() === CANCELLED_SHIPMENT) return "The shipment is cancelled — there is no cargo to bring in";
  const released = (s.warehouseReleasedDate ?? "").trim();
  return released ? `Already released from the warehouse on ${dmy(released)} — there is no cargo left to bring in` : null;
}

/** The day the shipment's cargo was received in the warehouse (YYYY-MM-DD), carried into its position; "" when it has none. */
export const carriedReceivedDay = (s: CarriedShipment): string => {
  const day = (s.warehouseReceivedDate ?? "").trim().slice(0, 10);
  return DAY.test(day) ? day : "";
};

export const CARRIED_OVER_EVENT = "carriedOver";

const dmy = (day: string) => (DAY.test(day.slice(0, 10)) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
