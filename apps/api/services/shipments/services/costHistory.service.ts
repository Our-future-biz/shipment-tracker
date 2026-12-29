import type { ShipmentCostsChangedEvent } from "../../invoicing/topics";
import { COST_HISTORY } from "../lib/costHistory";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";

// The cost changes Invoicing tells of, kept in the shipment's History (fault 25).
class CostHistoryService {
  /** A line per change, under the change's own id: the event delivered twice writes each once. A failure is thrown, so it comes again. */
  async costsChanged(event: ShipmentCostsChangedEvent): Promise<void> {
    const { companyId, shipmentId, userId } = event;
    const changedAt = new Date(event.changedAt);
    await shipmentAuditRepository.createWithIds(
      companyId,
      shipmentId,
      event.changes.map((c) => ({ id: c.id, userId, field: COST_HISTORY[c.what], oldValue: c.before || null, newValue: c.after || null, changedAt })),
    );
  }
}

export const costHistoryService = new CostHistoryService();
