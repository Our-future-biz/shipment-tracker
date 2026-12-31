import { APIError } from "encore.dev/api";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { isUuid } from "../../../lib/uuid";
import { agentChangeRef, agentChargeLines, agentRef, type AgentChargeInput, type AgentLinesOutcome } from "../lib/agentCharges";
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

  /** Changes the lines of an accepted booking to what is agreed now, once for each change; with `check`, only says whether it can. */
  async change(companyId: string, shipmentId: string, of: { bookingId: string; changeId: string }, was: readonly AgentChargeInput[], charges: readonly AgentChargeInput[], check: boolean): Promise<{ outcome: AgentLinesOutcome }> {
    if (![shipmentId, of.bookingId, of.changeId].every(isUuid)) throw APIError.invalidArgument("Not a shipment, its booking and the change");
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const { outcome, written } = await sellingCostRepository.changeAgentLines(companyId, shipmentId, { booking: agentRef(of.bookingId), change: agentChangeRef(of.bookingId, of.changeId) }, was, charges, { check, after: follow.after });
    if (written > 0) await follow.deliver();
    return { outcome };
  }
}

export const agentChargesService = new AgentChargesService();
