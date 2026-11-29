import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { alertService } from "../services/alert.service";
import type { RemeasureFigures, RemeasureSource } from "../interfaces/interfaces";

interface RemeasureToldLastRequest {
  shipmentId: string;
  /** Which warehouse informed: "warehouse" (Shipments → Warehouse) or "warehouseConcept". */
  source: RemeasureSource;
}

interface RemeasureToldLastResponse {
  /** The newest time that warehouse informed Operations of a remeasurement, with the shipment's figures then; null when it never did. */
  told: { informedAt: string; shipment: RemeasureFigures } | null;
}

/**
 * Internal API of the warehouse services: what the shipment declared when the warehouse last informed Operations of
 * a remeasurement - Warehouse Concept's proof sheet prints it as "Declared as told" (Test Council S4-09), read with
 * the position's section on the server rather than by the browser from the Alerts tab's list.
 */
export const _internalRemeasureToldLast = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/remeasure-told-last" },
  async ({ shipmentId, source }: RemeasureToldLastRequest): Promise<RemeasureToldLastResponse> => {
    return { told: await alertService.remeasureToldLast(shipmentId, getAuthData()!.companyID, source) };
  },
);
