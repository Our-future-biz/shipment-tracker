import { APIError } from "encore.dev/api";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { isUuid } from "../../../lib/uuid";
import { agentChargeLines, agentRef, type AgentChargeInput } from "../lib/agentCharges";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { statusesFollow } from "./sellingStatusFollow";

class AgentChargesService {
  /** Puts an accepted agent booking's charges on the job's Selling, once: called again (Shipments' outbox), nothing is added. */
  async add(companyId: string, shipmentId: string, bookingId: string, charges: readonly AgentChargeInput[]): Promise<{ added: number }> {
    if (!isUuid(shipmentId) || !isUuid(bookingId)) throw APIError.invalidArgument("Not a shipment and its booking");
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const added = await sellingCostRepository.createAgentLines(companyId, shipmentId, agentRef(bookingId), agentChargeLines(charges), follow.after);
    if (added > 0) await follow.deliver();
    return { added };
  }
}

export const agentChargesService = new AgentChargesService();
