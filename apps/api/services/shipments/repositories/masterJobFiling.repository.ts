import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { FilingKey } from "../lib/managersCockpit";
import { masterJobTable } from "../schemas/masterJob.schema";
import { masterJobFilingTable as t, type MasterJobFilingRecord, type NewMasterJobFilingRecord } from "../schemas/masterJobFiling.schema";

const live = (companyId: string) => and(eq(t.companyId, companyId), isNull(t.deletedAt));

// The filings marked as sent on master jobs: at most one live one of a kind on each.
class MasterJobFilingRepository {
  /** Those of the master jobs named; of every one of the company when `ids` is left out. */
  async list(companyId: string, ids?: readonly string[], tx?: Tx): Promise<MasterJobFilingRecord[]> {
    if (ids?.length === 0) return [];
    return (tx ?? db)
      .select()
      .from(t)
      .where(and(live(companyId), ids ? inArray(t.masterJobId, [...ids]) : undefined));
  }

  /** Those of the master jobs named, each beside the vessel its master job sails on now. */
  async withVessels(companyId: string, ids: readonly string[]) {
    if (ids.length === 0) return [];
    return db
      .select({
        masterJobId: t.masterJobId,
        filing: t.filing,
        vessel: t.vessel,
        voyage: t.voyage,
        shipmentIds: t.shipmentIds,
        now: { vessel: masterJobTable.vessel, voyage: masterJobTable.voyage },
      })
      .from(t)
      .innerJoin(masterJobTable, and(eq(masterJobTable.id, t.masterJobId), eq(masterJobTable.companyId, t.companyId)))
      .where(and(live(companyId), inArray(t.masterJobId, [...ids])));
  }

  /** In the turn that holds the master job: the one there was, if any, makes room for it. */
  async put(tx: Tx, values: NewMasterJobFilingRecord): Promise<MasterJobFilingRecord> {
    await this.takeOff(tx, values.companyId, values.masterJobId, values.filing);
    const [row] = await tx.insert(t).values(values).returning();
    return row!;
  }

  /** The mark no longer answers for a tick on this shipment; it still says the shipment was in the box it was sent for. */
  async forgetTick(tx: Tx, id: string, companyId: string, shipmentId: string): Promise<void> {
    await tx
      .update(t)
      .set({ tickedIds: sql`array_remove(${t.tickedIds}, ${shipmentId}::uuid)`, updatedAt: new Date() })
      .where(and(live(companyId), eq(t.id, id)));
  }

  async takeOff(tx: Tx, companyId: string, masterJobId: string, filing: FilingKey): Promise<void> {
    const now = new Date();
    await tx
      .update(t)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(live(companyId), eq(t.masterJobId, masterJobId), eq(t.filing, filing)));
  }
}

export const masterJobFilingRepository = new MasterJobFilingRepository();
