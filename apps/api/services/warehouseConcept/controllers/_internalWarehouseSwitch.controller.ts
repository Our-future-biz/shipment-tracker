import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { businessDay } from "../../../lib/businessDate";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";

interface SwitchedJobsRequest {
  shipmentIds: string[];
}

// Internal only (Shipments and the live Warehouse, before a person's write of a job's warehouse
// dates or sections): which of these shipments are a live position here (the fence).
export const _internalSwitchedJobs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/switched-jobs" },
  async ({ shipmentIds }: SwitchedJobsRequest): Promise<{ shipmentIds: string[]; today: string }> => {
    const ids = shipmentIds ?? [];
    return { shipmentIds: ids.length ? await warehouseTaskRepository.liveShipmentIdsAmong(getAuthData()!.companyID, ids) : [], today: businessDay(new Date()) };
  },
);
