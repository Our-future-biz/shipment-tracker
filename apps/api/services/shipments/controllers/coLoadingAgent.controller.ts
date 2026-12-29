import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentAnsweredBooking, AgentBox, AgentCharge, AgentSailing, AgentSailings, AgentShipmentToBook } from "../interfaces/interfaces";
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
  async ({ id, agent }: { id: string; agent?: Query<string & MaxLen<36>> }): Promise<{ sailing: AgentSailing; box: AgentBox; answered: AgentAnsweredBooking[] }> => {
    return coLoadingAgentService.sailing(id, getAuthData()!, agent);
  },
);

// The agent's bookings on those sailings (lib/coLoadingBooking): made, changed and withdrawn by the agent's account only.

interface BookingFieldsRequest {
  shipper: string & MaxLen<400>;
  consignee: string & MaxLen<400>;
  reference: string & MaxLen<400>;
  cargoDescription: string & MaxLen<2000>;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
  adrUn: string & MaxLen<20>;
  adrClass: string & MaxLen<20>;
  /** On a routed booking only, and at least one there. */
  charges: AgentCharge[] & MaxLen<20>;
}

export interface AgentBookingCreateRequest extends BookingFieldsRequest {
  id: string;
  /** nominated | routed */
  kind: string & MaxLen<20>;
  /** One of our shipments that names the agent (coLoadingAgentShipments); null for cargo we do not have yet. */
  shipmentId: (string & MaxLen<36>) | null;
}

export interface AgentBookingChangeRequest extends BookingFieldsRequest {
  id: string;
  /** The booking's updatedAt as the page showed it. */
  expected: string & MaxLen<40>;
}

export const coLoadingAgentShipments = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings/:id/shipments" },
  async ({ id }: { id: string }): Promise<{ data: AgentShipmentToBook[] }> => {
    return { data: await coLoadingAgentService.shipmentsToBook(id, getAuthData()!) };
  },
);

export const coLoadingAgentBook = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/sailings/:id/bookings" },
  async ({ id, kind, shipmentId, ...input }: AgentBookingCreateRequest): Promise<{ id: string }> => {
    return coLoadingAgentService.book(id, kind, shipmentId, input, getAuthData()!);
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
