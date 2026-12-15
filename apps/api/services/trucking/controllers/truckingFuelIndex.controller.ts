import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { fuelIndexService } from "../services/fuelIndex.service";
import type { FuelIndexMonth } from "../interfaces/interfaces";

interface TruckingFuelIndexResponse {
  /** Newest first */
  months: FuelIndexMonth[];
}

// The fuel surcharge % per month, read by tariff surcharges with the calc FUEL_INDEX.
export const truckingFuelIndexList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/fuel-index" },
  async (): Promise<TruckingFuelIndexResponse> => {
    return { months: await fuelIndexService.list(getAuthData()!.companyID) };
  },
);

interface TruckingFuelIndexSetRequest {
  /** "YYYY-MM" */
  month: string;
  /** 0..100 */
  percent: number;
}

// Sets one month's % (manager); a month already set is overwritten. The service refuses anyone else with
// its own sentence ("Only a manager can set the fuel index").
export const truckingFuelIndexSet = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/fuel-index" },
  async ({ month, percent }: TruckingFuelIndexSetRequest): Promise<TruckingFuelIndexResponse> => {
    const { userID, companyID, role } = requireRole();
    return { months: await fuelIndexService.set(companyID, userID, role, month, percent) };
  },
);
