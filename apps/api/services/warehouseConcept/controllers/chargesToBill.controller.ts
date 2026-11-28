import { api, APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { chargesToBillService, type PositionCharges } from "../services/chargesToBill.service";
import type { JobSellingPick } from "../services/chargesToBill";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";

interface ChargesToBillResponse {
  positions: PositionCharges[];
  /** False when Invoicing could not be asked what is accepted already: nothing can be added then. */
  invoicingRead: boolean;
  /**
   * The company works in Warehouse Concept now. False (still on the live Warehouse, or before its
   * cut-over day): the list is read-only - nothing is added to a job's Selling from prototype or
   * carry-over records (Test Council S4-16).
   */
  switched: boolean;
  /** The job's selling lines, the warehouse's own first: what an "invoiced" tick of a release line may name (Test Council S4-Q2). */
  selling: JobSellingPick[];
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
  /**
   * Storage with days set aside before: true adds every chargeable day; left out, only the days since
   * the set-aside (review B-M3: one click must never bill the same days twice).
   */
  allDays?: boolean;
}

// Operations accept a proposed charge: it becomes a selling line of the job, ticked for the invoice.
export const warehouseChargeAccept = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/charges-to-bill/:shipmentId/accept" },
  async ({ shipmentId, movementId, key, unitPriceCzk, allDays }: ChargeAcceptRequest): Promise<ChargesToBillResponse & { created: boolean }> => {
    const { companyID, userID, role } = getAuthData()!;
    // The warehouse's own accounts (floor mode) propose by doing the work; the job's selling lines are Operations'.
    if (role === WAREHOUSE_ROLE) throw APIError.permissionDenied("Charges are added to a job's Selling by Operations, not by a warehouse account");
    return chargesToBillService.accept(companyID, userID, shipmentId, movementId, key, unitPriceCzk, { allDays });
  },
);

interface ChargeDismissRequest {
  shipmentId: string;
  /** The gate record the charge is of. */
  movementId: string;
  /** storage | stripping | stuffing | reweigh | labels | survey */
  key: string;
  /** billed (the job's Selling holds it another way) | not_chargeable */
  how?: string;
  /** Where it is billed, or why it is not charged. */
  reason?: string;
  /** True: take the setting-aside back, so the charge is proposed again. */
  again?: boolean;
}

// A proposed charge is set aside as billed already or not chargeable - who and why are logged on the
// gate record - or proposed again (Test Council S4-05: the card's only button was "Add to Selling").
export const warehouseChargeDismiss = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/charges-to-bill/:shipmentId/dismiss" },
  async ({ shipmentId, movementId, key, how, reason, again }: ChargeDismissRequest): Promise<ChargesToBillResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    // What a job bills is Operations' to decide, as adding the charge is.
    if (role === WAREHOUSE_ROLE) throw APIError.permissionDenied("What a job bills is decided by Operations, not by a warehouse account");
    return chargesToBillService.dismiss(companyID, userID, shipmentId, movementId, key, { how, reason, again }, role);
  },
);
