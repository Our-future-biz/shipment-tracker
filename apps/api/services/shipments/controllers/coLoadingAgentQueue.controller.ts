import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentBookingMore, AgentCharge, AgentNewsLine, AgentQueue } from "../interfaces/interfaces";
import { coLoadingAgentQueueService as service } from "../services/coLoadingAgentQueue.service";

// The agent portal on import services, where the agent runs the consolidation (lib/coLoadingAgentQueue): its queue, and
// what it does with the boxes. On the agent's allow list (lib/agentRole AGENT_ROLE_OPEN); every write is the agent's
// account only, its company read from the account, never from the request.

type Ids = (string & MaxLen<36>)[] & MaxLen<200>;

/** `agent`: for our own people, whose queue to show. */
export const coLoadingAgentQueue = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/queue" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<AgentQueue> => service.queue(getAuthData()!, agent),
);

interface CargoFieldsRequest {
  shipper: string & MaxLen<800>;
  consignee: string & MaxLen<800>;
  reference: string & MaxLen<800>;
  cargoDescription: string & MaxLen<4000>;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
  adrUn: string & MaxLen<20>;
  adrClass: string & MaxLen<20>;
  /** With dangerous goods, needed: the proper shipping name, at most 200 characters, and I, II, III or none. "" for others; left out, by a page from before they were asked, the booking is refused in words. */
  adrProperName?: string & MaxLen<800>;
  adrPackingGroup?: string & MaxLen<4>;
  /** Packages, Incoterm, ready date, contact, notify party, order numbers and a remark, checked by the service; left out by a page from before they were asked. */
  more?: AgentBookingMore;
  /** On routed cargo only, and at least one there. */
  charges: AgentCharge[] & MaxLen<20>;
}

export interface AgentCargoAskRequest extends CargoFieldsRequest {
  /** The service. */
  id: string;
  /** nominated | routed */
  kind: string & MaxLen<20>;
  /** Made by the form when it opens, the same on a second send: one form books once. */
  requestId?: string & MaxLen<36>;
}

export interface AgentCargoChangeRequest extends CargoFieldsRequest {
  id: string;
  /** Its updatedAt as the page showed it. */
  expected: string & MaxLen<40>;
}

export const coLoadingAgentCargoAsk = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/services/:id/cargo" },
  async ({ id, kind, requestId, ...input }: AgentCargoAskRequest): Promise<{ id: string }> => service.ask(id, kind, input, requestId, getAuthData()!),
);

export const coLoadingAgentCargoChange = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/agent/cargo/:id" },
  async ({ id, expected, ...input }: AgentCargoChangeRequest): Promise<void> => service.changeAsked(id, input, expected, getAuthData()!),
);

export const coLoadingAgentCargoWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/cargo/:id/withdraw" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<void> => service.withdrawAsked(id, expected, getAuthData()!),
);

export interface AgentReceivedRequest {
  shipmentIds: Ids;
  /** When the cargo came to the agent's warehouse, YYYY-MM-DD; null takes it back, with what was measured. */
  day: (string & MaxLen<10>) | null;
  /** With one shipment: what was counted and measured, each figure null when it was not, and what is damaged, at most 300 characters. Left out, what was said before stays. */
  measured?: { colli: number | null; weightKg: number | null; volumeCbm: number | null; damage: string & MaxLen<1200> };
}

export const coLoadingAgentReceived = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/queue/received" },
  async ({ shipmentIds, day, measured }: AgentReceivedRequest): Promise<void> => service.received(shipmentIds, day, measured, getAuthData()!),
);

export const coLoadingAgentPut = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/put" },
  async ({ id, shipmentIds }: { id: string; shipmentIds: Ids }): Promise<void> => service.put(id, shipmentIds, getAuthData()!),
);

export const coLoadingAgentTakeOut = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/take-out" },
  async ({ id, shipmentIds }: { id: string; shipmentIds: Ids }): Promise<void> => service.takeOut(id, shipmentIds, getAuthData()!),
);

