import { APIError } from "encore.dev/api";
import { type Tx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";

/*
 * THE ONE LOCK ORDER OF TRUCKING (Test Council S13-01, S8-13)
 * ============================================================
 * Every Trucking transaction takes its locks in this order, top to bottom, and never goes back up:
 *
 *   0. The desk locks taken before any row (advisory, to the end of the transaction):
 *        the consignment's POD lock          truckingDocumentRepository.lockPod / assertNoPod
 *        the haulier's invoice lock          haulierInvoiceRepository.lockHaulier - and, under it, that
 *                                            haulier's invoice rows (written only while it is held). Taken
 *                                            too by every change of what an invoice is matched against (a
 *                                            trip's price, charges or extras, a partner's price, a claim),
 *                                            which reads the haulier's invoices again under it
 *   1. CONSIGNMENTS, in id order, in one statement:
 *        a job's                             lockJob (consignmentRepository.forShipmentLocked)
 *        an LTL trip's, over several jobs    lockTripCargo (consignmentRepository.lockInOrder)
 *        the warehouse gate's                consignmentRepository.ltlForShipmentLocked
 *      A transaction that writes ONE consignment and no trip before it may take that row by its
 *      guarded UPDATE instead (Edit, Return to sender, a notice): one row is in id order by itself.
 *   2. THE TRIP                              tripRepository.lock / .update, then its haulier links
 *   3. Rows that hang on those two and are never locked before them: legs, documents, outbox rows
 *      and events. An exception's row is written under its job's lock (decide, change the haulier's
 *      extra, close after the POD) or by itself; the trip it pays an extra on comes after it.
 *   4. The leaves, after which nothing new is locked: the TCZ / LCZ number (allocateRef) and the
 *      internal ledger lock (internalRepository.lockLedger).
 *
 * Why consignments first: every stamp, POD, cancel and Billing step has to settle the whole job, so
 * it must hold the job's consignments before it knows which trips it will write. A transaction that
 * took a trip first and its consignment second met those head-on and Postgres killed one of the two
 * (40P01): the haulier's Confirm on its link against "Record confirmation…" or Swap haulier.
 *
 * Rules that follow:
 *   - A transaction that writes a trip AND a consignment calls lockJob (FTL) or lockTripCargo (LTL)
 *     before its first trip write. tests/lockOrder.test.ts reads every Trucking transaction and
 *     fails when one writes a trip before it holds its consignments.
 *   - Work out the new status from the rows the lock returns, not from a copy read before the
 *     transaction: the transaction that used to deadlock now waits, and then sees the other's write.
 *     A decision made on the copy itself (an order checked and printed from it) is turned back when the
 *     locked row differs (changedSinceRead).
 *   - No call to another service (Shipments, Invoicing, auth, the Customer Database, e-mail, the
 *     documents bucket's upload) while these locks are held: read what is needed before the
 *     transaction, send what is owed through the outbox after it.
 *   - A customer's rename (customerLinks.repository) follows the same order: its own advisory lock, then
 *     the customer's consignments in id order, then the trips it is the haulier of, in id order. The
 *     name is read from the Customer Database before the transaction, and again after it.
 *   - What a transaction needs from elsewhere is worked out first: the internal charge of a POD check is
 *     rated before the job is locked (consignment.service withInternalPrice).
 *   - Other tables' own locks (tariff versions, portal users and their throttle, the settings and the
 *     switch row) are taken alone, in transactions that touch no consignment or trip.
 */

const TRIP_CHANGED = "The trip was changed by someone else. Reload and try again.";

/**
 * Whether a consignment read before the transaction is gone from the rows the lock returned, or was written since
 * (every write bumps its version). A decision taken on the copy - a transport order checked and printed from it -
 * is then not the one to commit: the caller turns back to reload.
 */
export function changedSinceRead(read: Pick<TruckingConsignmentRecord, "id" | "version">[], held: Pick<TruckingConsignmentRecord, "id" | "version">[]): boolean {
  const now = new Map(held.map((c) => [c.id, c.version]));
  return read.some((c) => now.get(c.id) !== c.version);
}

/** Step 1 for one job: every consignment of the job, locked in id order; the rows as they are now. */
export async function lockJob(tx: Tx, companyId: string, shipmentId: string): Promise<TruckingConsignmentRecord[]> {
  return consignmentRepository.forShipmentLocked(tx, companyId, shipmentId);
}

/**
 * Steps 1 and 2 for a trip that carries several jobs (an LTL run): the consignments on the trip's
 * legs - with `also`: the consignments about to be put on it, or a whole job - locked in id order
 * in one statement, then the trip row. A leg put on the trip between the two (only ever done under
 * the trip's lock) would leave a consignment unlocked: that transaction is turned back to reload.
 * Null trip = no such trip.
 */
export async function lockTripCargo(
  tx: Tx,
  companyId: string,
  tripIds: string[],
  also: { consignmentIds?: string[]; shipmentId?: string | null } = {},
): Promise<{ trips: TruckingTripRecord[]; consignments: TruckingConsignmentRecord[] }> {
  const consignments = await consignmentRepository.lockInOrder(tx, companyId, { tripIds, ...also });
  const held = new Set(consignments.map((c) => c.id));
  const trips: TruckingTripRecord[] = [];
  // Several trips in id order too, so two transactions over the same trips take them alike.
  for (const id of [...new Set(tripIds)].sort()) {
    const trip = await tripRepository.lock(tx, companyId, id);
    if (trip) trips.push(trip);
  }
  const legs = await legRepository.forTrips(companyId, trips.map((t) => t.id), tx);
  const notHeld = [...new Set(legs.map((l) => l.consignmentId).filter((id) => !held.has(id)))];
  if (notHeld.length && (await consignmentRepository.findMany(companyId, notHeld, tx)).length) throw APIError.aborted(TRIP_CHANGED);
  return { trips, consignments };
}
