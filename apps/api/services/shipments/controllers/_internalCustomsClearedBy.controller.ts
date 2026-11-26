import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { userNames } from "../../../lib/userNames";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";

interface CustomsClearedByRequest {
  shipmentId: string;
}

interface CustomsClearedByResponse {
  /** Who set the shipment's customs status to Customs Cleared/Released; "" when its history does not say. */
  name: string;
  /** When, as an ISO time; null with no name. */
  at: string | null;
}

const CLEARED = "Customs Cleared/Released";

// Internal only (Warehouse Concept's customs follow, Owl Council 2, C3): the name behind a
// shipment's "cleared" - the last change of its customs status in its history, when that change
// set it to cleared. Read-only; company from the caller's auth.
export const _internalCustomsClearedBy = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/customs-cleared-by" },
  async ({ shipmentId }: CustomsClearedByRequest): Promise<CustomsClearedByResponse> => {
    const [last] = await shipmentAuditRepository.latestByShipmentIds(getAuthData()!.companyID, [{ fields: ["customsStatus"], shipmentIds: [shipmentId] }]);
    if (!last || last.newValue !== CLEARED) return { name: "", at: null };
    return { name: (await userNames()).get(last.userId) ?? "", at: last.changedAt.toISOString() };
  },
);
