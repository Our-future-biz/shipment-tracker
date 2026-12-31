import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentAnsweredBooking, AgentBookingMore, AgentArrival, AgentBox, AgentBoxCorrection, AgentBoxDetails, AgentBoxDetailsShown, AgentCharge, AgentRecordLine, AgentSailing, AgentSailings, AgentShipmentToBook } from "../interfaces/interfaces";
import { coLoadingAgentService } from "../services/coLoadingAgent.service";

// The agent portal: the only endpoints a handling agent's account reaches besides its own session
// (lib/agentRole AGENT_ROLE_OPEN). They answer lib/coLoadingAgent's fields and nothing else.
// `agent`: for our own people, whose portal to show; an agent's account always gets its own.

export const coLoadingAgentSailings = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<AgentSailings> => {
    return coLoadingAgentService.sailings(getAuthData()!, agent);
  },
);

export const coLoadingAgentSailing = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings/:id" },
  async ({ id, agent }: { id: string; agent?: Query<string & MaxLen<36>> }): Promise<{ sailing: AgentSailing; box: AgentBox; answered: AgentAnsweredBooking[]; record: AgentRecordLine[]; details: AgentBoxDetailsShown | null; arrival: AgentArrival | null; corrections: AgentBoxCorrection[] }> => {
    return coLoadingAgentService.sailing(id, getAuthData()!, agent);
  },
);

/** What the agent who fills an import box gives of it, all of it each time. `expected`: when it was last saved, as the page showed it; null for never. */
export const coLoadingAgentBoxDetails = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/agent/sailings/:id/box" },
  async ({ id, details, expected }: { id: string; details: AgentBoxDetails; expected: (string & MaxLen<40>) | null }): Promise<{ at: string | null }> => coLoadingAgentService.saveBoxDetails(id, details, expected, getAuthData()!),
);

/** What is different on an import box that has left. `kind`: lib/coLoadingAgentBox CORRECTION_KINDS. `text`: at most 500 characters, counted by the service: this counts bytes. */
export const coLoadingAgentBoxCorrect = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/corrections" },
  async ({ id, kind, text }: { id: string; kind: string & MaxLen<20>; text: string & MaxLen<2000> }): Promise<void> => coLoadingAgentService.sendCorrection(id, kind, text, getAuthData()!),
);

// The agent's bookings on those sailings (lib/coLoadingBooking): made, changed and withdrawn by the agent's account only.

interface BookingFieldsRequest {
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
  /** On a routed booking only, and at least one there. */
  charges: AgentCharge[] & MaxLen<20>;
}

export interface AgentBookingCreateRequest extends BookingFieldsRequest {
  id: string;
  /** nominated | routed */
  kind: string & MaxLen<20>;
  /** One of our shipments that names the agent (coLoadingAgentShipments); null for cargo we do not have yet. */
  shipmentId: (string & MaxLen<36>) | null;
  /** Made by the form when it opens, the same on a second send: one form books once. A page from before it sends none. */
  requestId?: string & MaxLen<36>;
}

export interface AgentBookingChangeRequest extends BookingFieldsRequest {
  id: string;
  /** The booking's updatedAt as the page showed it. */
  expected: string & MaxLen<40>;
}

/** `more`: only the newest are listed, older ones are left out. */
export const coLoadingAgentShipments = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings/:id/shipments" },
  async ({ id }: { id: string }): Promise<{ data: AgentShipmentToBook[]; more: boolean }> => {
    return coLoadingAgentService.shipmentsToBook(id, getAuthData()!);
  },
);

export const coLoadingAgentBook = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/bookings" },
  async ({ id, kind, shipmentId, requestId, ...input }: AgentBookingCreateRequest): Promise<{ id: string }> => {
    return coLoadingAgentService.book(id, kind, shipmentId, input, getAuthData()!, requestId);
  },
);

export const coLoadingAgentBookingChange = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/agent/bookings/:id" },
  async ({ id, expected, ...input }: AgentBookingChangeRequest): Promise<void> => {
    await coLoadingAgentService.changeBooking(id, input, expected, getAuthData()!);
  },
);

export const coLoadingAgentBookingWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/bookings/:id/withdraw" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<void> => {
    await coLoadingAgentService.withdrawBooking(id, expected, getAuthData()!);
  },
);
