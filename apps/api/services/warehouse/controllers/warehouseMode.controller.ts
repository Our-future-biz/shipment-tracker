import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { warehouseService } from "../services/warehouse.service";

interface WarehouseModeResponse {
  /** live | concept */
  mode: string;
  /** YYYY-MM-DD from which the company works in Warehouse Concept; "" = from the day it was set. */
  cutoverDay: string;
  /** The company works in Warehouse Concept today. */
  switched: boolean;
}

// Which warehouse the caller's company works in (the switch-over, Owl Council 2, M6): the menu and
// the Shipments' Warehouse tab ask it. Answered here, for everybody signed in - Warehouse Concept's
// own endpoints are closed to who the module is not open to.
export const warehouseMode = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-mode" },
  async (): Promise<WarehouseModeResponse> => warehouseService.modeForScreens(),
);

interface WarehouseSwitchedJobsRequest {
  /** The jobs a Warehouse page lists. */
  shipmentIds: string[] & MaxLen<1000>;
}

// Which of the jobs a Warehouse page lists are positions in Warehouse Concept (Test Council S4-Q3,
// answer c): once the company is switched, the page says which jobs are still worked here because
// nobody brought them in. Empty for a company that is not switched.
export const warehouseSwitchedJobs = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/switched-jobs" },
  async ({ shipmentIds }: WarehouseSwitchedJobsRequest): Promise<{ shipmentIds: string[] }> => {
    return { shipmentIds: await warehouseService.switchedJobs(shipmentIds ?? []) };
  },
);
