import { api, APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { sectionItem, toSection, warehouseService } from "../services/warehouse.service";
import type { WarehouseSectionItem } from "../interfaces/interfaces";

interface WarehouseSectionUpsertRequest {
  shipmentId: string;
  /** "job" | "customs" | "pickup" | "invoicing" */
  section: string;
  /** The pick-up's rows (JSON), who collects, or both; what is left out stays as stored. */
  data: unknown;
  /** The rows people typed as the page last read them (JSON, as in `data`): refused (aborted) when a colleague saved others since. */
  expected?: string;
}

interface WarehouseSectionUpsertResponse {
  section: WarehouseSectionItem;
}

// Whole-section save — Pick-up only, and only its rows (the PIN is the server's). Shipment
// Details ("job"), customs and invoicing are saved field by field (warehouseSectionPatch) so
// several people and screens never overwrite each other; a whole-section save of them would
// replace what others saved meanwhile and is refused.
export const warehouseSectionUpsert = api(
  { expose: true, auth: true, method: "PUT", path: "/warehouse/sections/:shipmentId/:section" },
  async (req: WarehouseSectionUpsertRequest): Promise<WarehouseSectionUpsertResponse> => {
    // A path parameter can't be typed as a union in Encore: checked here, without echoing it.
    const section = toSection(req.section);
    if (section === "job") {
      throw APIError.failedPrecondition("Reload the page — Shipment Details now save field by field");
    }
    if (section !== "pickup") {
      // This service's own PATCH (warehouseSectionPatch); /warehouse/sections/… is the normal
      // Warehouse service, another database.
      throw APIError.failedPrecondition(`The ${section} section is saved field by field (PATCH /warehouse/sections/:shipmentId/${section})`);
    }
    // Pick-up: only the rows are saved; the PIN is made by the server (pickupPinGenerate).
    const row = await warehouseService.upsertPickupRows(req.shipmentId, getAuthData()!.companyID, req.data, req.expected);
    return { section: sectionItem(row) };
  },
);
