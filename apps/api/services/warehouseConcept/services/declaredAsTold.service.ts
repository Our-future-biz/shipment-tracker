import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import type { DeclaredAsToldItem, WarehouseConceptSectionItem } from "../interfaces/interfaces";
import { sectionItem, warehouseService } from "./warehouse.service";

// The proof sheet's "Declared as told" (Test Council S4-09) was read by the browser from Shipments' Alerts list after
// the position's section, and a failed read printed the shipment's figures of today as the ones told (review of Test
// Council system-26). It now comes with the job section of the position, read on the server, and says when it could
// not be read.

/** What the shipment declared when Warehouse Concept last informed Operations of its remeasurement. */
export async function declaredAsTold(shipmentId: string): Promise<DeclaredAsToldItem> {
  try {
    const { told } = await shipments._internalRemeasureToldLast({ shipmentId, source: "warehouseConcept" });
    const figures = told ? { pieces: told.shipment.colli, kg: told.shipment.weightKg, cbm: told.shipment.volumeCbm, toldAt: told.informedAt } : null;
    // A shipment with no figures when it was told declared nothing to keep: today's figures are the declared ones.
    return figures && (figures.pieces > 0 || figures.kg > 0 || figures.cbm > 0) ? { state: "told", figures } : { state: "none", figures: null };
  } catch (err) {
    log.warn(err, "warehouse: what the shipment declared when Operations was informed could not be read", { shipmentId });
    return { state: "unread", figures: null };
  }
}

/**
 * A section of a position as its page reads it; the job section of a position of a shipment with what the shipment
 * declared when Operations was last informed (left out for any other section and for a stand-alone position).
 */
export async function positionSectionRead(taskId: string, section: string, companyId: string): Promise<{ section: WarehouseConceptSectionItem | null; declaredAsTold?: DeclaredAsToldItem }> {
  const row = await warehouseService.getSectionByTask(taskId, section, companyId);
  const read = { section: row ? sectionItem(row) : null };
  if (section !== "job") return read;
  const task = await gateMovementRepository.findTask(taskId, companyId);
  return task?.shipmentId ? { ...read, declaredAsTold: await declaredAsTold(task.shipmentId) } : read;
}
