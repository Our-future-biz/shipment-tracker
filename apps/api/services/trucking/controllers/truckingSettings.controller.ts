import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { settingsService } from "../services/settings.service";
import { clearNow } from "../services/retention.service";
import type {
  AdrSafetyAdviser,
  ChargeableFactors,
  HubAddress,
  MarginFloor,
  ServiceLevelSetting,
  TransportOrderTexts,
  TruckingSettings,
  VehicleTypeSetting,
  WaitingFreeTime,
} from "../interfaces/interfaces";

interface TruckingSettingsResponse {
  settings: TruckingSettings;
}

// Trucking settings: service levels, vehicle types, chargeable-weight factors, margin floor, the
// transport-order e-mail texts, our warehouse (the hub of LTL) and the free waiting time. Everyone signed in may read them (the defaults, version 0,
// until a manager saves); only a manager changes them.
export const truckingSettingsGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/settings" },
  async (): Promise<TruckingSettingsResponse> => {
    return { settings: await settingsService.forScreen(getAuthData()!.companyID) };
  },
);

interface TruckingSettingsUpdateRequest {
  /** All 8 service levels */
  serviceLevels: ServiceLevelSetting[];
  vehicleTypes: VehicleTypeSetting[];
  factors: ChargeableFactors;
  marginFloor: MarginFloor;
  transportOrder: TransportOrderTexts;
  /** Our warehouse (all empty = not set); left out = the saved one stays */
  hub?: HubAddress;
  /** Free waiting time (LTL / FTL minutes) before waiting is charged; left out = the saved one stays */
  waitingFreeTime?: WaitingFreeTime;
  /** The ADR safety adviser (name with a phone or an e-mail, or all empty); left out = the saved one stays */
  adrSafetyAdviser?: AdrSafetyAdviser;
  /** Our carrier conditions' text (the lawyer's, D27); a changed text is the next version; left out = the saved ones stay */
  carrierConditionsText?: string;
  /** The version read (0 when none is saved yet); a save on top of a newer one is refused with 409. */
  version: number;
}

export const truckingSettingsUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/settings" },
  async ({ version, ...input }: TruckingSettingsUpdateRequest): Promise<TruckingSettingsResponse> => {
    const { userID, companyID, role } = requireRole("superadmin", "admin", "manager");
    return { settings: await settingsService.update(companyID, userID, role, input, version) };
  },
);

// A manager's "Clear now" (Owl Council 3, D29): removes the company's personal data past its period at
// once - the daily job does the same for every company - and returns the settings with the run.
export const truckingRetentionRun = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/settings/retention-run" },
  async (): Promise<TruckingSettingsResponse> => {
    const { userID, companyID, role } = requireRole("superadmin", "admin", "manager");
    await clearNow(companyID, userID, role);
    return { settings: await settingsService.forScreen(companyID) };
  },
);
