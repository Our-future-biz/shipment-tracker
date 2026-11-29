import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { CustomsClearedBy } from "../interfaces/interfaces";
import { customsClearedBy } from "../services/customsClearedBy.service";

interface CustomsClearedByRequest {
  shipmentId: string;
}

// Internal only (Warehouse Concept's customs follow, Owl Council 2, C3): the name behind a
// shipment's "cleared" - the last change of its customs status in its history, when that change
// set it to cleared. Read-only; company from the caller's auth.
export const _internalCustomsClearedBy = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/customs-cleared-by" },
  async ({ shipmentId }: CustomsClearedByRequest): Promise<CustomsClearedBy> => {
    return customsClearedBy(getAuthData()!.companyID, shipmentId);
  },
);
