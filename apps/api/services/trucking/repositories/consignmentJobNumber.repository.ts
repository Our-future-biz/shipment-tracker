import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "../db/db";
import { truckingConsignmentTable } from "../schemas/truckingConsignment.schema";

const c = truckingConsignmentTable;

/** A consignment whose job number was put right, with the number it had. */
export interface JobNumberFollowed {
  id: string;
  ref: string;
  tripId: string | null;
  from: string;
}

/**
 * The job's consignments (cancelled ones too: they are still listed) take the job's number as it is
 * now; one that has it already is left alone, so a repeat changes nothing. The number is the job's
 * own, not something a person edits here (no edit writes it): the version stays, so an edit open
 * meanwhile still saves.
 *
 * trucking_internal_charge keeps the job number each charge was written with and is NOT updated here: that ledger
 * is append-only (the trigger trucking_internal_charge_no_update refuses every UPDATE and DELETE, db/migrations/
 * 0000_baseline.sql), so an UPDATE would fail this whole transaction. A charge row keeps the number the job had when
 * it was written (the internal charge list shows it so); rows written after this carry the new one, and the job's
 * internal line is sent by the shipment id, not the number.
 */
export async function followJobNumber(tx: Tx, companyId: string, shipmentId: string, jobNumber: string): Promise<JobNumberFollowed[]> {
  const stale = await tx
    .select({ id: c.id, ref: c.ref, tripId: c.tripId, from: c.jobNumber })
    .from(c)
    .where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt), ne(c.jobNumber, jobNumber)))
    .orderBy(c.id)
    .for("update");
  if (!stale.length) return [];
  await tx
    .update(c)
    .set({ jobNumber, updatedAt: new Date() })
    .where(and(eq(c.companyId, companyId), inArray(c.id, stale.map((r) => r.id))));
  return stale;
}
