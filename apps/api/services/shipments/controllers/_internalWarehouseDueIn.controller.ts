import { api } from "encore.dev/api";
import type { WarehouseDueInShipment } from "../interfaces/interfaces";
import { warehouseDueIn } from "../services/warehouseDueIn.service";

interface WarehouseDueInRequest {
  companyId: string;
  /** Default and most 500. */
  limit?: number;
  /** Jobs to skip, for the next page. */
  offset?: number;
}

interface WarehouseDueInResponse {
  shipments: WarehouseDueInShipment[];
  /** More follow this page. */
  truncated: boolean;
}

// Internal only (Warehouse's Due in list): the company's jobs not yet received or released whose ETA Warehouse is
// less than 7 days away or passed, or that are booked on an export sailing still to leave with its cut-off within 7 days or passed. The company comes from the calling service.
export const _internalWarehouseDueIn = api(
  { expose: false, auth: false, method: "POST", path: "/internal/shipments/warehouse-due-in" },
  async ({ companyId, limit, offset }: WarehouseDueInRequest): Promise<WarehouseDueInResponse> => warehouseDueIn(companyId, limit, offset),
);
