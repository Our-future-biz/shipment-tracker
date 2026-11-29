import { api } from "encore.dev/api";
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
