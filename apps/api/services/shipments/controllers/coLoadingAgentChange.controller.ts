import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentChange, AgentChangeStart, AgentChangeToDecide, ChangedCargo, RequestScreening } from "../interfaces/interfaces";
import { coLoadingAgentChangeService as service } from "../services/coLoadingAgentChange.service";
import { coLoadingAgentQueueService } from "../services/coLoadingAgentQueue.service";
import { coLoadingBookingDecisionService } from "../services/coLoadingBookingDecision.service";

// A handling agent's changes and cancellations of bookings we accepted (lib/coLoadingAgentChange). The endpoints under
// /co-loading/agent/ are the agent's (lib/agentRole AGENT_ROLE_OPEN), its company read from the account; the others are our people's.

/** What the agent asked, with our answers of the last 30 days. `agent`: for our own people, whose to show. */
export const coLoadingAgentChanges = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/changes" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<{ data: AgentChange[] }> => ({ data: await service.ofAgent(getAuthData()!, agent) }),
);

/** The agent's own accepted booking as it is agreed now, to ask for a change of it. `source`: booking (on a sailing) | cargo (asked for with no box). */
export const coLoadingAgentChangeStart = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/changes/start/:source/:sourceId" },
  async ({ source, sourceId }: { source: string; sourceId: string }): Promise<AgentChangeStart> => service.start(source, sourceId, getAuthData()!),
);

export interface AgentChangeAskRequest {
  source: string & MaxLen<20>;
  sourceId: string & MaxLen<36>;
  /** change | cancel */
  kind: string & MaxLen<20>;
  /** With a change: all of it as it is to be. */
  cargo?: ChangedCargo;
  /** At most 300 characters, counted by the service: this counts bytes. Needed with a cancellation. */
  note: string & MaxLen<1200>;
}

export const coLoadingAgentChangeAsk = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/changes" },
  async ({ source, sourceId, kind, cargo, note }: AgentChangeAskRequest): Promise<{ id: string }> => service.ask(source, sourceId, kind, cargo ?? null, note, getAuthData()!),
);

/** `expected`: the request's updatedAt as the page showed it, here and below. */
export const coLoadingAgentChangeWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/changes/:id/withdraw" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<void> => service.withdraw(id, expected, getAuthData()!),
);

/** What of a service's handling agent's changes waits for our answer. */
export const coLoadingServiceAgentChanges = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/agent-changes" },
  async ({ id }: { id: string }): Promise<{ data: AgentChangeToDecide[] }> => ({ data: await service.waitingOn(id, getAuthData()!.companyID) }),
);

/** Accepts it: the shipment is changed, or cancelled and out of its box. `notes`: what could not be written with it, each a sentence. */
export const coLoadingServiceAgentChangeAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-changes/:id/accept" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<{ jobNumber: string; over: boolean; notes: string[] }> => service.accept(id, expected, getAuthData()!),
);

/** `reason`: at most 300 characters, counted by the service: this counts bytes. */
export const coLoadingServiceAgentChangeRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-changes/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => service.refuse(id, expected, reason, getAuthData()!),
);

/** How the parties of a booking that waits stand in sanctions screening, for whoever is about to accept it. `source` as above. */
export const coLoadingAgentRequestScreening = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent-requests/:source/:id/screening" },
  async ({ source, id }: { source: string; id: string }): Promise<RequestScreening> =>
    source === "cargo" ? coLoadingAgentQueueService.screeningOfAsked(id, getAuthData()!.companyID) : coLoadingBookingDecisionService.screeningOf(id, getAuthData()!.companyID),
);
