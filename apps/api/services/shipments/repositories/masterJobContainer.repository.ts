import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { masterJobTable } from "../schemas/masterJob.schema";
import { masterJobContainerTable, type MasterJobContainerRecord } from "../schemas/masterJobContainer.schema";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import type { MasterJobContainerLine } from "../interfaces/interfaces";

class MasterJobContainerRepository extends TenantRepository<typeof masterJobContainerTable> {
  constructor() {
    super(db, masterJobContainerTable, "master_job_container");
  }

  async listByMasterJobId(masterJobId: string, companyId: string, tx?: Tx): Promise<MasterJobContainerRecord[]> {
    return (tx ?? this.db)
      .select()
      .from(masterJobContainerTable)
      .where(
        and(
          eq(masterJobContainerTable.companyId, companyId),
          eq(masterJobContainerTable.masterJobId, masterJobId),
          isNull(masterJobContainerTable.deletedAt),
        ),
      )
      .orderBy(asc(masterJobContainerTable.position), asc(masterJobContainerTable.createdAt));
  }

  /** The containers of several master jobs in one read, each one's in their order. */
  async listByMasterJobIds(masterJobIds: readonly string[], companyId: string): Promise<MasterJobContainerRecord[]> {
    if (masterJobIds.length === 0) return [];
    return this.db
      .select()
      .from(masterJobContainerTable)
      .where(and(eq(masterJobContainerTable.companyId, companyId), inArray(masterJobContainerTable.masterJobId, [...masterJobIds]), isNull(masterJobContainerTable.deletedAt)))
      .orderBy(asc(masterJobContainerTable.masterJobId), asc(masterJobContainerTable.position), asc(masterJobContainerTable.createdAt));
  }

  /**
   * Replaces the master job's containers with these, in the given order, in the transaction that holds the master job
   * (masterJobRepository.turn) and writes its shipments. Nothing points at the rows (the houses hold their own copies);
   * a line that names one of them keeps its id. Its containers are a change of the master job (its updatedAt): one being
   * deleted as nobody changed it stays (deleteEmpty).
   */
  async replaceInTurn(tx: Tx, masterJobId: string, companyId: string, lines: readonly MasterJobContainerLine[]): Promise<void> {
    const had = await tx
      .delete(masterJobContainerTable)
      .where(and(eq(masterJobContainerTable.companyId, companyId), eq(masterJobContainerTable.masterJobId, masterJobId)))
      .returning({ id: masterJobContainerTable.id });
    const ids = new Set(had.map((c) => c.id));
    if (lines.length > 0) {
      await tx.insert(masterJobContainerTable).values(
        lines.map((line, i) => ({
          // Each id once: a list that names one twice gives the second a new one.
          ...(line.id && ids.delete(line.id) ? { id: line.id } : {}),
          companyId,
          masterJobId,
          position: i,
          containerNumber: normalizeContainerNumber(line.containerNumber),
          sealNumber: line.sealNumber.trim(),
          type: line.type,
          shipmentIds: [...new Set(line.shipmentIds)],
        })),
      );
    }
    await tx.update(masterJobTable).set({ updatedAt: new Date() }).where(and(eq(masterJobTable.id, masterJobId), eq(masterJobTable.companyId, companyId)));
  }

  /**
   * Takes a shipment out of the master job's containers: in one statement, so a save of the list at the same
   * moment is never undone by a copy read before it. In `tx` when given, one that holds the master job.
   */
  async unassignShipment(masterJobId: string, companyId: string, shipmentId: string, tx?: Tx): Promise<void> {
    const work = async (on: Tx) => {
      const [held] = await on
        .select({ id: masterJobTable.id })
        .from(masterJobTable)
        .where(and(eq(masterJobTable.id, masterJobId), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
        .for("update");
      if (!held) return;
      await on
        .update(masterJobContainerTable)
        .set({ shipmentIds: sql`array_remove(${masterJobContainerTable.shipmentIds}, ${shipmentId}::uuid)`, updatedAt: new Date() })
        .where(and(eq(masterJobContainerTable.companyId, companyId), eq(masterJobContainerTable.masterJobId, masterJobId), isNull(masterJobContainerTable.deletedAt)));
    };
    await (tx ? work(tx) : this.db.transaction(work));
  }
}

export const masterJobContainerRepository = new MasterJobContainerRepository();
