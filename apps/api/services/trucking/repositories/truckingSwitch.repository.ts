import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { truckingSwitchTable, type TruckingSwitchEvent, type TruckingSwitchRecord } from "../schemas/truckingSwitch.schema";

const s = truckingSwitchTable;
const MAX_EVENTS = 100;

export interface TruckingSwitchValues {
  mode: "off" | "on";
  cutoverDay: string;
  pilotUserIds: string[];
  /** Left out = kept as it is */
  financeUserIds?: string[];
}

// A company's Trucking switch (Owl Council 3, T6): one row, made on its first change.
class TruckingSwitchRepository {
  async find(companyId: string): Promise<TruckingSwitchRecord | null> {
    const [row] = await db.select().from(s).where(and(eq(s.companyId, companyId), isNull(s.deletedAt)));
    return row ?? null;
  }

  /** Sets the switch and adds the change to its history (the latest MAX_EVENTS kept). */
  async set(companyId: string, values: TruckingSwitchValues, by: string, event: TruckingSwitchEvent): Promise<TruckingSwitchRecord> {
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

export const truckingSwitchRepository = new TruckingSwitchRepository();
