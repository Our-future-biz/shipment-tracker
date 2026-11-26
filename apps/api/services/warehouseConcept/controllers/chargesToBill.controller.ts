import { api, APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { chargesToBillService, type PositionCharges } from "../services/chargesToBill.service";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";

interface ChargesToBillResponse {
  positions: PositionCharges[];
  /** False when Invoicing could not be asked what is accepted already: nothing can be added then. */
  invoicingRead: boolean;
}

// "Charges to bill" of a job (Owl Council 2, F5): what the warehouse did that may be charged, as
// proposed selling lines - storage priced by the storage clock, the other work for the one
// accepting to price.
export const warehouseChargesToBill = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/charges-to-bill/:shipmentId" },
  async ({ shipmentId }: { shipmentId: string }): Promise<ChargesToBillResponse> => {
    return chargesToBillService.forShipment(getAuthData()!.companyID, shipmentId);
  },
);

interface ChargeAcceptRequest {
  shipmentId: string;
  /** The gate record the charge is of. */
  movementId: string;
  /** storage | stripping | stuffing | reweigh | labels | survey */
  key: string;
  /** Per unit, in CZK: needed for a charge the app has no tariff for; left out, the tariff. */
  unitPriceCzk?: number;
}

// Operations accept a proposed charge: it becomes a selling line of the job, ticked for the invoice.
export const warehouseChargeAccept = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/charges-to-bill/:shipmentId/accept" },
  async ({ shipmentId, movementId, key, unitPriceCzk }: ChargeAcceptRequest): Promise<ChargesToBillResponse & { created: boolean }> => {
    const { companyID, userID, role } = getAuthData()!;
    // The warehouse's own accounts (floor mode) propose by doing the work; the job's selling lines are Operations'.
    if (role === WAREHOUSE_ROLE) throw APIError.permissionDenied("Charges are added to a job's Selling by Operations, not by a warehouse account");
    return chargesToBillService.accept(companyID, userID, shipmentId, movementId, key, unitPriceCzk);
  },
);
