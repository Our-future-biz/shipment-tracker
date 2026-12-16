import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { businessDay } from "../../../lib/businessDate";
import { warehouseService } from "../services/warehouse.service";

interface SwitchedJobsRequest {
  shipmentIds: string[];
}

// Internal only (Shipments and the live Warehouse, before a person's write of a job's warehouse
// dates or sections): which of these shipments are a live position here (the fence).
export const _internalSwitchedJobs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/switched-jobs" },
  async ({ shipmentIds }: SwitchedJobsRequest): Promise<{ shipmentIds: string[]; today: string }> => {
    return { shipmentIds: await warehouseService.liveJobsAmong(getAuthData()!.companyID, shipmentIds ?? []), today: businessDay(new Date()) };
  },
);
