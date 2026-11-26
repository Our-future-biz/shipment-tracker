import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { businessDay } from "../../../lib/businessDate";
import { warehouseSwitchService } from "../services/warehouseSwitch.service";

interface WarehouseSwitchStateResponse {
  /** live | concept */
  mode: string;
  /** YYYY-MM-DD; "" = from the day it was set. */
  cutoverDay: string;
  /** The caller's company works in Warehouse Concept today. */
  switched: boolean;
}

// Internal only (the live Warehouse service answers the web's question through it, for everybody -
// this module's own endpoints are closed to who it is not open to): the caller's company's switch.
export const _internalWarehouseSwitchState = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/switch-state" },
  async (): Promise<WarehouseSwitchStateResponse> => {
    const companyId = getAuthData()!.companyID;
    const s = await warehouseSwitchService.of(companyId);
    return { mode: s.mode, cutoverDay: s.cutoverDay, switched: await warehouseSwitchService.switched(companyId, new Date()) };
  },
);

interface SwitchedJobsRequest {
  shipmentIds: string[];
}

// Internal only (Shipments and the live Warehouse, before a person's write of a job's warehouse
// dates or sections): which of these shipments have their warehouse work in Warehouse Concept
// today - the company is switched and the shipment is a position here (the switch-over's fence).
export const _internalSwitchedJobs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/switched-jobs" },
  async ({ shipmentIds }: SwitchedJobsRequest): Promise<{ shipmentIds: string[]; today: string }> => {
    return { shipmentIds: await warehouseSwitchService.switchedJobs(getAuthData()!.companyID, shipmentIds ?? []), today: businessDay(new Date()) };
  },
);
