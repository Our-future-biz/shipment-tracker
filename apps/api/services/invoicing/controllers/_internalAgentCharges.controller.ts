import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { agentChargesService } from "../services/agentCharges.service";

interface AgentChargesRequest {
  shipmentId: string;
  /** The Co-Loading agent booking the job was accepted from: its charges are added once. */
  bookingId: string;
  charges: { type: "revenue" | "collectable"; what: string; amount: number; currency: string }[];
}

/** Internal API of Shipments (its outbox): the revenue and collectables of an accepted agent booking become selling lines of the job. */
export const _internalAgentCharges = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-charges/:shipmentId" },
  async ({ shipmentId, bookingId, charges }: AgentChargesRequest): Promise<{ added: number }> => {
    return agentChargesService.add(getAuthData()!.companyID, shipmentId, bookingId, charges);
  },
);

type Charge = { type: "revenue" | "collectable"; what: string; amount: number; currency: string };

interface AgentChargesChangeRequest {
  shipmentId: string;
  bookingId: string;
  /** The accepted change: it is written once. */
  changeId: string;
  /** What was agreed before it, and what is now. */
  was: Charge[];
  charges: Charge[];
  /** Nothing is written: only whether it can be. */
  check: boolean;
}

/** Internal API of Shipments: a handling agent's accepted change of its amounts, onto the lines its booking made (lib/agentCharges planAgentLines). */
export const _internalAgentChargesChange = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-charges/:shipmentId/change" },
  async ({ shipmentId, bookingId, changeId, was, charges, check }: AgentChargesChangeRequest): Promise<{ outcome: "written" | "same" | "invoiced" | "by_hand" }> => {
    return agentChargesService.change(getAuthData()!.companyID, shipmentId, { bookingId, changeId }, was, charges, check);
  },
);
