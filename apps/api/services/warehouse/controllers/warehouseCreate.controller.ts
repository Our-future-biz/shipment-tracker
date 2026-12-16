import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { warehouseImportService } from "../services/warehouseImport.service";
import type { WarehouseTaskItem } from "../interfaces/interfaces";

interface WarehouseCreateRequest {
  shipmentId: string & MinLen<1> & MaxLen<36>;
}

interface WarehouseCreateResponse {
  task: WarehouseTaskItem;
  /** False when the shipment was already in the warehouse and its existing task is returned. */
  created: boolean;
}

// Adds one shipment to the warehouse; the server assigns its WCZ reference and makes its gate
// record in the same transaction. (Several at once: warehouseImport.)
export const warehouseCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse" },
  async (req: WarehouseCreateRequest): Promise<WarehouseCreateResponse> => {
    const { companyID, userID } = getAuthData()!;
    return warehouseImportService.createForShipment(companyID, userID, req.shipmentId);
  },
);
