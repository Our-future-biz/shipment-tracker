import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { roeSettingTable as t, type NewRoeSettingRecord, type RoeSettingRecord } from "../schemas/roeSetting.schema";

class RoeSettingRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "roe_setting");
  }

  // The setting in force on `date`: newest effective date first, then the latest change that day.
  async inForce(companyId: string, date: string): Promise<RoeSettingRecord | null> {
    const [row] = await this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), lte(t.effectiveFrom, date), isNull(t.deletedAt)))
      .orderBy(desc(t.effectiveFrom), desc(t.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * Adds a change, unless the newest one of its day is the very same (the same %, note and person): a save
   * sent again after its answer was lost, or Save clicked twice, is one change. Saves of a company take turns.
   */
  async addOnce(companyId: string, change: Pick<NewRoeSettingRecord, "pct" | "effectiveFrom" | "note" | "changedBy">): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`roe_setting:${companyId}`}))`);
      const [newest] = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.effectiveFrom, change.effectiveFrom), isNull(t.deletedAt)))
        .orderBy(desc(t.createdAt))
        .limit(1);
      const same = newest && Number(newest.pct) === Number(change.pct) && newest.note === change.note && newest.changedBy === change.changedBy;
      // The moment of the insert, not of the transaction: a save that waited for its turn must be the newer one.
      if (!same) await tx.insert(t).values({ ...change, companyId, createdAt: sql`clock_timestamp()` });
    });
  }

  async history(companyId: string): Promise<RoeSettingRecord[]> {
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), isNull(t.deletedAt)))
      .orderBy(desc(t.effectiveFrom), desc(t.createdAt));
  }
}

export const roeSettingRepository = new RoeSettingRepository();
