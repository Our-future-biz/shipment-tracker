import { APIError } from "encore.dev/api";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentEventOutboxRepository } from "../repositories/shipmentEventOutbox.repository";
import { shipmentPushOutboxRepository } from "../repositories/shipmentPushOutbox.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { ShipmentUnsent } from "../interfaces/interfaces";
import { UNSENT_DELETE, unsentInWords } from "../lib/unsentPushes";
import { SENT_AGAIN_FIELD } from "../lib/shipmentHistory";
import { parseShipmentChanges } from "../../../lib/shipmentPush";
import { sendFailedAgain } from "../../../lib/outbox/sendAgain";
import { isUuid } from "../../../lib/uuid";
import { deliverShipmentEvents } from "./shipmentEvents.service";
import { deliverShipmentPushes } from "./shipmentPush.service";

// "Not sent - Send again" for shipments (managers; the controller checks the role), as Trucking and the
// warehouse gate have: the changes and the deletes the other modules missed for good. A change sent
// again carries the shipment's value of that moment (shipmentPush.service), never the old one.

/** The failed rows of the company, or of one shipment. A deleted shipment's changes are moot: only its delete counts. */
async function failedOf(companyId: string, shipmentId?: string) {
  const [pushes, deletes] = await Promise.all([shipmentPushOutboxRepository.failedOf(companyId, shipmentId), shipmentEventOutboxRepository.failedOf(companyId, shipmentId)]);
  return { pushes, deletes };
}

/** What the company's shipments (or one of them) could not pass on, a line for each shipment, the longest waiting first. */
export async function unsentShipments(companyId: string, shipmentId?: string): Promise<ShipmentUnsent[]> {
  if (shipmentId !== undefined && !isUuid(shipmentId)) throw APIError.notFound("Shipment not found");
  const { pushes, deletes } = await failedOf(companyId, shipmentId);
  const ids = [...new Set([...deletes, ...pushes].map((r) => r.shipmentId))];
  const numbers = new Map((await shipmentRepository.jobNumbersEvenDeleted(ids, companyId)).map((s) => [s.id, s.jobNumber]));
  const lines = ids.map((id): ShipmentUnsent => {
    const gone = deletes.filter((r) => r.shipmentId === id);
    const changed = pushes.filter((r) => r.shipmentId === id);
    const rows = [...gone, ...changed];
    return {
      shipmentId: id,
      jobNumber: numbers.get(id) ?? "",
      deleted: gone.length > 0,
      what: gone.length ? [UNSENT_DELETE] : unsentInWords(changed.map((r) => ({ target: r.target, changes: parseShipmentChanges(r.changes) }))),
      lastError: rows.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a)).lastError,
      since: rows.reduce((a, b) => (b.createdAt < a.createdAt ? b : a)).createdAt.toISOString(),
    };
  });
  return lines.sort((a, b) => a.since.localeCompare(b.since));
}

/** Sends what a shipment could not pass on again, logged in its history. Returns what is still failed; null when nothing. */
export async function sendShipmentAgain(companyId: string, userId: string, shipmentId: string): Promise<ShipmentUnsent | null> {
  const [before] = await unsentShipments(companyId, shipmentId);
  if (!before) throw APIError.failedPrecondition("Nothing failed to send again");
  const { pushes, deletes } = await failedOf(companyId, shipmentId);
  await sendFailedAgain(shipmentPushOutboxRepository, companyId, pushes);
  // An event is published, not sent as a user: nobody to replace.
  await shipmentEventOutboxRepository.requeueFailed(companyId, deletes.map((r) => r.id), null);
  await shipmentAuditRepository.create({ companyId, shipmentId, userId, field: SENT_AGAIN_FIELD, oldValue: null, newValue: before.what.join(", ") });
  if (pushes.length) await deliverShipmentPushes(shipmentId);
  if (deletes.length) await deliverShipmentEvents(shipmentId);
  return (await unsentShipments(companyId, shipmentId))[0] ?? null;
}
