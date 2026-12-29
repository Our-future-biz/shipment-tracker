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
