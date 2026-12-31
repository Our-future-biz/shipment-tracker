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
export type AgentLinesPlan = { outcome: Exclude<AgentLinesOutcome, "written"> } | { outcome: "written"; update: { id: string; amount: string }[]; remove: string[]; add: AgentChargeInput[] };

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
  const update: { id: string; amount: string }[] = [];
  const remove: string[] = [];
  for (const c of gone) {
    const [made] = agentChargeLines([c]);
    const at = free.findIndex((l) => l.description === made!.description && l.currency === c.currency && Number(l.amount) === c.amount && Number(l.qty) === 1);
    if (at < 0) return { outcome: "by_hand" };
    const [line] = free.splice(at, 1);
    const next = add.findIndex((a) => a.type === c.type && a.what === c.what && a.currency === c.currency);
    if (next < 0) remove.push(line!.id);
    else update.push({ id: line!.id, amount: add.splice(next, 1)[0]!.amount.toFixed(2) });
  }
  return { outcome: "written", update, remove, add };
}
