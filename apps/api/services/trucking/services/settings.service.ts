import { APIError } from "encore.dev/api";
import { settingsRepository } from "../repositories/settings.repository";
import type { TruckingSettingsRecord } from "../schemas/truckingSettings.schema";
import type { RetentionRun, TruckingSettings, TruckingSettingsInput } from "../interfaces/interfaces";
import { cleanSettings, nextConditions, readSettings, settingsChanges } from "../lib/settingsRules";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { emailConfigured } from "../../../lib/email";
import { RETENTION_LINES, lastRetentionRun } from "../lib/retention";
import { retentionRepository } from "../repositories/retention.repository";

export const SETTINGS_CONFLICT = "Settings were changed by someone else. Reload and try again.";

// The retention job's last run is kept apart from the settings row (a run is not a settings save); runs recorded
// before that are still on the row.
const toSettings = (row: TruckingSettingsRecord | null, recordedRun: RetentionRun | null = null): TruckingSettings => ({
  ...readSettings(row),
  retention: { lines: [...RETENTION_LINES], lastRun: lastRetentionRun(recordedRun, row?.retentionRun) },
  version: row?.version ?? 0,
  updatedAt: row ? row.updatedAt.toISOString() : null,
  updatedBy: row ? row.updatedBy || null : null,
  // The same check that makes a transport order "recorded only": the send dialog says e-mail is off only when it is.
  emailConfigured: emailConfigured(),
});

class SettingsService {
  /**
   * The company's trucking settings, or the defaults (version 0) when none are saved yet. Read on every booking, trip
   * and price: the retention job's last run in its own table is left out (only the Settings card shows it, forScreen).
   */
  async get(companyId: string): Promise<TruckingSettings> {
    return toSettings(await settingsRepository.find(companyId));
  }

  /** The settings as the Settings screen shows them: with the retention job's last run ("Clear now"). */
  async forScreen(companyId: string): Promise<TruckingSettings> {
    const [row, run] = await Promise.all([settingsRepository.find(companyId), retentionRepository.lastRun(companyId)]);
    return toSettings(row, run);
  }

  /** Codes of the company's vehicle types (what a haulier profile may list). */
  async vehicleCodes(companyId: string): Promise<string[]> {
    return (await this.get(companyId)).vehicleTypes.map((v) => v.code);
  }

  // Manager only (the controller checks the role too). The whole settings are sent; refused when
  // someone saved since the client read them (`version`). A save without the hub or the free
  // waiting time keeps the saved one.
  async update(
    companyId: string,
    userId: string,
    role: string,
    input: Omit<TruckingSettingsInput, "hub" | "waitingFreeTime" | "adrSafetyAdviser" | "carrierConditions"> & {
      hub?: TruckingSettingsInput["hub"];
      waitingFreeTime?: TruckingSettingsInput["waitingFreeTime"];
      adrSafetyAdviser?: TruckingSettingsInput["adrSafetyAdviser"];
      /** The conditions' text; a changed one is the next version (D27); left out, they stay */
      carrierConditionsText?: string;
    },
    version: number,
  ): Promise<TruckingSettings> {
    requireManager(role, "change the trucking settings");
    if (!Number.isInteger(version) || version < 0) throw APIError.invalidArgument("version must be the version you read (0 when none is saved yet)");
    const row = await settingsRepository.find(companyId);
    const stored = readSettings(row);
    const { carrierConditionsText, ...rest } = input;
    const next = cleanSettings({
      ...rest,
      hub: input.hub ?? stored.hub,
      waitingFreeTime: input.waitingFreeTime ?? stored.waitingFreeTime,
      adrSafetyAdviser: input.adrSafetyAdviser ?? stored.adrSafetyAdviser,
      carrierConditions: nextConditions(stored.carrierConditions, carrierConditionsText, await userName(userId), new Date()),
    });
    const run = await retentionRepository.lastRun(companyId);
    const cur = toSettings(row, run);
    if (cur.version !== version) throw APIError.aborted(SETTINGS_CONFLICT);
    const changes = settingsChanges(readSettings(row), next);
    if (!Object.keys(changes).length) return cur;
    const by = await userName(userId);
    const saved = await settingsRepository.save(companyId, version, next, by, {
      kind: "settings_updated",
      customerId: null,
      byUserId: userId || null,
      byName: by,
      payload: { changes },
    });
    if (!saved) throw APIError.aborted(SETTINGS_CONFLICT);
    return toSettings(saved, run);
  }
}

export const settingsService = new SettingsService();
