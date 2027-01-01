import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { isChargeCode } from "../../../lib/chargeCodes";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { isUuid } from "../../../lib/uuid";
import type { AgentLineChange } from "../interfaces/interfaces";
import { agentChangeRef, agentChargeLines, agentCostRef, agentLineChange, agentRef, type AgentChargeInput, type AgentLinesOutcome } from "../lib/agentCharges";
import { agentLineRepository } from "../repositories/agentLine.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { tellCostHistory } from "./costHistory.service";
import { statusesFollow } from "./sellingStatusFollow";

/** The agent as the vendor of a cost; "" when it could not be read: the line links the company all the same. */
async function nameOf(agentId: string): Promise<string> {
  try {
    return (await customers._internalCustomerRefs({ customerIds: [agentId] })).customers[0]?.companyName ?? "";
  } catch (err) {
    log.warn(err, "the name of a handling agent could not be read for a cost line", { agentId });
    return "";
  }
}

class AgentChargesService {
  /** Puts an accepted agent booking's charges on the job, once: called again (Shipments' outbox), nothing is added but what an earlier version of the app left out - what is owed on of its collectables. */
  async add(companyId: string, shipmentId: string, bookingId: string, agentId: string, charges: readonly AgentChargeInput[]): Promise<{ added: number }> {
    if (![shipmentId, bookingId, agentId].every(isUuid)) throw APIError.invalidArgument("Not a shipment, its booking and the agent");
    await assertShipmentExists(shipmentId);
    const vendor = charges.some((c) => c.type === "collectable") ? await nameOf(agentId) : "";
    const follow = statusesFollow(companyId, shipmentId, vendor);
    const added = await sellingCostRepository.createAgentLines(companyId, shipmentId, agentRef(bookingId), agentId, agentChargeLines(charges), follow.after);
    if (added > 0) await follow.deliver();
    else {
      const owed = (await agentLineRepository.oweEarlier(companyId, shipmentId, bookingId, agentId, vendor)).filter((o) => o !== null);
      if (owed.length > 0) await tellCostHistory(companyId, shipmentId, owed.map((o) => ({ what: "buying", ...o })));
    }
    return { added };
  }

  /** Changes the lines of an accepted booking to what is agreed now, once for each change; with `check`, only says whether it can. */
  async change(companyId: string, shipmentId: string, of: { bookingId: string; changeId: string; agentId: string }, was: readonly AgentChargeInput[], charges: readonly AgentChargeInput[], check: boolean): Promise<{ outcome: AgentLinesOutcome }> {
    if (![shipmentId, of.bookingId, of.changeId, of.agentId].every(isUuid)) throw APIError.invalidArgument("Not a shipment, its booking, the change and the agent");
    await assertShipmentExists(shipmentId);
    const vendor = !check && charges.some((c) => c.type === "collectable") ? await nameOf(of.agentId) : "";
    const follow = statusesFollow(companyId, shipmentId, vendor);
    const refs = { booking: agentRef(of.bookingId), change: agentChangeRef(of.bookingId, of.changeId), agentId: of.agentId };
    const { outcome, written } = await sellingCostRepository.changeAgentLines(companyId, shipmentId, refs, was, charges, { check, after: follow.after });
    if (written > 0) await follow.deliver();
    return { outcome };
  }

  /** The agent's own charge to us for one shipment, accepted by a manager: an estimated cost of the job with the agent as its supplier (M3). Once, as the bookings' lines. `late`: on an invoiced job too, as a cost expected after invoicing (Council Outlay 19, F2). */
  async cost(companyId: string, shipmentId: string, chargeId: string, agentId: string, charge: { code: string; what: string; amount: number; currency: string }, check: boolean, late = false): Promise<{ outcome: "written" | "late" | "same" | "billed" }> {
    if (![shipmentId, chargeId, agentId].every(isUuid)) throw APIError.invalidArgument("Not a shipment, the charge and the agent");
    if (!isChargeCode(charge.code)) throw APIError.invalidArgument("Not a charge of the list");
    await assertShipmentExists(shipmentId);
    const line = { category: charge.code, description: charge.what, amount: charge.amount.toFixed(2), currency: charge.currency, supplierCustomerId: agentId, vendor: check ? "" : await nameOf(agentId) };
    const { outcome, text } = await agentLineRepository.addCharge(companyId, shipmentId, agentCostRef(chargeId), line, check, late);
    if (text) await tellCostHistory(companyId, shipmentId, [{ what: "buying", before: "", after: text }]);
    return { outcome };
  }

  /** The agreed amounts of these bookings one of us changed on the job since, by booking. */
  async changed(companyId: string, bookingIds: string[]): Promise<{ bookingId: string; changes: AgentLineChange[] }[]> {
    const by = new Map<string, AgentLineChange[]>();
    for (const { bookingId, line } of await agentLineRepository.linesOf(companyId, bookingIds.filter(isUuid))) {
      const change = agentLineChange(line);
      if (change) by.set(bookingId, [...(by.get(bookingId) ?? []), change]);
    }
    return [...by].map(([bookingId, changes]) => ({ bookingId, changes }));
  }
}

export const agentChargesService = new AgentChargesService();
