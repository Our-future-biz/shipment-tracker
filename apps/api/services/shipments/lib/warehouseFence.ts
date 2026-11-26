// The switch-over's fence (Owl Council 2, M6 / T2): once a company works in Warehouse Concept, the
// warehouse dates of a job that is a position there are set at its gate - a person's edit of them
// in Shipments (the live Warehouse's In / Stock / Out pages write them too) would be a second hand
// on the same dates. The app's own writes (the gate's) are never asked. Pure.

const DATES = ["warehouseReceivedDate", "warehouseReleasedDate"] as const;

const day = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 10) : "");

/** Whether a save changes the job's Warehouse Received or Warehouse Released day. */
export function changesWarehouseDates(existing: Partial<Record<(typeof DATES)[number], string | null>>, data: Record<string, unknown>): boolean {
  return DATES.some((key) => key in data && day(data[key]) !== day(existing[key]));
}

/** Why a person cannot change them on a switched job. The words of Warehouse Concept's SWITCHED_JOB (services/switchOver). */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";
