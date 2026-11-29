import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { warehouseImportService } from "../services/warehouseImport.service";
import type { WarehouseConceptTaskItem } from "../interfaces/interfaces";

interface WarehouseConceptCreateRequest {
  shipmentId: string & MinLen<1> & MaxLen<36>;
}

interface WarehouseConceptCreateResponse {
  task: WarehouseConceptTaskItem;
  /** False when the shipment was already in the warehouse and its existing task is returned. */
  created: boolean;
}

// Adds one shipment to the warehouse; the server assigns its WCZ reference and makes its gate
// record in the same transaction. (Several at once: warehouseImport.)
export const warehouseCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept" },
  async (req: WarehouseConceptCreateRequest): Promise<WarehouseConceptCreateResponse> => {
    const { companyID, userID } = getAuthData()!;
    return warehouseImportService.createForShipment(companyID, userID, req.shipmentId);
  },
);
