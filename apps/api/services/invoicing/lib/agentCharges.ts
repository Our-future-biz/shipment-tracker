import { CHARGE_CODES, isChargeCode } from "../../../lib/chargeCodes";
import type { AgentLineChange, AgreedAgentCharge } from "../interfaces/interfaces";
import { qtyOrOne } from "./invoiceCalc";

// A handling agent's booking accepted onto a job (Co-Loading agent portal, 29 Dec 2026): its revenue, what the agent pays
// us, and its collectables, what we collect from the consignee for the agent. Revenue is an ordinary selling line. A
// collectable is the agent's money, not ours (Council Outlay 18, M1; owner's answer, 31 Dec 2026): its line is billed on an
// invoice of its own to the consignee and owed to the agent as a cost line of the same amount, both outside the job's
// profit - and the job is not Invoiced while it stands open. Pure.

export interface AgentChargeInput {
  type: "revenue" | "collectable";
  /** The charge picked from the list (lib/chargeCodes); left out on one typed in words only. */
  code?: string;
  what: string;
  amount: number;
  currency: string;
}

export const COLLECT_FOR_AGENT = "Collect for agent";
/** The reference of the cost a manager's acceptance of the agent's own charge made (M3). */
export const agentCostRef = (chargeId: string): string => `agent-charge:${chargeId.toLowerCase()}`;
export const agentRef = (bookingId: string): string => `agent-booking:${bookingId.toLowerCase()}`;

/** The charge code whose plain name the agent wrote ("Ocean freight" → ocean_freight), else "other": the words stay in the description. */
export function codeOfWords(what: string): string {
  const typed = what.trim().toLowerCase();
  const named = CHARGE_CODES.find((c) => !c.legacy && [c.label.toLowerCase(), c.label.replace(/\s*\(.*\)\s*$/, "").toLowerCase()].includes(typed));
  return named?.code ?? "other";
}

const agreed = (c: AgentChargeInput): AgreedAgentCharge => ({ type: c.type, what: c.what.trim(), amount: c.amount, currency: c.currency });
const codeOf = (c: AgentChargeInput): string => (c.code && isChargeCode(c.code) ? c.code : codeOfWords(c.what));

/** The words a collectable is billed with: ours ("Collect for agent") are not for the consignee. */
export const collectText = (description: string): string => (description.startsWith(`${COLLECT_FOR_AGENT}: `) ? description.slice(COLLECT_FOR_AGENT.length + 2) : description);

/** The selling lines of the charges, in their order. */
export const agentChargeLines = (charges: readonly AgentChargeInput[]) =>
  charges.map((c, sortOrder) => ({
    category: codeOf(c),
    description: c.type === "collectable" ? `${COLLECT_FOR_AGENT}: ${c.what.trim()}` : c.what.trim(),
    qty: "1.00",
    amount: c.amount.toFixed(2),
    currency: c.currency,
    invoice: true,
    collect: c.type === "collectable",
    agentCharge: agreed(c),
    sortOrder,
  }));

/** The reference of the lines a change of an accepted booking wrote or took off (Council Outlay 18, K2). */
export const agentChangeRef = (bookingId: string, changeId: string): string => `${agentRef(bookingId)}:${changeId.toLowerCase()}`;

export type AgentLinesOutcome = "written" | "same" | "invoiced" | "by_hand";
export interface AgentLine {
  id: string;
  description: string;
  qty: string;
  amount: string;
  currency: string;
}
export type AgentLinesPlan = { outcome: Exclude<AgentLinesOutcome, "written"> } | { outcome: "written"; update: { id: string; amount: string; agentCharge: AgreedAgentCharge }[]; remove: string[]; add: AgentChargeInput[] };

/** Those of `from` that `less` does not have, each counted as often as it stands there. */
function without(from: readonly AgentChargeInput[], less: readonly AgentChargeInput[]): AgentChargeInput[] {
  const left = [...less];
  return from.filter((c) => {
    const at = left.findIndex((l) => l.type === c.type && l.what === c.what && l.amount === c.amount && l.currency === c.currency);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

/**
 * What a change of the agreed charges from `was` to `now` does to the booking's live lines: only the charges that changed are
 * touched. "invoiced": one of the lines is on an open invoice. "by_hand": a line that is to change is not as the agent's
 * charge made it - one of us corrected or deleted it - so which one it is, is ours to say.
 */
export function planAgentLines(lines: readonly AgentLine[], invoiced: ReadonlySet<string>, was: readonly AgentChargeInput[], now: readonly AgentChargeInput[]): AgentLinesPlan {
  const gone = without(was, now);
  const add = without(now, was);
  if (gone.length === 0 && add.length === 0) return { outcome: "same" };
  if (lines.some((l) => invoiced.has(l.id))) return { outcome: "invoiced" };
  const free = [...lines];
  const update: { id: string; amount: string; agentCharge: AgreedAgentCharge }[] = [];
  const remove: string[] = [];
  for (const c of gone) {
    const [made] = agentChargeLines([c]);
    const at = free.findIndex((l) => l.description === made!.description && l.currency === c.currency && Number(l.amount) === c.amount && Number(l.qty) === 1);
    if (at < 0) return { outcome: "by_hand" };
    const [line] = free.splice(at, 1);
    const next = add.findIndex((a) => a.type === c.type && a.what === c.what && a.currency === c.currency);
    if (next < 0) remove.push(line!.id);
    else {
      const [to] = add.splice(next, 1);
      update.push({ id: line!.id, amount: to!.amount.toFixed(2), agentCharge: agreed(to!) });
    }
  }
  return { outcome: "written", update, remove, add };
}

type Valued = { qty: string | null; amount: string | null; currency: string };
export const lineValue = (l: Valued): number => Math.round(Number(l.amount ?? 0) * qtyOrOne(l.qty) * 100) / 100;

/** Whether one of us gave the line another amount: its value or currency changed, and not because the agent agreed to another charge. */
export function changedByUs(before: Valued & { agentCharge: AgreedAgentCharge | null }, now: Valued & { agentCharge: AgreedAgentCharge | null }): boolean {
  if (!now.agentCharge || JSON.stringify(before.agentCharge) !== JSON.stringify(now.agentCharge)) return false;
  return lineValue(before) !== lineValue(now) || before.currency !== now.currency;
}

/** What the agent agreed for a line of its booking that is another amount by now; null where it is as agreed. `now` null: the line was taken off. */
export function agentLineChange(l: Valued & { agentCharge: AgreedAgentCharge | null; agentChangedAt: Date | null; deletedAt: Date | null }): AgentLineChange | null {
  const a = l.agentCharge;
  if (!a) return null;
  const at = l.deletedAt ?? l.agentChangedAt;
  if (!at || (!l.deletedAt && lineValue(l) === a.amount && l.currency === a.currency)) return null;
  return { ...a, now: l.deletedAt ? null : lineValue(l), nowCurrency: l.currency, changedAt: at.toISOString() };
}

/** The cost line that owes a collectable on to its agent, as the collectable is now. */
export const owedOf = (l: { category: string; description: string; qty: string | null; amount: string | null; currency: string }) => ({
  category: l.category,
  description: `Collected for agent: ${collectText(l.description)}`,
  estQty: l.qty,
  estAmount: l.amount,
  estCurrency: l.currency,
});
