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

// The one way a day goes back once the gate wrote it (Test Council S3-04): a stamp voided at the gate takes
// back its own day - the fence refuses every person, so "correct it in Shipments" could not be done.
export type WarehouseDayKind = "received" | "released";
export const TAKE_BACK_FIELD = { received: "warehouseReceivedDate", released: "warehouseReleasedDate" } as const;
export const isWarehouseDayKind = (v: unknown): v is WarehouseDayKind => v === "received" || v === "released";

/** A stored day as YYYY-MM-DD ("" when empty). */
export const dayOf = day;

/**
 * The shipment still holds the day the voided stamp wrote: only then is it emptied. Another day (a later stamp's,
 * one set in Shipments before the switch) and an empty one are left as they are.
 */
export const holdsVoidedDay = (current: unknown, voidedDay: string): boolean => !!day(voidedDay) && day(current) === day(voidedDay);

/** How far the gate's clock (the outbox row) and Shipments' (the history line) may stand apart. */
export const GATE_WRITE_SLACK_MS = 60_000;

/**
 * The day on the shipment is one the gate's own delivery wrote (review of fix step 4, Minor 2): the newest line of
 * the day's history sets exactly that day, and was written since the voided stamp's update was queued (`since`).
 * A day a person typed - before the company was switched, or the same day the stamp then sent again, which
 * changes nothing and leaves no line - is not the gate's, and a void never empties it.
 */
export function gateWroteDay(last: { newValue: string | null; changedAt: Date } | null | undefined, voidedDay: string, since: Date): boolean {
  return !!last && !!day(voidedDay) && day(last.newValue) === day(voidedDay) && last.changedAt.getTime() >= since.getTime() - GATE_WRITE_SLACK_MS;
}

/** Why a person cannot change them on a switched job. The words of Warehouse Concept's SWITCHED_JOB (services/switchOver). */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";
