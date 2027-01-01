import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentWork, SailingAgentBox, ServiceAgentQueue } from "../interfaces/interfaces";
import type { AgentBoxProposeRequest } from "./coLoadingAgentQueue.controller";
import type { AgentBookingAcceptRequest } from "./coLoadingBookingDecision.controller";
import { coLoadingAgentBoxService as boxes } from "../services/coLoadingAgentBox.service";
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

/**
 * Accepts what the agent measured of a shipment: recorded on it, and it counts by it in its box; Cargo Details and money stay.
 * `expected`: when it was measured, as the page showed it. `over`: the box is over its limit now.
 */
export const coLoadingAgentMeasuredAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/agent-queue/accept-measured" },
  async ({ id, shipmentId, expected }: { id: string; shipmentId: string & MaxLen<36>; expected: string & MaxLen<40> }): Promise<{ over: boolean }> => service.acceptMeasured(id, shipmentId, expected, getAuthData()!),
);

export const coLoadingAgentTakeBack = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/agent-queue/take-back" },
  async ({ id, shipmentIds }: { id: string; shipmentIds: Ids }): Promise<void> => service.takeBack(id, shipmentIds, getAuthData()!),
);

/**
 * Reminds the agent of cargo that waits with it. With e-mail on (the answer's `emailed`) it goes to the agent's accounts
 * from here; else the user sent it from their own mailbox and it is recorded: who, when, of what.
 */
export const coLoadingServiceAgentRemind = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/agent-queue/remind" },
  async ({ id, shipmentIds, subject, text }: { id: string; shipmentIds: Ids; subject: string & MaxLen<800>; text: string & MaxLen<40000> }): Promise<{ emailed: boolean }> => service.remind(id, shipmentIds, subject, text, getAuthData()!),
);

/** `personInCharge` and `screeningReason`: as when a booking on a sailing is accepted (AgentBookingAcceptRequest). */
export const coLoadingAgentCargoAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-cargo/:id/accept" },
  async ({ id, expected, ...said }: AgentBookingAcceptRequest): Promise<{ shipmentId: string; jobNumber: string }> => service.acceptAsked(id, expected, said, getAuthData()!),
);

/** `reason`: at most 300 characters, counted by the service: this counts bytes. */
export const coLoadingAgentCargoRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-cargo/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => service.refuseAsked(id, expected, reason, getAuthData()!),
);

/** `corrected`: the box as we want it, where that is not as it was proposed; the agent is told what changed. */
export const coLoadingAgentBoxApprove = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-boxes/:id/approve" },
  async ({ id, corrected }: { id: string; corrected?: Omit<AgentBoxProposeRequest, "id" | "note"> }): Promise<{ sailingId: string }> => service.approve(id, corrected, getAuthData()!),
);

export const coLoadingAgentBoxRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-boxes/:id/refuse" },
  async ({ id, reason }: { id: string; reason: string & MaxLen<1200> }): Promise<void> => service.refuseProposal(id, reason, getAuthData()!),
);

/** What the agent gave of an import box, what a copy would change on the Master Job, and its corrections. */
export const coLoadingSailingAgentBox = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/agent-box" },
  async ({ id }: { id: string }): Promise<SailingAgentBox> => boxes.ofSailing(id, getAuthData()!.companyID),
);

/**
 * Copies the agent's details to the sailing's Master Job. `changes`: as they were shown; others by now, nothing is saved. A
 * Master B/L another Master Job has is refused with details { duplicateMasterBol } until `confirmDuplicateMasterBol` says yes.
 */
export const coLoadingSailingAgentBoxCopy = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/agent-box/copy" },
  async ({ id, changes, confirmDuplicateMasterBol }: { id: string; changes: { field: string & MaxLen<60>; old: string & MaxLen<2000>; next: string & MaxLen<2000> }[] & MaxLen<300>; confirmDuplicateMasterBol?: boolean }): Promise<SailingAgentBox> =>
    boxes.copy(id, changes, getAuthData()!, confirmDuplicateMasterBol),
);

/** Marks the agent's correction done. `answer`: at most 500 characters, counted by the service: this counts bytes. */
export const coLoadingBoxCorrectionDone = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/box-corrections/:id/done" },
  async ({ id, answer }: { id: string; answer: string & MaxLen<2000> }): Promise<void> => boxes.settle(id, answer, getAuthData()!),
);

/** The bell. */
export const coLoadingAgentWork = api({ expose: true, auth: true, method: "GET", path: "/co-loading/agent-work" }, async (): Promise<AgentWork> => service.work(getAuthData()!));

/** Takes what the agent did off the signed-in user's bell. */
export const coLoadingAgentWorkSeen = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-work/seen" },
  async ({ ids }: { ids: (string & MaxLen<36>)[] & MaxLen<100> }): Promise<void> => service.seen(ids, getAuthData()!),
);
