import { AGENT_ROLE } from "../../../lib/agentRole";
import type { AgentHoldReason, ShortReason } from "../interfaces/interfaces";
import { SAILING_STAGE_LABEL, isSailingStage } from "./coLoadingSailing";
import { canManageServices } from "./coLoadingService";

// What we and a handling agent tell each other (Council Outlay 18, step 4): the one record of who did what, read by both
// sides (schemas/coLoadingAgentAct), our note to the agent, why its cargo waits, and why cargo was left behind. Pure.

/** What a line of the record is about. */
export const ACT_KINDS = [
  // The agent's, on an import service at once and on an export one waiting for our answer.
  "put", "out", "moved", "marked", "closed", "received", "hold", "booked", "proposed", "details", "correction", "change", "charge", "file", "unwritten", "limit",
  // Ours.
  "confirmed", "taken_back", "answered", "accepted", "note", "stage", "dates", "reminded", "shown",
] as const;
export type ActKind = (typeof ACT_KINDS)[number];
/** What our answer to something the agent asked is kept as. */
export const ANSWERED: ActKind = "answered";

/** Of the agent's acts, those the bell says elsewhere already, as what waits for us: kept in the record only. */
export const NOT_IN_BELL: readonly ActKind[] = ["booked", "proposed", "change", "charge", "file"];

/** Who of us reads the agent's own pages without the amounts of its charges for the box: box costs are for managers, as on the sailing. */
export const boxMoneyHidden = (role: string): boolean => role !== AGENT_ROLE && !canManageServices(role);
/** An act as the agent reads it. Our answer to its charge for the box (ANSWERED, of no shipment) names the amount: our own people who may not read it get our words, which do not. */
export const agentWords = (a: { did: string; shipmentIds: readonly string[]; text: string; agentText: string }, reader?: { role: string }): string =>
  reader && boxMoneyHidden(reader.role) && a.did === ANSWERED && a.shipmentIds.length === 0 ? a.text : a.agentText;

/** How long our acts stay in the agent's news, unless they are taken off. */
export const NEWS_SHOWN_DAYS = 30;
export const NOTE_MAX = 300;
export const COORDINATORS_MAX = 10;

export const SHORT_REASONS: Record<ShortReason, string> = { no_space: "No space", not_ready: "Cargo not ready", customs: "Customs", documents: "Documents missing", damaged: "Damaged", other: "Other" };
export const HOLD_REASONS: Record<AgentHoldReason, string> = { shipper: "Shipper not reachable", not_ready: "Cargo not ready", customs: "Customs", documents: "Documents missing", damaged: "Damaged", other: "Other" };
/** The reasons that end when the cargo comes to the agent's warehouse. */
export const HOLDS_UNTIL_RECEIVED: readonly AgentHoldReason[] = ["shipper", "not_ready"];

const isReason = <T extends string>(labels: Record<T, string>, v: unknown): v is T => typeof v === "string" && Object.hasOwn(labels, v);
export const isShortReason = (v: unknown): v is ShortReason => isReason(SHORT_REASONS, v);
export const isHoldReason = (v: unknown): v is AgentHoldReason => isReason(HOLD_REASONS, v);

const tooLong = (note: string) => (note.trim().length > NOTE_MAX ? `Keep it to ${NOTE_MAX} characters.` : null);

/** Why a reason of a short list cannot be saved, or null: one is picked, and "Other" is said in words. */
function reasonProblem<T extends string>(labels: Record<T, string>, reason: string, note: string, ask: string): string | null {
  if (!isReason(labels, reason)) return ask;
  if (reason === "other" && !note.trim()) return "Say in a few words what the other reason is.";
  return tooLong(note);
}
export const shortReasonProblem = (reason: string, note: string): string | null => reasonProblem(SHORT_REASONS, reason, note, "Say why the cargo was left behind: pick the reason.");
export const holdReasonProblem = (reason: string, note: string): string | null => reasonProblem(HOLD_REASONS, reason, note, "Say why the cargo waits: pick the reason.");
export const noteProblem = (note: string): string | null => tooLong(note);

const inWords = <T extends string>(labels: Record<T, string>, reason: string, note: string): string => {
  const text = note.trim();
  if (!isReason(labels, reason)) return text;
  return reason === "other" && text ? text : [labels[reason], text].filter(Boolean).join(": ");
};
/** "No space: the last 3 pallets"; "" with no reason. */
export const shortReasonWords = (reason: string, note: string): string => inWords(SHORT_REASONS, reason, note);
export const holdReasonWords = (reason: string, note: string): string => inWords(HOLD_REASONS, reason, note);

