import { api } from "encore.dev/api";
import type { WarehouseDueInShipment } from "../interfaces/interfaces";
import { warehouseDueIn } from "../services/warehouseDueIn.service";

interface WarehouseDueInRequest {
  companyId: string;
  /** Default and most 500. */
  limit?: number;
}

interface WarehouseDueInResponse {
  shipments: WarehouseDueInShipment[];
  /** More are due than `limit`: the later ones are left out. */
  truncated: boolean;
}

// Internal only (Warehouse's Due in list): the company's jobs not yet received or released whose ETA Warehouse is
// less than 7 days away or passed. The company comes from the calling service.
export const _internalWarehouseDueIn = api(
  { expose: false, auth: false, method: "POST", path: "/internal/shipments/warehouse-due-in" },
  async ({ companyId, limit }: WarehouseDueInRequest): Promise<WarehouseDueInResponse> => warehouseDueIn(companyId, limit),
);
