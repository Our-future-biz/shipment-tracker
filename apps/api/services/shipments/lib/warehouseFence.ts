// What Warehouse's delivery into Shipments needs: the take-back of a voided gate day. People never write
// the two warehouse dates (lib/shipmentEditRule WAREHOUSE_DATES_BY_WAREHOUSE). Pure.

const day = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 10) : "");

// The one way a day goes back once the gate wrote it (Test Council S3-04): a stamp voided at the gate takes
// back its own day - no person may write it, so "correct it in Shipments" could not be done.
export type WarehouseDayKind = "received" | "released";
export const TAKE_BACK_FIELD = { received: "warehouseReceivedDate", released: "warehouseReleasedDate" } as const;
export const isWarehouseDayKind = (v: unknown): v is WarehouseDayKind => v === "received" || v === "released";

/** A stored day as YYYY-MM-DD ("" when empty). */
export const dayOf = day;

/**
 * The shipment still holds the day the voided stamp wrote: only then is it emptied. Another day (a later stamp's,
 * one a person set in Shipments while people still could) and an empty one are left as they are.
 */
export const holdsVoidedDay = (current: unknown, voidedDay: string): boolean => !!day(voidedDay) && day(current) === day(voidedDay);

/** How far the gate's clock (the outbox row) and Shipments' (the history line) may stand apart. */
export const GATE_WRITE_SLACK_MS = 60_000;

/**
 * The day on the shipment is one the gate's own delivery wrote (review of fix step 4, Minor 2): the newest line of
 * the day's history sets exactly that day, and was written since the voided stamp's update was queued (`since`).
 * A day a person typed - while people still could, or the same day the stamp then sent again, which changes
 * nothing and leaves no line - is not the gate's, and a void never empties it.
 */
export function gateWroteDay(last: { newValue: string | null; changedAt: Date } | null | undefined, voidedDay: string, since: Date): boolean {
  return !!last && !!day(voidedDay) && day(last.newValue) === day(voidedDay) && last.changedAt.getTime() >= since.getTime() - GATE_WRITE_SLACK_MS;
}
