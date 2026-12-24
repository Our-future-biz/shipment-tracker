import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { warehouseChargesService, type JobSellingLine, type WarehouseChargeLine } from "../services/warehouseCharges.service";

/**
 * Internal API of Warehouse (Owl Council 2, F5): which warehouse charges a job's Selling
 * holds already, so its "charges to bill" list says what is still to accept.
 */
export const _internalWarehouseChargeList = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/warehouse-charges/:shipmentId" },
  // `others`: the job's selling lines no warehouse charge made (Test Council S4-05), so a proposal
  // of the same charge code is shown beside what the job bills already.
  async ({ shipmentId }: { shipmentId: string }): Promise<{ lines: WarehouseChargeLine[]; others: JobSellingLine[] }> => {
    return warehouseChargesService.jobLines(getAuthData()!.companyID, shipmentId);
  },
);

interface WarehouseChargeAcceptRequest {
  shipmentId: string;
  /** "warehouse:<gate record id>:<charge>" */
  ref: string;
  /** Charge code */
  category: string;
  description: string;
  qty: number;
  /** Per unit, in `currency` */
  unitPrice: number;
  currency: string;
  /** Storage that grew after it was invoiced: the quantity its invoiced lines bill. What came since is added beside them. */
  beyondQty?: number;
}

/**
 * Internal API of Warehouse: a proposed warehouse charge accepted by Operations becomes a
 * selling line of the job, as the user accepting. A charge already on the job adds nothing.
 */
export const _internalWarehouseChargeAccept = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/warehouse-charges/:shipmentId" },
  async ({ shipmentId, beyondQty, ...input }: WarehouseChargeAcceptRequest): Promise<{ line: WarehouseChargeLine; created: boolean }> => {
    return warehouseChargesService.accept(getAuthData()!.companyID, shipmentId, input, beyondQty);
  },
);
