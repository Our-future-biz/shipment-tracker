import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentCostToDecide, AgentMoney } from "../interfaces/interfaces";
import { coLoadingAgentChargeService as service } from "../services/coLoadingAgentCharge.service";

// The money between us and a handling agent (lib/coLoadingAgentCharge). The endpoints under /co-loading/agent/ are the agent's
// (lib/agentRole AGENT_ROLE_OPEN), its company read from the account; the others are our people's, the answers our managers'.

/** What we agreed for the agent's bookings, as it is now, and its own charges to us. `agent`: for our own people, whose to show. */
export const coLoadingAgentMoney = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/money" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<AgentMoney> => service.money(getAuthData()!, agent),
);

export interface AgentChargeAskRequest {
  sailingId: string & MaxLen<36>;
  /** One of the agent's shipments on the sailing; left out, the charge is for a container. */
  shipmentId?: string & MaxLen<36>;
  /** From 1; with no shipment only. */
  containerNo?: number;
  /** A charge of the list (lib/chargeCodes). */
  code: string & MaxLen<60>;
  /** Its words, with the agent's note: at most 200 characters. */
  what: string & MaxLen<800>;
  amount: number;
  currency: string & MaxLen<10>;
  /** The form's own id, the same on every send of it: a second send after a lost answer adds nothing. */
  requestId?: string & MaxLen<36>;
}

/** The agent charges us: it waits until one of our managers accepts or refuses it. */
export const coLoadingAgentChargeAsk = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/charges" },
  async ({ sailingId, shipmentId, containerNo, requestId, ...charge }: AgentChargeAskRequest): Promise<{ id: string }> =>
    service.ask(sailingId, { shipmentId: shipmentId?.toLowerCase() || null, containerNo: containerNo ?? 0 }, charge, requestId, getAuthData()!),
);

/** `expected`: the charge's updatedAt as the page shows it. */
export const coLoadingAgentChargeWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/charges/:id/withdraw" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<void> => service.withdraw(id, expected, getAuthData()!),
);

/** What a service's agent charges us and waits for our answer, and the shipments its agreed money has not reached yet. */
export const coLoadingAgentChargesWaiting = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/agent-charges" },
  async ({ id }: { id: string }): Promise<{ charges: AgentCostToDecide[]; notOnJob: { shipmentId: string; jobNumber: string; failed: boolean }[] }> => service.waitingOn(id, getAuthData()!),
);

/** `how`, for a charge of a container only: "add" to the box cost there, or "replace" it. `kind`, for such a one too: the box cost it goes into (origin, ocean, destination) when it is not the one its charge code names (Council Outlay 19, F1). `afterInvoicing`, for one of a shipment: agreed though the shipment is invoiced to its customer, as a cost expected after invoicing (F2); without it such a charge is not accepted. */
export const coLoadingAgentChargeAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-charges/:id/accept" },
  async ({ id, expected, how, kind, afterInvoicing }: { id: string; expected: string & MaxLen<40>; how?: string & MaxLen<10>; kind?: string & MaxLen<20>; afterInvoicing?: boolean }): Promise<void> => service.accept(id, expected, how ?? "", getAuthData()!, kind, afterInvoicing ?? false),
);

export const coLoadingAgentChargeRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-charges/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => service.refuse(id, expected, reason, getAuthData()!),
);
