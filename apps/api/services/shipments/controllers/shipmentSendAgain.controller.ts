import { api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { ShipmentUnsent } from "../interfaces/interfaces";
import { sendShipmentAgain, unsentShipments } from "../services/shipmentSendAgain.service";

interface ShipmentsUnsentRequest {
  /** Only this shipment; without it, the whole company. */
  shipmentId?: Query<string>;
}

interface ShipmentsUnsentResponse {
  unsent: ShipmentUnsent[];
}

// Managers: what shipments could not pass on to Trucking, the warehouse and Invoicing for good ("Not sent").
export const shipmentsUnsent = api(
  { expose: true, auth: true, method: "GET", path: "/shipments/unsent" },
  async ({ shipmentId }: ShipmentsUnsentRequest): Promise<ShipmentsUnsentResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return { unsent: await unsentShipments(companyID, shipmentId) };
  },
);

interface ShipmentSendAgainResponse {
  /** What is still failed afterwards; null when nothing. */
  unsent: ShipmentUnsent | null;
}

// Managers: "Send again" for what one shipment, a deleted one too, could not pass on (logged in its history).
export const shipmentSendAgain = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/send-again" },
  async ({ shipmentId }: { shipmentId: string }): Promise<ShipmentSendAgainResponse> => {
    const { companyID, userID } = requireRole("superadmin", "admin", "manager");
    return { unsent: await sendShipmentAgain(companyID, userID, shipmentId) };
  },
);
