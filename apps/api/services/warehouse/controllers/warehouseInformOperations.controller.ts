import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { sectionItem, warehouseService } from "../services/warehouse.service";
import type { WarehouseSectionItem } from "../interfaces/interfaces";

interface WarehouseInformOperationsRequest {
  shipmentId: string;
  /** Goes with the record and the chat message; optional. */
  note?: string;
  /** When the page says Operations were last informed ("" for never): refused (aborted) when they were informed since. */
  informedSeen?: string;
}

interface WarehouseInformOperationsResponse {
  section: WarehouseSectionItem;
  /** E-mails of the people tagged in the shipment's chat (Person in Charge, Holiday Cover); empty when nobody is set. */
  tagged: string[] | null;
}

// Inform Operations by shipment (a shipment's warehouse part): its live position's when it has
// one, else the shipment's own Shipment Details. Records when (with a history) and posts "Cargo has
// been remeasured by the warehouse" to the shipment's chat, tagging its Person in Charge and Holiday
// Cover - together, or neither.
export const warehouseInformOperations = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/inform-operations/:shipmentId" },
  async ({ shipmentId, note, informedSeen }: WarehouseInformOperationsRequest): Promise<WarehouseInformOperationsResponse> => {
    const { companyID, userID } = getAuthData()!;
    const { row, tagged } = await warehouseService.informOperationsByShipment(shipmentId, note ?? "", companyID, userID, informedSeen);
    return { section: sectionItem(row), tagged };
  },
);