export interface AgentMoveRequest {
  id: string;
  shipmentIds: Ids;
  toSailingId: string & MaxLen<36>;
  /** At most 300 characters, counted by the service: this counts bytes. */
  reason: string & MaxLen<1200>;
}

export const coLoadingAgentMove = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/move" },
  async ({ id, shipmentIds, toSailingId, reason }: AgentMoveRequest): Promise<void> => service.move(id, shipmentIds, toSailingId, reason, getAuthData()!),
);

/** Why cargo waits: `reason`, one of lib/coLoadingAgentRecord HOLD_REASONS, with words of at most 300 characters, counted by the service; "" says it waits no more. */
export const coLoadingAgentHold = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/queue/hold" },
  async ({ shipmentIds, reason, note }: { shipmentIds: Ids; reason: string & MaxLen<20>; note: string & MaxLen<1200> }): Promise<void> => service.hold(shipmentIds, reason, note, getAuthData()!),
);

/** What we did on the agent's services that this account has not taken off yet. `agent`: for our own people, whose news to show. */
export const coLoadingAgentNews = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/news" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<{ news: AgentNewsLine[]; mail: { on: boolean } | null }> => ({ news: await service.news(getAuthData()!, agent), mail: await service.mail(getAuthData()!) }),
);

/** Whether this person of the agent gets our e-mails (news at once and once a day). */
export const coLoadingAgentMailSet = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/agent/mail" },
  async ({ on }: { on: boolean }): Promise<void> => service.setMail(on, getAuthData()!),
);

export const coLoadingAgentNewsSeen = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/news/seen" },
  async ({ ids }: { ids: (string & MaxLen<36>)[] & MaxLen<100> }): Promise<void> => service.newsSeen(ids, getAuthData()!),
);

export interface AgentMarkRequest {
  id: string;
  shipmentIds: Ids;
  /** loaded | short_shipped, or booked to take the mark back. */
  state: string & MaxLen<20>;
  /** With short_shipped, needed: why, one of lib/coLoadingAgentRecord SHORT_REASONS, with words of at most 300 characters. */
  shortReason?: string & MaxLen<20>;
  shortNote?: string & MaxLen<1200>;
  /** With loaded and one shipment: how many of its colli went in, when not all did. */
  loadedColli?: number | null;
}

export const coLoadingAgentMark = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/mark" },
  async ({ id, shipmentIds, state, shortReason, shortNote, loadedColli }: AgentMarkRequest): Promise<void> => service.mark(id, shipmentIds, state, { reason: shortReason, note: shortNote, loadedColli }, getAuthData()!),
);

export const coLoadingAgentClose = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/close" },
  async ({ id }: { id: string }): Promise<void> => service.close(id, getAuthData()!),
);

export interface AgentBoxProposeRequest {
  /** The service. */
  id: string;
  vessel: string & MaxLen<400>;
  voyage?: string & MaxLen<160>;
  pol: string & MaxLen<200>;
  pod: string & MaxLen<200>;
  hub: string & MaxLen<200>;
  containerType: string & MaxLen<20>;
  containerCount?: number;
  cutoffDate?: string | null;
  departureDate?: string | null;
  note?: string & MaxLen<2000>;
  /** The form's own id, the same on every send of it: a second send after a lost answer adds nothing. */
  requestId?: string & MaxLen<36>;
}

export const coLoadingAgentBoxPropose = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/services/:id/boxes" },
  async ({ id, note, requestId, ...input }: AgentBoxProposeRequest): Promise<{ id: string }> => service.propose(id, input, note ?? "", requestId, getAuthData()!),
);

export const coLoadingAgentBoxWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/boxes/:id/withdraw" },
  async ({ id }: { id: string }): Promise<void> => service.withdrawProposal(id, getAuthData()!),
);
