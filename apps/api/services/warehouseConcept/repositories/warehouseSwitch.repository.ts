import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { warehouseSwitchTable, type SwitchEvent, type WarehouseSwitchRecord } from "../schemas/warehouseSwitch.schema";

const s = warehouseSwitchTable;
const MAX_EVENTS = 100;

// A company's switch between the live Warehouse and Warehouse Concept: one row, made on its first change.
class WarehouseSwitchRepository {
  async find(companyId: string): Promise<WarehouseSwitchRecord | null> {
    const [row] = await db.select().from(s).where(and(eq(s.companyId, companyId), isNull(s.deletedAt)));
    return row ?? null;
  }

  /** Sets the switch and adds the change to its history (the latest MAX_EVENTS kept). */
  async set(companyId: string, values: { mode: "live" | "concept"; cutoverDay: string }, by: string, event: SwitchEvent): Promise<WarehouseSwitchRecord> {
    const appended = sql`(SELECT COALESCE(jsonb_agg(e ORDER BY ord), '[]'::jsonb) FROM (
      SELECT e, ord FROM jsonb_array_elements(${s.events} || ${JSON.stringify([event])}::jsonb) WITH ORDINALITY AS x(e, ord)
      ORDER BY ord DESC LIMIT ${MAX_EVENTS}) kept)`;
    const [updated] = await db
      .update(s)
      .set({ ...values, updatedBy: by, events: appended, updatedAt: new Date() })
      .where(and(eq(s.companyId, companyId), isNull(s.deletedAt)))
      .returning();
    if (updated) return updated;
    const [inserted] = await db
      .insert(s)
      .values({ companyId, ...values, updatedBy: by, events: [event] })
      .onConflictDoNothing()
      .returning();
    // Made by somebody else at the same moment: set on that row.
    return inserted ?? this.set(companyId, values, by, event);
  }
}

export const warehouseSwitchRepository = new WarehouseSwitchRepository();
