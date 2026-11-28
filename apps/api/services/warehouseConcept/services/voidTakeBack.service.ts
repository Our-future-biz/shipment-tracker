import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import type { Tx } from "../repositories/warehouseSection.repository";
import type { GateEvent } from "../schemas/gateMovement.schema";
import type { ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";
import { dayToTakeBack, notChangedBack, takeBackQueued, takeBackRow, takenBackWhenItLands, type TakeBack, type TakeBackKind } from "./voidTakeBack";
import { warehouseSwitchService } from "./warehouseSwitch.service";

/**
 * Whether a void takes its day back at all (review of fix step 4, Minor 2): only for a company that works in
 * Warehouse Concept. For any other (a superadmin's trial on a live company) the shipment's days are set by its
 * people in Shipments, and a void must change nothing there.
 */
export const takesDaysBack = (companyId: string): Promise<boolean> => warehouseSwitchService.switched(companyId);

/**
 * A void queues the take-back of the day its stamp wrote to the shipment (Test Council S3-04; the rule is in
 * voidTakeBack), in the void's own transaction: `owed` are the voided stamp's outbox rows as the void found
 * them. The rows that wrote the day are marked taken back, so a later void of the same step (stamped again and
 * voided again before anything new was sent) does not take the old day back a second time. Returns what is
 * taken back, or null when the stamp left no day on the shipment - or the company is not switched.
 */
export async function queueTakeBack(
  tx: Tx,
  m: { companyId: string; id: string; shipmentId: string | null },
  owed: ShipmentOutboxRecord[],
  actor: { userId: string; role: string },
  switched: boolean,
): Promise<TakeBack | null> {
  if (!m.shipmentId || !switched) return null;
  const take = dayToTakeBack(owed);
  if (!take) return null;
  await shipmentOutboxRepository.enqueue(tx, [takeBackRow({ companyId: m.companyId, id: m.id, shipmentId: m.shipmentId }, take, actor)]);
  await shipmentOutboxRepository.markTakenBack(tx, take.rowIds, m.companyId);
  return take;
}

/**
 * What the void of a tally, a receipt or a container gate-out does about the day it gave the shipment, and
 * says: for a switched company the day is taken back (or will be when it lands); for any other nothing is
 * changed and the record says the shipment may need correcting, as before. `events` go on the record.
 */
export async function voidedDayOnShipment(
  tx: Tx,
  m: { companyId: string; id: string; shipmentId: string | null },
  owed: ShipmentOutboxRecord[],
  actor: { userId: string; role: string },
  which: TakeBackKind,
  from: string,
  at: string,
  by: string,
): Promise<{ events: GateEvent[]; notice: string; takesBack: boolean; notChanged: boolean }> {
  const nothing = { events: [], notice: "", takesBack: false, notChanged: false };
  if (!m.shipmentId) return nothing;
  const inFlight = owed.some((r) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > Date.now());
  if (!(await takesDaysBack(m.companyId))) {
    if (!owed.some((r) => r.status === "sent") && !inFlight) return nothing;
    const left = notChangedBack(which, from, at, by);
    return { events: [left.event], notice: left.notice, takesBack: false, notChanged: true };
  }
  const take = await queueTakeBack(tx, m, owed, actor, true);
  if (take && !take.maybe) {
    const queued = takeBackQueued(take, from, at, by);
    return { events: [queued.event], notice: queued.notice, takesBack: true, notChanged: false };
  }
  if (inFlight) {
    const lands = takenBackWhenItLands(which, from, at, by);
    return { events: [lands.event], notice: lands.notice, takesBack: !!take, notChanged: false };
  }
  // Only maybe on the shipment (tried, never settled as sent): asked quietly, said only if a day really goes.
  return { ...nothing, takesBack: !!take };
}
