import { APIError } from "encore.dev/api";
import type { Tx } from "../db/db";
import { CUSTOMS_STATUS_BY_DOCUMENTS_FIELD } from "../lib/documentHistory";
import { shownCustomsStatus } from "../lib/managersCockpitExtra";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";

/** Writes a line of the shipment's History, with the change it is about. */
export type NoteHistory = (field: string, oldValue: string | null, newValue: string | null) => Promise<void>;

/**
 * A change of a shipment's documents in the shipment's write turn, so two people judging one document take turns and
 * its History lines land with it or not at all. When the change moves the customs status the shipment shows (it
 * follows the invoice and the packing list), the History says that too. Never call it inside another write turn of
 * the shipment: it would wait for itself.
 */
export async function documentTurn<T>(shipmentId: string, companyId: string, userId: string, work: (tx: Tx, note: NoteHistory) => Promise<T>): Promise<T> {
  return shipmentRepository.writeTurn(shipmentId, companyId, async (tx) => {
    const shipment = await shipmentRepository.getInTurn(tx, shipmentId, companyId);
    if (!shipment) throw APIError.notFound("Shipment not found");
    const shown = async () => shownCustomsStatus(shipment.customsStatus, await shipmentAttachmentRepository.documentTypesByShipmentIds([shipmentId], companyId, tx));
    const note: NoteHistory = (field, oldValue, newValue) => shipmentAuditRepository.create({ companyId, shipmentId, userId, field, oldValue, newValue }, tx);
    const before = await shown();
    const result = await work(tx, note);
    const after = await shown();
    if (after !== before) await note(CUSTOMS_STATUS_BY_DOCUMENTS_FIELD, before, after);
    return result;
  });
}
