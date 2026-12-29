import { CHARGE_CODES } from "../../../lib/chargeCodes";

// A handling agent's booking accepted onto a job (Co-Loading agent portal, 29 Dec 2026): its revenue, what the agent pays
// us, and its collectables, what we collect from the consignee for the agent. Revenue is an ordinary selling line,
// ticked for the invoice. A collectable is the agent's money, not ours: its line says so and is left unticked, so it is no
// revenue of the job and never lands on the agent's own invoice - and the job is not Invoiced while it stands open. Pure.

export interface AgentChargeInput {
  type: "revenue" | "collectable";
  what: string;
  amount: number;
  currency: string;
}

export const COLLECT_FOR_AGENT = "Collect for agent";
export const agentRef = (bookingId: string): string => `agent-booking:${bookingId.toLowerCase()}`;

/** The charge code whose plain name the agent wrote ("Ocean freight" → ocean_freight), else "other": the words stay in the description. */
export function codeOfWords(what: string): string {
  const typed = what.trim().toLowerCase();
  const named = CHARGE_CODES.find((c) => !c.legacy && [c.label.toLowerCase(), c.label.replace(/\s*\(.*\)\s*$/, "").toLowerCase()].includes(typed));
  return named?.code ?? "other";
}

/** The selling lines of the charges, in their order. */
export const agentChargeLines = (charges: readonly AgentChargeInput[]) =>
  charges.map((c, sortOrder) => ({
    category: codeOfWords(c.what),
    description: c.type === "collectable" ? `${COLLECT_FOR_AGENT}: ${c.what.trim()}` : c.what.trim(),
    qty: "1.00",
    amount: c.amount.toFixed(2),
    currency: c.currency,
    invoice: c.type === "revenue",
    sortOrder,
  }));
