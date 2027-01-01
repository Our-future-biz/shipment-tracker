import type { interfaces } from "@/lib/api/client";
import type { PillTone } from "@/components/Pill";
import { toChargeCode } from "@/lib/chargeCodes";
import type { BuyingRow, SellingRow } from "./costsCalc";

// The lines on Costs Breakdown that come from the handling agent (Council Outlay 18, M1 and M6): how they are named, and a charge typed a second time. Pure.

export interface AgentTag {
  text: string;
  tone: PillTone;
  title: string;
  /** Under it, in words: how far the consignee's money is. */
  note?: string;
}

/** "Not collected yet": how far the money owed on to the agent is with the consignee. */
export function collectedWords(c: interfaces.CollectedState | undefined): Pick<AgentTag, "text" | "tone" | "note"> {
  const text = "Owed to the agent";
  if (!c) return { text, tone: "slate" };
  if (c.state === "paid") return { text, tone: "green", note: `Collected: ${c.invoiceNumber} is paid` };
  return { text, tone: "amber", note: c.state === "open" ? `Not collected yet: ${c.invoiceNumber} is not paid` : "Not invoiced to the consignee yet" };
}

export function buyTagOf(r: Pick<BuyingRow, "collectedSellingId" | "collected" | "fromAgent" | "afterInvoicing">): AgentTag | null {
  if (r.collectedSellingId) return { ...collectedWords(r.collected), title: "What the consignee pays for the agent, passed on to it: no cost of ours and not in the profit. It follows its line under Selling" };
  if (r.afterInvoicing) return { text: "After invoicing", tone: "amber", title: "The agent's charge, agreed once the customer was invoiced: the customer's invoice does not have it. It waits on Accounts Payable's Expected list until the agent's invoice is entered here, its number first. A manager can delete it while no invoice is in" };
  return r.fromAgent ? { text: "Agent's charge", tone: "indigo", title: "The agent's own charge to us, accepted by a manager. The real cost comes with the agent's invoice" } : null;
}

export function sellTagOf(r: Pick<SellingRow, "collect" | "fromAgent">): AgentTag | null {
  if (r.collect) return { text: "Collected for the agent", tone: "indigo", title: "Invoiced to the consignee on an invoice of its own and owed to the agent: no revenue of ours and not in the profit" };
  return r.fromAgent ? { text: "From agent booking", tone: "indigo", title: "Agreed with the agent when its booking was accepted. The agent sees it when you change the amount" } : null;
}

type Told = { id: string; category: string; description: string; fromAgent?: boolean };
const keyOf = (r: Told): string => {
  const code = toChargeCode(r.category);
  return !code || code === "other" ? `other ${r.description.trim().toLowerCase()}` : code;
};

/** The lines typed by hand whose charge an agent's line has already; `own`: whether a line is one that is typed at all. */
export function typedTwice(rows: readonly Told[], own: (r: Told) => boolean): ReadonlySet<string> {
  const agents = new Set(rows.filter((r) => r.fromAgent).map(keyOf));
  agents.delete("other ");
  return new Set(rows.filter((r) => !r.fromAgent && own(r) && agents.has(keyOf(r))).map((r) => r.id));
}
