import { APIError } from "encore.dev/api";
import { auth } from "~encore/clients";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { AgentBox, AgentSailing, AgentSailings } from "../interfaces/interfaces";
import { agentBox, agentOrder, agentSailing, type OwnShipments } from "../lib/coLoadingAgent";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { fillOf, masterJobArrivalsOf, toItem } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";

interface Caller {
  companyID: string;
  role: string;
}

// The agent portal (owner's request, 29 Dec 2026): the sailings of the open services that name a company as their
// handling agent, read-only, worked out by the same code as our own pages and answered by lib/coLoadingAgent.
class CoLoadingAgentService {
  /**
   * The company whose portal is read. An agent's account: its own, from the account - what the request asks for
   * (`asked`) is not looked at. Our own people, who may look at the portal as any agent: the one asked for.
   */
  private async agentOf(caller: Caller, asked: string | undefined): Promise<string> {
    if (caller.role === AGENT_ROLE) {
      const { agentCustomerId } = await auth._internalAgentCompany();
      if (!agentCustomerId) throw APIError.permissionDenied("This account has no agent's company");
      return agentCustomerId;
    }
    if (!asked || !isUuid(asked)) throw APIError.invalidArgument("Say which handling agent's portal to show");
    return asked.toLowerCase();
  }

  /** The open services that name the company; a closed one is gone from the portal, as its tile is for users. */
  private async servicesOf(agentCustomerId: string, companyId: string) {
    return (await coLoadingServiceService.list(companyId, "user")).filter((s) => s.handlingAgentId === agentCustomerId);
  }

  private async ownOf(sailingIds: string[], agentCustomerId: string, companyId: string): Promise<Map<string, OwnShipments>> {
    const bySailing = new Map<string, Map<string, { shipper: string; consignee: string; houseBolNumber: string }>>();
    for (const { sailingId, shipmentId, shipper, consignee, houseBolNumber } of await repo.agentShipmentsOf(sailingIds, agentCustomerId, companyId))
      bySailing.set(sailingId, (bySailing.get(sailingId) ?? new Map()).set(shipmentId, { shipper, consignee, houseBolNumber }));
    return bySailing;
  }

  /** The agent's sailings still to come and those on the water, as the board lists them. */
  async sailings(caller: Caller, asked?: string): Promise<AgentSailings> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const services = await this.servicesOf(agent, companyId);
    if (services.length === 0) return { coming: [], onTheWater: [], services: 0 };
    const ids = services.map((s) => s.id);
    const serviceOf = (r: CoLoadingSailingRecord) => services.find((s) => s.id === r.serviceId);
    const [coming, water, planningPct] = await Promise.all([repo.comingOfServices(ids, companyId, businessDay(new Date()), true), repo.onTheWaterOfServices(ids, companyId), coLoadingServiceService.planningVolumePct(companyId)]);
    const all = [...coming, ...water];
    const sailingIds = all.map((r) => r.id);
    const [cargo, own, arrivals] = await Promise.all([repo.boxShipmentsOf(sailingIds, companyId), this.ownOf(sailingIds, agent, companyId), masterJobArrivalsOf(all, serviceOf, companyId)]);
    const row = (r: CoLoadingSailingRecord): AgentSailing[] => {
      const service = serviceOf(r);
      return service ? [agentSailing({ ...toItem(r, service), ...arrivals.get(r.id) }, service, fillOf(r, service, planningPct, cargo.get(r.id) ?? []), own.get(r.id) ?? new Map())] : [];
    };
    return { coming: coming.flatMap(row).sort(agentOrder), onTheWater: water.flatMap(row), services: services.length };
  }

  /** One sailing with its box. One of a service that does not name the agent is not found, as one that does not exist. */
  async sailing(id: string, caller: Caller, asked?: string): Promise<{ sailing: AgentSailing; box: AgentBox }> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    const service = row ? (await this.servicesOf(agent, companyId)).find((s) => s.id === row.serviceId) : undefined;
    if (!row || !service) throw APIError.notFound("Sailing not found");
    const [planningPct, cargo, own, arrivals] = await Promise.all([
      coLoadingServiceService.planningVolumePct(companyId),
      repo.boxShipments(row.id, companyId),
      this.ownOf([row.id], agent, companyId),
      masterJobArrivalsOf([row], () => service, companyId),
    ]);
    const box = fillOf(row, service, planningPct, cargo);
    const mine: OwnShipments = own.get(row.id) ?? new Map();
    return { sailing: agentSailing({ ...toItem(row, service), ...arrivals.get(row.id) }, service, box, mine), box: agentBox(box, mine) };
  }
}

export const coLoadingAgentService = new CoLoadingAgentService();