/** Why "loaded n of m colli" cannot be said, or null. `colli`: what each of the shipments marked has. */
export function loadedColliProblem(state: string, loaded: number, colli: readonly number[]): string | null {
  if (state !== "loaded" || colli.length !== 1) return "Only one shipment marked Loaded can be loaded in part.";
  const [all] = colli as [number];
  if (all < 2) return "This shipment does not say how many colli it has: it can't be marked as loaded in part.";
  return Number.isInteger(loaded) && loaded >= 1 && loaded < all ? null : `Give how many of its ${all} colli were loaded: from 1 to ${all - 1}.`;
}
export const loadedColliWords = (loaded: number, colli: number): string => `${loaded} of ${colli} colli`;

/** What stands beside a shipment's mark: why it was left behind, or that not all of it was loaded; "" for neither. `colli`: what it has now. */
export const loadNoteOf = (s: { loadState?: string | null; shortReason?: string | null; shortNote?: string | null; loadedColli?: number | null }, colli: number): string =>
  s.loadState === "short_shipped" ? shortReasonWords(s.shortReason ?? "", s.shortNote ?? "") : s.loadState === "loaded" && s.loadedColli ? loadedColliWords(s.loadedColli, colli) : "";

/** Job numbers as a line shows them, in their order: from the sixth on, only how many more. */
export const jobsWords = (jobs: readonly string[]): string => [...jobs].sort().slice(0, 5).map((j) => j || "(no number yet)").join(", ") + (jobs.length > 5 ? ` and ${jobs.length - 5} more` : "");

const MARKS: Record<string, string> = { loaded: "marked Loaded", short_shipped: "marked Short-shipped" };
/** "A, B marked Short-shipped: No space". Any other mark takes these two back. */
export const markWords = (state: string, jobs: string, said = ""): string => `${jobs} ${MARKS[state] ?? "marked not loaded"}${said ? `: ${said}` : ""}`;

/** A line's words, with what is added to them each a sentence, cut to what the record keeps. */
export const sentences = (...parts: readonly string[]): string => parts.map((p) => p.trim().replace(/\.$/, "")).filter(Boolean).join(". ").slice(0, 2000);

const day = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "none");

interface SailingFacts {
  vessel: string;
  voyage: string;
  cutoffDate: string | null;
  cutoffTime?: string;
  docsCutoffDate?: string | null;
  docsCutoffTime?: string;
  departureDate: string | null;
}
const dayHour = (d: string | null | undefined, time = "") => [day(d ?? null), d ? time : ""].filter(Boolean).join(" ");
/** What the agent plans by that changed on a sailing: "Cut-off 05.01.2027 → 07.01.2027"; "" when nothing of it did. */
export function datesChangedWords(was: SailingFacts, now: SailingFacts): string {
  const name = (s: SailingFacts) => [s.vessel, s.voyage].filter(Boolean).join(" ");
  const changed = (what: string, before: string, after: string) => (before === after ? "" : `${what} ${before} → ${after}`);
  const parts = [
    name(was) === name(now) ? "" : `sailing ${name(was)} → ${name(now)}`,
    changed("cut-off", dayHour(was.cutoffDate, was.cutoffTime), dayHour(now.cutoffDate, now.cutoffTime)),
    changed("documents cut-off", dayHour(was.docsCutoffDate, was.docsCutoffTime), dayHour(now.docsCutoffDate, now.docsCutoffTime)),
    was.departureDate === now.departureDate ? "" : `departure ${day(was.departureDate)} → ${day(now.departureDate)}`,
  ].filter(Boolean);
  const words = parts.join(", ");
  return words && words[0]!.toUpperCase() + words.slice(1);
}

/** The box's new stage: "Closed for cargo", "Departed on 05.01.2027". */
export function stageWords(stage: string, departureDate: string | null): string {
  const label = isSailingStage(stage) ? SAILING_STAGE_LABEL[stage] : stage;
  return stage === "departed" && departureDate ? `${label} on ${day(departureDate)}` : stage === "open" ? "Open for cargo again" : label;
}

/** Why these people cannot be the service's coordinators, or null: users of the company who work in the app itself. */
export function coordinatorsProblem(ids: readonly string[], users: readonly { id: string; role: string }[]): string | null {
  if (ids.length > COORDINATORS_MAX) return `Name at most ${COORDINATORS_MAX} coordinators.`;
  const fit = new Set(users.filter((u) => u.role !== "warehouse").map((u) => u.id));
  return ids.every((id) => fit.has(id)) ? null : "A coordinator must be a user of your company: one of these is not any more. Open the dialog again.";
}
