import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { AgentLineChange } from "../interfaces/interfaces";
import { agentChargesService } from "../services/agentCharges.service";

type Charge = { type: "revenue" | "collectable"; code?: string; what: string; amount: number; currency: string };

interface AgentChargesRequest {
  shipmentId: string;
  /** The Co-Loading agent booking the job was accepted from: its charges are added once. */
  bookingId: string;
  /** The agent, a company of the Customer Database: what we collect is owed on to it. */
  agentId: string;
  charges: Charge[];
}

/** Internal API of Shipments (its outbox): the revenue and collectables of an accepted agent booking become selling lines of the job. */
export const _internalAgentCharges = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-charges/:shipmentId" },
  async ({ shipmentId, bookingId, agentId, charges }: AgentChargesRequest): Promise<{ added: number }> => {
    return agentChargesService.add(getAuthData()!.companyID, shipmentId, bookingId, agentId, charges);
  },
);

interface AgentChargesChangeRequest {
  shipmentId: string;
  bookingId: string;
  /** The accepted change: it is written once. */
  changeId: string;
  agentId: string;
  /** What was agreed before it, and what is now. */
  was: Charge[];
  charges: Charge[];
  /** Nothing is written: only whether it can be. */
  check: boolean;
}

/** Internal API of Shipments: a handling agent's accepted change of its amounts, onto the lines its booking made (lib/agentCharges planAgentLines). */
export const _internalAgentChargesChange = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-charges/:shipmentId/change" },
  async ({ shipmentId, bookingId, changeId, agentId, was, charges, check }: AgentChargesChangeRequest): Promise<{ outcome: "written" | "same" | "invoiced" | "by_hand" }> => {
    return agentChargesService.change(getAuthData()!.companyID, shipmentId, { bookingId, changeId, agentId }, was, charges, check);
  },
);

interface AgentCostRequest {
  shipmentId: string;
  /** The agent's charge to us, accepted by a manager: it is written once. */
  chargeId: string;
  agentId: string;
  code: string;
  what: string;
  amount: number;
  currency: string;
  /** Nothing is written: only whether it can be. */
  check: boolean;
  /** On a job invoiced to its customer too: as a cost expected after invoicing (Council Outlay 19, F2). */
  late?: boolean;
}

/** Internal API of Shipments: a handling agent's own charge for one shipment becomes an estimated cost of the job. "late": the job has an invoice, and it is a cost expected after invoicing; "billed": the job has an invoice, nothing was written. */
export const _internalAgentCost = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-charges/:shipmentId/cost" },
  async ({ shipmentId, chargeId, agentId, code, what, amount, currency, check, late }: AgentCostRequest): Promise<{ outcome: "written" | "late" | "same" | "billed" }> => {
    return agentChargesService.cost(getAuthData()!.companyID, shipmentId, chargeId, agentId, { code, what, amount, currency }, check, late ?? false);
  },
);

/** Internal API of Shipments: the amounts agreed in these agent bookings that one of us changed on the job since. */
export const _internalAgentAmounts = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/agent-amounts" },
  async ({ bookingIds }: { bookingIds: string[] }): Promise<{ bookings: { bookingId: string; changes: AgentLineChange[] }[] }> => ({
    bookings: await agentChargesService.changed(getAuthData()!.companyID, bookingIds),
  }),
);
