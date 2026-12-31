import log from "encore.dev/log";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { companyUsers } from "../../../lib/companyUsers";
import { emailConfigured } from "../../../lib/email";
import { isUuid } from "../../../lib/uuid";
import type { AgentRecordLine } from "../interfaces/interfaces";
import { jobsWords, type ActKind } from "../lib/coLoadingAgentRecord";
import { canManageServices } from "../lib/coLoadingService";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentRecordRepository as repo, type Hearer } from "../repositories/coLoadingAgentRecord.repository";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../repositories/coLoadingService.repository";

interface Actor {
  userID: string;
  companyID: string;
  role?: string;
}

/** What is kept of an act. `agentText`: as the agent reads it; left out, as our people do. */
export interface Act {
  serviceId: string;
  agentCustomerId: string;
  sailingId?: string | null;
  toSailingId?: string | null;
  did: ActKind;
  shipmentIds?: string[];
  text: string;
  agentText?: string;
  /** It put dangerous goods in a box: marked in our bell. */
  dangerous?: boolean;
  /** The agent is e-mailed at once, not once a day: a refusal, or a box approved. */
  atOnce?: boolean;
}

// The record between us and a handling agent (Council Outlay 18, T2; lib/coLoadingAgentRecord): written once an act stands,
// best effort - what was done is not undone because it could not be told, and that is logged.
class CoLoadingAgentRecordService {
  async add(side: "agent" | "ours", act: Act, actor: Actor): Promise<void> {
    try {
      const { sailingId = null, toSailingId = null, shipmentIds = [], text, agentText = text, atOnce = false, ...rest } = act;
      const mail = side === "ours" && agentText && emailConfigured() ? (atOnce ? "now" : "daily") : "";
      await repo.add({ ...rest, sailingId, toSailingId, shipmentIds, text, agentText, mail, companyId: actor.companyID, side, byId: actor.userID, byName: await userNameOf(actor.userID) });
    } catch (err) {
      log.warn(err, "Co-Loading: an act could not be written to the record with the handling agent", { sailingId: act.sailingId, did: act.did });
    }
  }

  /** Those of these shipments that name the agent. */
  ofAgent(shipmentIds: string[], agentCustomerId: string, companyId: string) {
    return repo.ofAgent(shipmentIds, agentCustomerId, companyId);
  }

  /** What our people did with shipments on a sailing, told to the service's handling agent of its own ones only. What the agent does by itself comes the same way and is told by it. */
  async weDid(sailingId: string, did: ActKind, shipmentIds: string[], words: (jobs: string) => { text: string; agentText?: string }, actor: Actor, toSailingId?: string): Promise<void> {
    if (actor.role === AGENT_ROLE) return;
    try {
      const of = await this.agentOn(sailingId, actor.companyID);
      const own = of ? await repo.ofAgent(shipmentIds.filter(isUuid), of.agentCustomerId, actor.companyID) : [];
      if (of && own.length > 0) await this.add("ours", { ...of, sailingId, toSailingId, did, shipmentIds: own.map((s) => s.id), ...words(jobsWords(own.map((s) => s.jobNumber))) }, actor);
    } catch (err) {
      log.warn(err, "Co-Loading: what was done on a sailing could not be told to its handling agent", { sailingId, did });
    }
  }

  /** What our people changed on the sailing itself, told to its handling agent. */
  async weChanged(sailingId: string, did: "stage" | "dates", text: string, actor: Actor): Promise<void> {
    if (actor.role === AGENT_ROLE || !text) return;
    try {
      const of = await this.agentOn(sailingId, actor.companyID);
      if (of) await this.add("ours", { ...of, sailingId, did, text }, actor);
    } catch (err) {
      log.warn(err, "Co-Loading: a change of a sailing could not be told to its handling agent", { sailingId, did });
    }
  }

  private async agentOn(sailingId: string, companyId: string): Promise<{ serviceId: string; agentCustomerId: string } | null> {
    const sailing = isUuid(sailingId) ? await coLoadingSailingRepository.get(sailingId, companyId) : null;
    const service = sailing ? await coLoadingServiceRepository.get(sailing.serviceId, companyId) : null;
    return service?.handlingAgentId ? { serviceId: service.id, agentCustomerId: service.handlingAgentId } : null;
  }

  /** A sailing's record. To the agent, our people are not named: only that it was us. */
  async ofSailing(sailingId: string, companyId: string, agentCustomerId: string | null): Promise<AgentRecordLine[]> {
    const toAgent = agentCustomerId !== null;
    return (await repo.ofSailing(sailingId, companyId, agentCustomerId)).map((a) => ({
      id: a.id,
      at: a.at.toISOString(),
      side: a.side === "ours" ? "ours" : "agent",
      byName: toAgent && a.side === "ours" ? "" : a.byName,
      text: toAgent ? a.agentText : a.text,
    }));
  }

  /** Who reads the bell. A service whose coordinators have all left the company goes to the managers again. */
  async hearer(actor: Actor): Promise<Hearer> {
    const manager = canManageServices(actor.role ?? "");
    return { userId: actor.userID, manager, unheard: manager ? await this.unheard(actor.companyID) : [] };
  }

  private async unheard(companyId: string): Promise<string[]> {
    const named = await repo.coordinated(companyId);
    if (named.length === 0) return [];
    try {
      const here = new Set((await companyUsers()).map((u) => u.id));
      return named.filter((s) => !s.coordinatorIds.some((id) => here.has(id))).map((s) => s.id);
    } catch (err) {
      log.warn(err, "Co-Loading: whether the services' coordinators are still in the company could not be read");
      return [];
    }
  }
}

export const coLoadingAgentRecordService = new CoLoadingAgentRecordService();
