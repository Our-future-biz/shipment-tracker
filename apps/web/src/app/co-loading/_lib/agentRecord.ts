// What we and a handling agent tell each other (Council Outlay 18, step 4): why cargo was left behind, why it waits, and how
// many of its colli were loaded. Pure. The server holds the same lists and judges again (api lib/coLoadingAgentRecord).

import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { measuredText } from "./agentCargo";

export const NOTE_MAX = 300;
export const SHORT_REASONS = { no_space: "No space", not_ready: "Cargo not ready", customs: "Customs", documents: "Documents missing", damaged: "Damaged", other: "Other" } as const;
export const HOLD_REASONS = { shipper: "Shipper not reachable", not_ready: "Cargo not ready", customs: "Customs", documents: "Documents missing", damaged: "Damaged", other: "Other" } as const;

/** What is said with a reason of a list: which one, and in words. */
export interface Said {
  reason: string;
  note: string;
}
export const NOTHING_SAID: Said = { reason: "", note: "" };

export const reasonOptions = (reasons: Readonly<Record<string, string>>): { value: string; label: string }[] => Object.entries(reasons).map(([value, label]) => ({ value, label }));

/** What is missing before it can be saved, or null. */
export const reasonMissing = ({ reason, note }: Said): string | null => (!reason ? "Pick the reason." : reason === "other" && !note.trim() ? "Say in a few words what the other reason is." : null);

/** "Shipper not reachable: called twice"; what "Other" is, in its own words. */
export function holdWords(hold: { reason: string; note: string }): string {
  const label = (HOLD_REASONS as Readonly<Record<string, string>>)[hold.reason] ?? "";
  return hold.reason === "other" && hold.note ? hold.note : [label, hold.note].filter(Boolean).join(": ");
}

/** What stands beside a shipment of the agent's queue, for either side: why it waits, what is damaged and was measured, why it was left behind and our note. */
export function queueNotes(s: Pick<AgentQueueShipment, "ourNote" | "hold" | "loadNote" | "damage" | "measured" | "colli" | "weightKg" | "volumeCbm">, day: (iso: string) => string): { key: string; tone: "amber" | "plain"; text: string }[] {
  return [
    ...(s.hold ? [{ key: "hold", tone: "amber" as const, text: `On hold since ${day(s.hold.at)}: ${holdWords(s.hold)}` }] : []),
    ...(s.damage ? [{ key: "damage", tone: "amber" as const, text: `Damage: ${s.damage}` }] : []),
    ...(s.measured ? [{ key: "measured", tone: s.measured.toAccept ? ("amber" as const) : ("plain" as const), text: measuredText(s) }] : []),
    ...(s.loadNote ? [{ key: "load", tone: "plain" as const, text: s.loadNote }] : []),
    ...(s.ourNote ? [{ key: "note", tone: "plain" as const, text: `Our note: ${s.ourNote}` }] : []),
  ];
}

/** Whether a shipment can be said to be loaded in part: it says how many colli it has, and has more than one. */
export const canLoadPart = (colli: number): boolean => colli > 1;
/** What is wrong with "n of its colli were loaded", or null. */
export const partMissing = (loaded: number | null, colli: number): string | null => (loaded !== null && Number.isInteger(loaded) && loaded >= 1 && loaded < colli ? null : `Give a number from 1 to ${colli - 1}.`);

/** Who did a line of the record, as this side reads it. */
export const recordBy = (line: { side: "agent" | "ours"; byName: string }, toAgent: boolean): string => (line.side === "ours" ? line.byName || (toAgent ? "We" : "Our side") : line.byName || "The agent");
