import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { MaxLen } from "encore.dev/validate";
import type { AgentBookingsWaiting, AgentBookingToDecide } from "../interfaces/interfaces";
import { coLoadingBookingDecisionService } from "../services/coLoadingBookingDecision.service";

// What our people answer a handling agent's booking. Not on the agent's allow list (lib/agentRole).

export const coLoadingAgentBookings = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/agent-bookings" },
  async ({ id }: { id: string }): Promise<{ data: AgentBookingToDecide[] }> => ({ data: await coLoadingBookingDecisionService.waiting(id, getAuthData()!.companyID) }),
);

/** The bell: the sailings with bookings waiting for the signed-in user. */
export const coLoadingAgentBookingsWaiting = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent-bookings/waiting" },
  async (): Promise<{ sailings: AgentBookingsWaiting[] }> => ({ sailings: await coLoadingBookingDecisionService.waitingFor(getAuthData()!) }),
);

export interface AgentBookingAcceptRequest {
  id: string;
  /** The booking's updatedAt as the page showed it. */
  expected: string & MaxLen<40>;
  /** Asked once the sailing is closed for cargo. At most 300 characters, counted by the service: this counts bytes. */
  reason?: string & MaxLen<1200>;
}

export const coLoadingAgentBookingAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-bookings/:id/accept" },
  async ({ id, expected, reason }: AgentBookingAcceptRequest): Promise<{ shipmentId: string; jobNumber: string; notes: string[] }> => coLoadingBookingDecisionService.accept(id, expected, reason, getAuthData()!),
);

export const coLoadingAgentBookingRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-bookings/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => {
    await coLoadingBookingDecisionService.refuse(id, expected, reason, getAuthData()!);
  },
);
