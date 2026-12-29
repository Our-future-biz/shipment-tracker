import { eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { checklistFor } from "../lib/coLoadingLog";
import { ChangedMeanwhile, stepsDiffer } from "../lib/coLoadingMeanwhile";
import { DEFAULT_PLANNING_VOLUME_PCT } from "../lib/coLoadingSettings";
import { coLoadingSettingTable as t, type CoLoadingSettingRecord } from "../schemas/coLoadingSetting.schema";

/**
 * Writes one part of the company's settings. A company with no row yet gets one first, with the planning
 * share it was planning with, so there is a row to lock: when `differs` says the part is no longer what the
 * dialog showed, ChangedMeanwhile is thrown and nothing is written - no row either. Only that part is judged.
 */
const writePart = (companyId: string, userId: string, planningVolumePct: number, set: Partial<CoLoadingSettingRecord>, differs: (now: CoLoadingSettingRecord) => boolean): Promise<CoLoadingSettingRecord> =>
  db.transaction(async (tx) => {
    await tx.insert(t).values({ companyId, planningVolumePct, updatedById: userId }).onConflictDoNothing();
    const [now] = await tx.select().from(t).where(eq(t.companyId, companyId)).for("update");
    if (differs(now!)) throw new ChangedMeanwhile();
    const [row] = await tx
      .update(t)
      .set({ ...set, updatedById: userId, updatedAt: sql`now()` })
      .where(eq(t.companyId, companyId))
      .returning();
    return row!;
  });

// The one Co-Loading settings row of a company. Every statement names the company.
export const coLoadingSettingRepository = {
  async get(companyId: string): Promise<CoLoadingSettingRecord | null> {
    const [row] = await db.select().from(t).where(eq(t.companyId, companyId)).limit(1);
    return row ?? null;
  },

  /** Writes the company's planning share, whether or not it had one. `expected`: the share the dialog showed (writePart). */
  async savePlanningPct(companyId: string, planningVolumePct: number, userId: string, expected?: number): Promise<CoLoadingSettingRecord> {
    return writePart(companyId, userId, DEFAULT_PLANNING_VOLUME_PCT, { planningVolumePct }, (now) => expected !== undefined && now.planningVolumePct !== expected);
  },

  /**
   * Writes the company's checklist for import or for export sailings (Council Outlay 14, C5). A
   * company with no settings row yet gets one, with the planning share it was planning with.
   * `expected`: the steps the dialog showed (writePart).
   */
  async saveChecklist(companyId: string, direction: "import" | "export", steps: string[], userId: string, planningVolumePct: number, expected?: string[]): Promise<CoLoadingSettingRecord> {
    const set = direction === "export" ? { checklistExport: steps } : { checklistImport: steps };
    return writePart(companyId, userId, planningVolumePct, set, (now) => !!expected && stepsDiffer(checklistFor(now, direction), expected));
  },

  /**
   * Writes the day the company's waiting lists count from, or clears it (null) (Owl Council 2, L3).
   * A company with no settings row yet gets one, with the planning share it was planning with.
   * `expected`: the day the dialog showed, null for none (writePart).
   */
  async saveWaitingFrom(companyId: string, waitingFrom: string | null, userId: string, planningVolumePct: number, expected?: string | null): Promise<CoLoadingSettingRecord> {
    return writePart(companyId, userId, planningVolumePct, { waitingFrom }, (now) => expected !== undefined && now.waitingFrom !== expected);
  },
};
