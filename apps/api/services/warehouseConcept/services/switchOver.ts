// Rules of the import into Warehouse (Owl Council 2, M6 / T2 / T5): cargo already in stock came
// into the Concept as Expected, and cargo already released came in at all. Pure rules.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What the import reads of a shipment to carry it over. */
export interface CarriedShipment {
  jobNumber?: string | null;
  warehouseReceivedDate?: string | null;
  warehouseReleasedDate?: string | null;
}

/**
 * Why a shipment is not imported as a position, or null: one the warehouse already released has
 * no cargo left to receive or release - importing it made a position "Expected" for cargo long gone.
 */
export function importRefusal(s: CarriedShipment): string | null {
  const released = (s.warehouseReleasedDate ?? "").trim();
  return released ? `Already released from the warehouse on ${dmy(released)} — there is no cargo left to bring in` : null;
}

/** The day the live Warehouse received the shipment's cargo (YYYY-MM-DD), carried into its position; "" when it has none. */
export const carriedReceivedDay = (s: CarriedShipment): string => {
  const day = (s.warehouseReceivedDate ?? "").trim().slice(0, 10);
  return DAY.test(day) ? day : "";
};

export const CARRIED_OVER_EVENT = "carriedOver";

/** Why a person cannot change a job with a position's warehouse dates in Shipments or its live Warehouse sections. */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";

const dmy = (day: string) => (DAY.test(day.slice(0, 10)) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
