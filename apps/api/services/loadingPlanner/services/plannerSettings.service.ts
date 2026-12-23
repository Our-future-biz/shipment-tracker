import { APIError } from "encore.dev/api";
import { BUSINESS_TZ } from "../../../lib/businessDate";
import { iso } from "../../../lib/db/serialize";
import type { Actor } from "../../../lib/rbac";
import type { PlannerSettings } from "../interfaces/interfaces";
import { canEditPlannerSettings, DEFAULT_SETTINGS, settingsProblem } from "../lib/clearance";
import { plannerSettingRepository } from "../repositories/plannerSetting.repository";
import type { PlannerSettingRecord } from "../schemas/plannerSetting.schema";

// Loading Planner → Settings (Council Review 6, K4-K6): what every plan of the company is worked
// out with - the clearance left in a standard container, the limits out-of-gauge cargo is warned
// about above, and the weights of a heavy single piece. Everybody reads them; managers and admins
// change them, and the server holds them to that whatever the screen shows.

/** The settings a stored row holds. */
export const settingsOfRow = (row: PlannerSettingRecord): PlannerSettings => ({
  clearance: { doorWidthMm: row.doorWidthMm, doorHeightMm: row.doorHeightMm, lengthMm: row.lengthMm },
  oogWarning: { widthMm: row.oogWidthMm, overEndMm: row.oogOverEndMm, heightMm: row.oogHeightMm },
  heavyPiece: { warnKg: row.heavyWarnKg, moveKg: row.heavyMoveKg },
  roadWeight: { gross20Kg: row.roadGross20Kg, gross40Kg: row.roadGross40Kg },
});

/** The settings as the screen is given them. */
export interface PlannerSettingsView {
  settings: PlannerSettings;
  /** A manager changed the figures; false while the company plans with the starting ones. */
  changed: boolean;
  /** The user may change them (a manager or an admin). */
  canEdit: boolean;
  /** When they were last changed: their version, which the next save is based on. Null while nobody has. */
  updatedAt: string | null;
}

const changedAt = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TZ, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** What a manager is told whose save would put back what somebody else changed meanwhile (Prague time). */
export const settingsChangedMessage = (now: PlannerSettingRecord | null): string =>
  `The settings were changed by someone else${now ? ` on ${changedAt.format(now.updatedAt)}` : ""} since you opened them. Close Settings, open it again and make your change there.`;

class PlannerSettingsService {
  /** The company's settings, or the starting figures while nobody has set any. */
  async get(companyId: string, role: string): Promise<PlannerSettingsView> {
    const row = await plannerSettingRepository.get(companyId);
    return { settings: row ? settingsOfRow(row) : DEFAULT_SETTINGS, changed: row !== null, canEdit: canEditPlannerSettings(role), updatedAt: row ? iso(row.updatedAt) : null };
  }

  /**
   * Saves the company's settings, whole. Refused for a plain user, and for a figure out of its range.
   * `basedOn` is the `updatedAt` they were opened with (null: nobody had changed them): when someone
   * else changed them since, this save is refused, not laid over theirs. Undefined: an older screen,
   * which does not say, is not checked.
   */
  async set(actor: Actor, settings: PlannerSettings, basedOn?: string | null): Promise<PlannerSettingsView> {
    if (!canEditPlannerSettings(actor.role)) throw APIError.permissionDenied("Only managers and admins change the Loading Planner's settings");
    const problem = settingsProblem(settings);
    if (problem) throw APIError.invalidArgument(problem);
    const base = typeof basedOn === "string" ? new Date(basedOn) : basedOn;
    if (base instanceof Date && Number.isNaN(base.getTime())) throw APIError.invalidArgument("The settings' version is missing. Open Settings again and save.");
    const row = await plannerSettingRepository.save(actor.companyID, settings, actor.userID, base);
    if (!row) throw APIError.aborted(settingsChangedMessage(await plannerSettingRepository.get(actor.companyID)));
    // The answer is what was stored, not what was sent.
    return { settings: settingsOfRow(row), changed: true, canEdit: true, updatedAt: iso(row.updatedAt) };
  }
}

export const plannerSettingsService = new PlannerSettingsService();
