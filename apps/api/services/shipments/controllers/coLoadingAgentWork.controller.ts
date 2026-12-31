import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentWork, ServiceAgentQueue } from "../interfaces/interfaces";
import { coLoadingAgentQueueService as service } from "../services/coLoadingAgentQueue.service";

// Our people's side of a handling agent's queue on an import service: what they confirm to the agent, answer and
// approve, and what the agent did by itself. Not on the agent's allow list (lib/agentRole).

type Ids = (string & MaxLen<36>)[] & MaxLen<200>;

export const coLoadingServiceAgentQueue = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/agent-queue" },
  async ({ id }: { id: string }): Promise<ServiceAgentQueue> => service.ofService(id, getAuthData()!.companyID),
);

export const coLoadingAgentConfirm = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/agent-queue/confirm" },
  async ({ id, shipmentIds, note }: { id: string; shipmentIds: Ids; note?: string & MaxLen<1200> }): Promise<{ confirmed: number }> => service.confirm(id, shipmentIds, note ?? "", getAuthData()!),
);

/** Our instruction to the agent about shipments confirmed to it; "" takes it off. At most 300 characters, counted by the service. */
export const coLoadingAgentNote = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/agent-queue/note" },
  async ({ id, shipmentIds, note }: { id: string; shipmentIds: Ids; note: string & MaxLen<1200> }): Promise<void> => service.noteToAgent(id, shipmentIds, note, getAuthData()!),
);

export const coLoadingAgentTakeBack = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/agent-queue/take-back" },
  async ({ id, shipmentIds }: { id: string; shipmentIds: Ids }): Promise<void> => service.takeBack(id, shipmentIds, getAuthData()!),
);

export const coLoadingAgentCargoAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-cargo/:id/accept" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<{ shipmentId: string; jobNumber: string }> => service.acceptAsked(id, expected, getAuthData()!),
);

/** `reason`: at most 300 characters, counted by the service: this counts bytes. */
export const coLoadingAgentCargoRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-cargo/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => service.refuseAsked(id, expected, reason, getAuthData()!),
);

export const coLoadingAgentBoxApprove = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-boxes/:id/approve" },
  async ({ id }: { id: string }): Promise<{ sailingId: string }> => service.approve(id, getAuthData()!),
);

export const coLoadingAgentBoxRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-boxes/:id/refuse" },
  async ({ id, reason }: { id: string; reason: string & MaxLen<1200> }): Promise<void> => service.refuseProposal(id, reason, getAuthData()!),
);

/** The bell. */
export const coLoadingAgentWork = api({ expose: true, auth: true, method: "GET", path: "/co-loading/agent-work" }, async (): Promise<AgentWork> => service.work(getAuthData()!));

/** Takes what the agent did off the signed-in user's bell. */
export const coLoadingAgentWorkSeen = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-work/seen" },
  async ({ ids }: { ids: (string & MaxLen<36>)[] & MaxLen<100> }): Promise<void> => service.seen(ids, getAuthData()!),
);
