import { api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { gateMovementService } from "../services/gateMovement.service";
import type { WarehouseSectionItem } from "../interfaces/interfaces";
import { sectionItem } from "../services/warehouse.service";

interface PickupPinGenerateRequest {
  shipmentId: string;
  /**
   * When the PIN the page shows was made (`pinCreatedAt`), "none" while it shows none: refused (aborted) when
   * another was made since. In the query, as a page still open from before this was asked sends no body.
   */
  pinSeen?: Query<string>;
}

interface PickupPinGenerateResponse {
  /** The pick-up section, without the PIN. */
  section: WarehouseSectionItem;
  /** The new PIN — shown only in this answer; only its hash is stored. */
  pin: string;
}

// Managers and users make the pick-up PIN (his word 9 Dec 2026: a User may too; the warehouse account may not) of a shipment (Shipments → Warehouse → Pick-up): six digits
// made on the server, shown once in this answer. A new one at any time (Owl Council 2, S8): the
// old one stops working at once; logged with who made it.
export const pickupPinGenerate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/pickup-pin/:shipmentId" },
  async ({ shipmentId, pinSeen }: PickupPinGenerateRequest): Promise<PickupPinGenerateResponse> => {
    const { companyID, userID } = requireRole("superadmin", "admin", "manager", "user");
    const { row, pin } = await gateMovementService.generatePickupPin(shipmentId, companyID, userID, pinSeen === "none" ? "" : pinSeen);
    return { section: sectionItem(row), pin };
  },
);
