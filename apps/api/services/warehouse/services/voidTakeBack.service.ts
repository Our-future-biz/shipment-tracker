import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import type { Tx } from "../repositories/warehouseSection.repository";
import type { GateEvent } from "../schemas/gateMovement.schema";
import type { ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";
import { TYPED_DAY_STAMP } from "./positionReceipt";
import { dayToTakeBack, mayHoldOtherDay, takeBackQueued, takeBackRow, takenBackWhenItLands, typedDayStays, type CaughtBy, type TakeBack, type TakeBackKind } from "./voidTakeBack";

/**
 * A void queues the take-back of the day its stamp wrote to the shipment (Test Council S3-04; the rule is in
 * voidTakeBack), in the void's own transaction: `owed` are the voided stamp's outbox rows as the void found
 * them. The rows that wrote the day are marked taken back, so a later void of the same step (stamped again and
 * voided again before anything new was sent) does not take the old day back a second time. Returns what is
 * taken back, or null when the stamp left no day on the shipment.
 */
export async function queueTakeBack(
  tx: Tx,
  m: { companyId: string; id: string; shipmentId: string | null },
  owed: ShipmentOutboxRecord[],
  actor: { userId: string; role: string },
): Promise<TakeBack | null> {
  if (!m.shipmentId) return null;
  const take = dayToTakeBack(owed);
  if (!take) return null;
  await shipmentOutboxRepository.enqueue(tx, [takeBackRow({ companyId: m.companyId, id: m.id, shipmentId: m.shipmentId }, take, actor)]);
  await shipmentOutboxRepository.markTakenBack(tx, take.rowIds, m.companyId);
  return take;
}

/**
 * What the void of a tally, a receipt or a container gate-out does about the day it gave the shipment, and
 * says: the day is taken back (or will be when it lands). `events` go on the record.
 *
 * `typedDay`: the typed "Received in warehouse" day the void gives the position back, when that day is the
 * shipment's too (typedReceivedDay - linked import cargo). Then the shipment keeps it (WHC-2477: the void used to
 * empty the shipment's day while the position stood received on the typed day). Only a different day the stamp
 * wrote or may have written (a manager moved the receipt's day earlier) is put right, by sending the typed day
 * again; one still on its way is put right when it lands (shipmentOutbox.service, sendTakeBack).
 *
 * `caughtBy`: a re-link, a cleared date, a delete or a removal takes the day back in the same way; a day still on
 * its way is then told as caught by that, not by a void.
 */
export async function voidedDayOnShipment(
  tx: Tx,
  m: { companyId: string; id: string; shipmentId: string | null; positionRef?: string | null },
  owed: ShipmentOutboxRecord[],
  actor: { userId: string; role: string },
  which: TakeBackKind,
  from: string,
  at: string,
  by: string,
  typedDay = "",
  caughtBy: CaughtBy = "void",
): Promise<{ events: GateEvent[]; notice: string; takesBack: boolean }> {
  const nothing = { events: [], notice: "", takesBack: false };
  if (!m.shipmentId) return nothing;
  // A row being sent at this very moment is put right when it lands (shipmentOutbox.service); the void (or the change, `caughtBy`) says so.
  const inFlight = owed.some((r) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > Date.now());
  const landing = () => {
    const lands = takenBackWhenItLands(which, from, at, by, caughtBy);
    return { events: [lands.event], notice: lands.notice };
  };
  if (which === "received" && typedDay) {
    const written = dayToTakeBack(owed);
    // Nothing reached the shipment yet; one on its way is told, as on a record with no typed day (review of system-29).
    if (!written) return inFlight ? { ...landing(), takesBack: false } : nothing;
    const resent = mayHoldOtherDay(owed, typedDay);
    // Settled by this void: a later one of the same step does not count these rows again.
    await shipmentOutboxRepository.markTakenBack(tx, written.rowIds, m.companyId);
    if (resent) {
      await shipmentOutboxRepository.enqueue(tx, [
        {
          companyId: m.companyId,
          movementId: m.id,
          shipmentId: m.shipmentId,
          kind: "received",
          stamp: TYPED_DAY_STAMP,
          payload: { warehouseReceivedDate: typedDay, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) },
          actingUserId: actor.userId,
          actingRole: actor.role,
        },
      ]);
    }
    const stays = typedDayStays(typedDay, from, at, by, resent);
    // takesBack: there is a row to deliver now (the typed day sent again).
    return { events: [stays.event], notice: stays.notice, takesBack: resent };
  }
  const take = await queueTakeBack(tx, m, owed, actor);
  if (take && !take.maybe) {
    const queued = takeBackQueued(take, from, at, by);
    return { events: [queued.event], notice: queued.notice, takesBack: true };
  }
  if (inFlight) return { ...landing(), takesBack: !!take };
  // Only maybe on the shipment (tried, never settled as sent): asked quietly, said only if a day really goes.
  return { ...nothing, takesBack: !!take };
}
