import { APIError } from "encore.dev/api";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { dayOf, gateWroteDay, holdsVoidedDay, TAKE_BACK_FIELD, type WarehouseDayKind } from "../lib/warehouseFence";
import { shipmentService } from "./shipment.service";

// The gate takes back a day a voided stamp wrote (Test Council S3-04). A void at the gate used to leave the
// day on the shipment and say "correct it in Shipments" - which no person may do (the warehouse dates are the
// warehouse's alone, lib/shipmentEditRule). So the gate asks here, as the manager who voided: the day is emptied only while the
// shipment still holds exactly the voided stamp's day, checked again in the shipment's own write turn - a day
// another stamp or a person set meanwhile stays. The app's own write: not held to that, and it owes the
// gate nothing back. The change is a line in the shipment's history like any other.

class DayChangedMeanwhile extends Error {
  constructor(readonly holds: string) {
    super("the shipment holds another day");
  }
}

export interface WarehouseDayTakeBack {
  /** The day was emptied. */
  takenBack: boolean;
  /** The day the shipment holds now (YYYY-MM-DD; "" when empty). */
  holds: string;
  /** Not emptied because the day it holds was not written by the gate's own delivery (a person typed it). */
  typed?: boolean;
}

/**
 * `since`: when the voided stamp's update was queued at the gate. With it, the day is emptied only when the
 * shipment's history shows the gate's delivery wrote it (lib/warehouseFence gateWroteDay) - never a day a
 * person typed, though it be the same day.
 */
export async function takeBackWarehouseDay(companyId: string, shipmentId: string, userId: string, which: WarehouseDayKind, voidedDay: string, since?: Date): Promise<WarehouseDayTakeBack> {
  const field = TAKE_BACK_FIELD[which];
  const existing = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
  if (!existing) throw APIError.notFound("Shipment not found");
  if (!holdsVoidedDay(existing[field], voidedDay)) return { takenBack: false, holds: dayOf(existing[field]) };
  if (since) {
    const [last] = await shipmentAuditRepository.latestByShipmentIds(companyId, [{ fields: [field], shipmentIds: [shipmentId] }]);
    if (!gateWroteDay(last, voidedDay, since)) return { takenBack: false, holds: dayOf(existing[field]), typed: true };
  }
  try {
    await shipmentService.update(shipmentId, companyId, { [field]: "" }, userId, undefined, undefined, (current) => {
      if (!holdsVoidedDay(current[field], voidedDay)) throw new DayChangedMeanwhile(dayOf(current[field]));
    });
  } catch (err) {
    if (err instanceof DayChangedMeanwhile) return { takenBack: false, holds: err.holds };
    throw err;
  }
  return { takenBack: true, holds: "" };
}
