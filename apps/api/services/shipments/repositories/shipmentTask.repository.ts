import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { shipmentTaskTable, type ShipmentTaskRecord } from "../schemas/shipmentTask.schema";

class ShipmentTaskRepository extends TenantRepository<typeof shipmentTaskTable> {
  constructor() {
    super(db, shipmentTaskTable, "shipment_task");
  }

  async listByShipmentId(shipmentId: string, companyId: string): Promise<ShipmentTaskRecord[]> {
    return this.db
      .select()
      .from(shipmentTaskTable)
      .where(
        and(
          eq(shipmentTaskTable.companyId, companyId),
          eq(shipmentTaskTable.shipmentId, shipmentId),
          isNull(shipmentTaskTable.deletedAt),
        ),
      );
  }

  /** Which of these shipments have the task ticked. */
  async tickedAmong(shipmentIds: readonly string[], companyId: string, taskKey: string, tx?: Tx): Promise<Map<string, Date | null>> {
    if (shipmentIds.length === 0) return new Map();
    const t = shipmentTaskTable;
    const rows = await (tx ?? this.db)
      .select({ id: t.shipmentId, at: t.completedAt })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, [...shipmentIds]), eq(t.taskKey, taskKey), eq(t.completed, true), isNull(t.deletedAt)));
    return new Map(rows.map((r) => [r.id, r.at]));
  }

  // One statement, so two clicks at once can't create the task twice. A completed task
  // stays completed: the update only applies while it is still open. Only a manager takes one back (reopen).
  async upsert(
    shipmentId: string,
    companyId: string,
    taskKey: string,
    completed: boolean,
    completedById?: string,
    tx?: Tx,
    now = new Date(),
  ): Promise<ShipmentTaskRecord> {
    const database = tx ?? this.db;
    const values = {
      completed,
      completedAt: completed ? now : null,
      completedById: completedById ?? null,
    };
    const [row] = await database
      .insert(shipmentTaskTable)
      .values({ companyId, shipmentId, taskKey, ...values })
      .onConflictDoUpdate({
        target: [shipmentTaskTable.companyId, shipmentTaskTable.shipmentId, shipmentTaskTable.taskKey],
        targetWhere: sql`deleted_at IS NULL`,
        set: { ...values, updatedAt: now },
        setWhere: eq(shipmentTaskTable.completed, false),
      })
      .returning();
    if (row) return row;
    // Already completed: the conflict update was skipped, so return the row as it is.
    const [existing] = await database
      .select()
      .from(shipmentTaskTable)
      .where(
        and(
          eq(shipmentTaskTable.companyId, companyId),
          eq(shipmentTaskTable.shipmentId, shipmentId),
          eq(shipmentTaskTable.taskKey, taskKey),
          isNull(shipmentTaskTable.deletedAt),
        ),
      )
      .limit(1);
    return existing!;
  }

  /**
   * Takes a tick back: a manager correcting a mistake, the reason in the audit log - or the app, in the shipment's write
   * turn, when what it ticked no longer holds. Null when it isn't ticked.
   */
  async reopen(shipmentId: string, companyId: string, taskKey: string, tx?: Tx): Promise<ShipmentTaskRecord | null> {
    const [row] = await (tx ?? this.db)
      .update(shipmentTaskTable)
      .set({ completed: false, completedAt: null, completedById: null, updatedAt: new Date() })
      .where(
        and(
          eq(shipmentTaskTable.companyId, companyId),
          eq(shipmentTaskTable.shipmentId, shipmentId),
          eq(shipmentTaskTable.taskKey, taskKey),
          eq(shipmentTaskTable.completed, true),
          isNull(shipmentTaskTable.deletedAt),
        ),
      )
      .returning();
    return row ?? null;
  }
}

export const shipmentTaskRepository = new ShipmentTaskRepository();
