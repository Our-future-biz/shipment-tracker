import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { PlannerSettings } from "../interfaces/interfaces";
import { plannerSettingTable as t, type PlannerSettingRecord } from "../schemas/plannerSetting.schema";

// A save's time is always later than the one before it, whatever the two clocks say: it is the
// settings' version.
const laterThanStored = sql`greatest(now(), ${t.updatedAt} + interval '1 millisecond')`;

// The one settings row of a company. Every statement names the company.
export const plannerSettingRepository = {
  async get(companyId: string): Promise<PlannerSettingRecord | null> {
    const [row] = await db.select().from(t).where(eq(t.companyId, companyId)).limit(1);
    return row ?? null;
  },

  /**
   * Writes the company's settings, but only while they are still the version the editor started from:
   * `basedOn` is the `updatedAt` the editor was given (compared to the millisecond), null when the
   * company had none, undefined when it is not known and nothing is compared. One statement, so two
   * saves at the same moment cannot both pass. Null when somebody saved them meanwhile.
   */
  async save(companyId: string, { clearance, oogWarning, heavyPiece, roadWeight }: PlannerSettings, userId: string, basedOn?: Date | null): Promise<PlannerSettingRecord | null> {
    const values = {
      ...clearance,
      oogWidthMm: oogWarning.widthMm,
      oogOverEndMm: oogWarning.overEndMm,
      oogHeightMm: oogWarning.heightMm,
      heavyWarnKg: heavyPiece.warnKg,
      heavyMoveKg: heavyPiece.moveKg,
      roadGross20Kg: roadWeight.gross20Kg,
      roadGross40Kg: roadWeight.gross40Kg,
      updatedByUserId: userId,
    };
    const changes = { ...values, updatedAt: laterThanStored };
    if (basedOn) {
      const [row] = await db
        .update(t)
        .set(changes)
        .where(and(eq(t.companyId, companyId), sql`date_trunc('milliseconds', ${t.updatedAt}) <= ${basedOn.toISOString()}::timestamptz`))
        .returning();
      return row ?? null;
    }
    const insert = db.insert(t).values({ companyId, ...values });
    const [row] = await (basedOn === null ? insert.onConflictDoNothing({ target: t.companyId }) : insert.onConflictDoUpdate({ target: t.companyId, set: changes })).returning();
    return row ?? null;
  },
};
