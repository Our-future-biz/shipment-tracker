import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { warehouseSwitchService, type WarehouseSwitchItem } from "../services/warehouseSwitch.service";

// The switch-over (Owl Council 2, M6 / T2 / T5): which warehouse the company works in, with its
// cut-over day and the history of its changes. Read by everyone who reaches the module; set by a
// superadmin only (for the company they work as).
export const warehouseSwitchGet = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/switch" },
  async (): Promise<{ switch: WarehouseSwitchItem }> => {
    return { switch: await warehouseSwitchService.get(getAuthData()!.companyID) };
  },
);

interface WarehouseSwitchSetRequest {
  /** live | concept */
  mode: string;
  /** YYYY-MM-DD (Prague day) from which the company works in Warehouse Concept; empty = from now. */
  cutoverDay?: string;
  /** Why, kept with the change. */
  note?: string & MaxLen<500>;
}

export const warehouseSwitchSet = api(
  { expose: true, auth: true, method: "PUT", path: "/warehouse-concept/switch" },
  async (req: WarehouseSwitchSetRequest): Promise<{ switch: WarehouseSwitchItem }> => {
    const { companyID, userID, role } = getAuthData()!;
    return { switch: await warehouseSwitchService.set(companyID, userID, role, req) };
  },
);
