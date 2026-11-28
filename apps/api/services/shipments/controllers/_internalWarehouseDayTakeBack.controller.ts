import { api, APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { isWarehouseDayKind } from "../lib/warehouseFence";
import { takeBackWarehouseDay } from "../services/warehouseDayTakeBack.service";

interface WarehouseDayTakeBackRequest {
  shipmentId: string;
  /** Which day: "received" (Warehouse Received) or "released" (Warehouse Released). */
  which: string;
  /** The day the voided gate stamp wrote (YYYY-MM-DD): emptied only while the shipment still holds it. */
  day: string;
  /**
   * When the voided stamp's update was queued at the gate (ISO time): the day is emptied only when the shipment's
   * history shows it was written since then - the gate's own delivery, never a day a person typed.
   */
  since?: string;
}

interface WarehouseDayTakeBackResponse {
  /** The day was emptied. */
  takenBack: boolean;
  /** The day the shipment holds now (YYYY-MM-DD; "" when empty). */
  holds: string;
  /** Not emptied because the day it holds was not written by the gate's own delivery (a person typed it). */
  typed?: boolean;
}

// Internal only (Warehouse Concept's shipment outbox, Test Council S3-04): a stamp voided at the gate takes
// back the day it wrote to the shipment - only that day, only while the shipment still holds it. Company and
// user (the manager who voided) from the caller's auth.
export const _internalWarehouseDayTakeBack = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/warehouse-day-take-back" },
  async ({ shipmentId, which, day, since }: WarehouseDayTakeBackRequest): Promise<WarehouseDayTakeBackResponse> => {
    if (!isWarehouseDayKind(which)) throw APIError.invalidArgument("which must be received or released");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw APIError.invalidArgument("day must be a date (YYYY-MM-DD)");
    const from = since ? new Date(since) : undefined;
    if (from && Number.isNaN(from.getTime())) throw APIError.invalidArgument("since must be a time (ISO 8601)");
    const auth = getAuthData()!;
    return takeBackWarehouseDay(auth.companyID, shipmentId, auth.userID, which, day, from);
  },
);
