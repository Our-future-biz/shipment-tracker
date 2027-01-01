import { eq, sql } from "drizzle-orm";
import { SCREENING_VALID_DAYS } from "../../../lib/screening";
import { db } from "../db/db";
import { changesBetween, type ChangedBy, type KeptChange } from "../lib/coLoadingChange";
import type { ChecklistDue } from "../interfaces/interfaces";
import { dueAsText, dueFor } from "../lib/coLoadingChecklistDue";
import { checklistFor } from "../lib/coLoadingLog";
import { ChangedMeanwhile, stepsDiffer } from "../lib/coLoadingMeanwhile";
import { DEFAULT_PLANNING_VOLUME_PCT } from "../lib/coLoadingSettings";
import { coLoadingChangeRepository } from "./coLoadingChange.repository";
import { coLoadingSettingTable as t, type CoLoadingSettingRecord } from "../schemas/coLoadingSetting.schema";

/**
 * Writes one part of the company's settings. A company with no row yet gets one first, with the planning
 * share it was planning with, so there is a row to lock: when `differs` says the part is no longer what the
 * dialog showed, ChangedMeanwhile is thrown and nothing is written - no row either. Only that part is judged.
 * What changed (`changed`) is kept with it, by whom.
 */
const writePart = (companyId: string, by: ChangedBy, planningVolumePct: number, set: Partial<CoLoadingSettingRecord> | ((now: CoLoadingSettingRecord) => Partial<CoLoadingSettingRecord>), differs: (now: CoLoadingSettingRecord) => boolean, changed: (now: CoLoadingSettingRecord) => KeptChange[]): Promise<CoLoadingSettingRecord> =>
  db.transaction(async (tx) => {
    await tx.insert(t).values({ companyId, planningVolumePct, updatedById: by.id }).onConflictDoNothing();
    const [now] = await tx.select().from(t).where(eq(t.companyId, companyId)).for("update");
    if (differs(now!)) throw new ChangedMeanwhile();
    await coLoadingChangeRepository.record(tx, companyId, null, changed(now!), by);
    const [row] = await tx
      .update(t)
      .set({ ...(typeof set === "function" ? set(now!) : set), updatedById: by.id, updatedAt: sql`now()` })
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
  async savePlanningPct(companyId: string, planningVolumePct: number, by: ChangedBy, expected?: number): Promise<CoLoadingSettingRecord> {
    return writePart(companyId, by, DEFAULT_PLANNING_VOLUME_PCT, { planningVolumePct }, (now) => expected !== undefined && now.planningVolumePct !== expected, (now) => changesBetween(now, { planningVolumePct }, { planningVolumePct: "planning_pct" }));
  },

  /**
   * Writes the company's checklist for import or for export sailings (Council Outlay 14, C5). A
   * company with no settings row yet gets one, with the planning share it was planning with.
   * `expected`: the steps the dialog showed (writePart); `due`: when they are due (Council Outlay 19, K13), and as it showed them.
   */
  async saveChecklist(companyId: string, direction: "import" | "export", steps: string[], by: ChangedBy, planningVolumePct: number, expected?: string[], due?: { set: ChecklistDue[]; expected?: ChecklistDue[] }): Promise<CoLoadingSettingRecord> {
    // Against the steps in use: a company without its own list had the starting one.
    const dueNow = (now: CoLoadingSettingRecord) => dueFor(now, direction, checklistFor(now, direction));
    // Days not given (a page opened before they were there) stay as they are, without those of a step taken off.
    const dueThen = (now: CoLoadingSettingRecord) => due?.set ?? dueFor(now, direction, steps);
    const kind = `checklist_${direction}`;
    const changed = (now: CoLoadingSettingRecord) => changesBetween({ steps: checklistFor(now, direction), due: dueAsText(dueNow(now)) }, { steps, due: dueAsText(dueThen(now)) }, { steps: kind, due: `${kind}_due` });
    const differs = (now: CoLoadingSettingRecord) => (!!expected && stepsDiffer(checklistFor(now, direction), expected)) || (!!due?.expected && dueAsText(dueNow(now)) !== dueAsText(due.expected));
    return writePart(companyId, by, planningVolumePct, (now) => (direction === "export" ? { checklistExport: steps, checklistExportDue: dueThen(now) } : { checklistImport: steps, checklistImportDue: dueThen(now) }), differs, changed);
  },

  /**
   * Writes the day the company's waiting lists count from, or clears it (null) (Owl Council 2, L3).
   * A company with no settings row yet gets one, with the planning share it was planning with.
   * `expected`: the day the dialog showed, null for none (writePart).
   */
  async saveWaitingFrom(companyId: string, waitingFrom: string | null, by: ChangedBy, planningVolumePct: number, expected?: string | null): Promise<CoLoadingSettingRecord> {
    return writePart(companyId, by, planningVolumePct, { waitingFrom }, (now) => expected !== undefined && now.waitingFrom !== expected, (now) => changesBetween(now, { waitingFrom }, { waitingFrom: "waiting_from" }));
  },

  /** Writes how many days a clear sanctions screening counts for (Council Outlay 19, C8). `expected`: the days the dialog showed (writePart). */
  async saveScreeningDays(companyId: string, screeningValidDays: number, by: ChangedBy, planningVolumePct: number, expected?: number): Promise<CoLoadingSettingRecord> {
    const inUse = (now: CoLoadingSettingRecord) => now.screeningValidDays ?? SCREENING_VALID_DAYS;
    return writePart(companyId, by, planningVolumePct, { screeningValidDays }, (now) => expected !== undefined && inUse(now) !== expected, (now) => changesBetween({ days: inUse(now) }, { days: screeningValidDays }, { days: "screening_days" }));
  },
};
