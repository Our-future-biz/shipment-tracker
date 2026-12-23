import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { PlannerSettings } from "../interfaces/interfaces";
import { plannerSettingsService } from "../services/plannerSettings.service";

// Loading Planner → Settings (Council Review 6, K4-K6): what every plan of the company is worked
// out with. Everybody reads them and managers and admins change them (plannerSettings.service).

interface PlannerSettingsResponse {
  settings: PlannerSettings;
  /** A manager changed the figures; false while the company plans with the starting ones. */
  changed: boolean;
  canEdit: boolean;
  /** When they were last changed: their version, sent back with the next save. Null while nobody has. */
  updatedAt: string | null;
}

export const plannerSettingsGet = api(
  { expose: true, auth: true, method: "GET", path: "/loading-planner/settings" },
  async (): Promise<PlannerSettingsResponse> => {
    const { companyID, role } = getAuthData()!;
    return plannerSettingsService.get(companyID, role);
  },
);

interface PlannerSettingsSetRequest {
  settings: PlannerSettings;
  /**
   * The settings' `updatedAt` as they were opened (null: nobody had changed them). When someone
   * else changed them since, the save is refused (aborted). Left out by an older screen: not checked.
   */
  updatedAt?: string | null;
}

export const plannerSettingsSet = api(
  { expose: true, auth: true, method: "PUT", path: "/loading-planner/settings" },
  async ({ settings, updatedAt }: PlannerSettingsSetRequest): Promise<PlannerSettingsResponse> => {
    return plannerSettingsService.set(getAuthData()!, settings, updatedAt);
  },
);
