// A Co-Loading sailing's checklist, hand-over note and history (Council Outlay 14, C5): the
// steps a box goes through, ticked with who and when; a free note for whoever takes the box over;
// and one list of everything that happened to the sailing. Pure.

import { loadStateChangeWords } from "./coLoadingLoadState";
import { SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft } from "./coLoadingSailing";

/** The steps a company's checklist starts with, until a manager sets its own (D12). */
export const DEFAULT_CHECKLIST = ["Booking confirmed", "Load list sent", "Pre-alert", "B/L received", "Arrival notice", "Devanning booked"] as const;
export const CHECK_STEP_MAX = 60;
export const CHECKLIST_MAX = 15;
export const SAILING_NOTE_MAX = 2000;

export type ChecklistDirection = "import" | "export";
export const isChecklistDirection = (d: unknown): d is ChecklistDirection => d === "import" || d === "export";

/** A checklist as a manager types it, made ready to keep: each step trimmed, none empty, none twice. */
export function cleanChecklist(steps: unknown): { steps: string[] } | { error: string } {
  if (!Array.isArray(steps) || steps.some((s) => typeof s !== "string")) return { error: "Give the steps of the checklist." };
  const cleaned = (steps as string[]).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (cleaned.length === 0) return { error: "A checklist needs at least one step." };
  if (cleaned.length > CHECKLIST_MAX) return { error: `A checklist takes at most ${CHECKLIST_MAX} steps.` };
  const long = cleaned.find((s) => s.length > CHECK_STEP_MAX);
  if (long) return { error: `Keep each step to ${CHECK_STEP_MAX} characters: "${long.slice(0, 30)}…" is longer.` };
  const seen = new Set<string>();
  for (const s of cleaned) {
    if (seen.has(s.toLowerCase())) return { error: `"${s}" is on the list twice.` };
    seen.add(s.toLowerCase());
  }
  return { steps: cleaned };
}

/** The steps of a service's sailings: the company's own list for its direction, else the starting one. */
export function checklistFor(setting: { checklistImport?: string[] | null; checklistExport?: string[] | null } | null, direction: string): string[] {
  const own = direction === "export" ? setting?.checklistExport : setting?.checklistImport;
  return own && own.length > 0 ? own : [...DEFAULT_CHECKLIST];
}

export interface ChecklistItem {
  step: string;
  /** Who ticked it and when (ISO); null while it is not ticked. */
  doneByName: string | null;
  doneAt: string | null;
  /** Ticked on this sailing, but no longer a step of the company's list: shown until it is unticked. */
  offList?: true;
  /** When it is due, and that its day has passed unticked (Council Outlay 19, K13; lib/coLoadingChecklistDue). */
  due?: { words: string; day: string | null };
  overdue?: true;
}

/** A sailing's checklist: the list's steps in order, each with its tick, then the ticks of steps the list no longer has. */
export function checklistOf(steps: readonly string[], ticks: readonly { step: string; doneByName: string; doneAt: Date }[]): ChecklistItem[] {
  const tickOf = (step: string) => ticks.find((t) => t.step.toLowerCase() === step.toLowerCase());
  const onList = steps.map((step): ChecklistItem => {
    const tick = tickOf(step);
    return { step, doneByName: tick ? tick.doneByName : null, doneAt: tick ? tick.doneAt.toISOString() : null };
  });
  const off = ticks
    .filter((t) => !steps.some((s) => s.toLowerCase() === t.step.toLowerCase()))
    .map((t): ChecklistItem => ({ step: t.step, doneByName: t.doneByName, doneAt: t.doneAt.toISOString(), offList: true }));
  return [...onList, ...off];
}

/** Why this step cannot be ticked or unticked, or null: a step to tick must be on the list; any ticked one may be unticked. */
export function tickRefusal(step: string, done: boolean, list: readonly ChecklistItem[]): string | null {
  const item = list.find((i) => i.step.toLowerCase() === step.trim().toLowerCase());
  if (!item) return "This step is not on the sailing's checklist.";
  if (done && item.offList) return "This step is no longer on the checklist: it can only be unticked.";
  return null;
}

export interface SailingHistoryEntry {
  /** When it happened, ISO. */
  at: string;
  /** Who did it, as named then; "" when not known. */
  by: string;
  kind: "created" | "changed" | "stage" | "note" | "check" | "linked" | "removed" | "moved";
  text: string;
}

const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : d);
const FACT_LABEL: Record<string, string> = { vessel: "Vessel", voyage: "Voyage", pol: "Port of Loading", pod: "Port of Discharge", hub: "HUB", container_type: "Container type" };

/** A kept change of the sailing itself, in words; null for one that is not the sailing's own (a box cost: money, shown on Earnings only). */
export function changeEntry(c: { containerNo: number; kind: string; oldAmount: string | number | null; newAmount: string | number | null; oldNote: string; newNote: string; reason?: string; changedByName: string; changedAt: Date }): SailingHistoryEntry | null {
  if (c.containerNo !== 0) return null;
  const base = { at: c.changedAt.toISOString(), by: c.changedByName };
  const words = (v: string) => v || "none";
  if (c.kind === "stage") return { ...base, kind: "stage", text: `Stage: ${words(c.oldNote)} → ${words(c.newNote)}` };
  if (c.kind === "cancelled") return { ...base, kind: "stage", text: `Sailing cancelled: ${c.newNote}` };
  // Where the rest of a shipment loaded in part went (lib/coLoadingRest restWords): the sentence is kept whole.
  if (c.kind === "rest") return { ...base, kind: "changed", text: c.newNote };
  if (c.kind === "note") return { ...base, kind: "note", text: c.newNote ? (c.oldNote ? "Hand-over note changed" : "Hand-over note written") : "Hand-over note cleared" };
  if (c.kind === "check") return { ...base, kind: "check", text: c.newNote ? `Ticked: ${c.newNote}` : `Unticked: ${c.oldNote}` };
  if (c.kind === "master_job") return { ...base, kind: "changed", text: `Master Job: ${words(c.oldNote)} → ${words(c.newNote)}` };
  if (c.kind === "load_state") return { ...base, kind: "changed", text: loadStateChangeWords(c.newNote, Number(c.newAmount ?? 0), c.reason) };
  // The parties' screening as the box left (lib/coLoadingScreening screeningProof).
  if (c.kind === "screening") return { ...base, kind: "changed", text: `Sanctions screening as the box left: ${c.reason ?? ""}` };
  // A handling agent's booking in the portal (lib/coLoadingBooking bookingWords): the sentence is kept whole.
  if (c.kind === "agent_booking") return { ...base, kind: "changed", text: c.newNote };
  if (c.kind === "containers") return { ...base, kind: "changed", text: `Number of containers: ${Number(c.oldAmount ?? 0)} → ${Number(c.newAmount ?? 0)}` };
  if (c.kind === "departure") return { ...base, kind: "changed", text: `Departure date: ${c.oldNote ? day(c.oldNote) : "none"} → ${c.newNote ? day(c.newNote) : "none"}` };
  // "2026-12-20 14:00": the day, and its hour where it has one (lib/coLoadingSailing cutoffStamp).
  const stamp = (note: string) => (note ? [day(note.slice(0, 10)), note.slice(11)].filter(Boolean).join(" ") : "none");
  if (c.kind === "cutoff" || c.kind === "docs_cutoff") return { ...base, kind: "changed", text: `${c.kind === "cutoff" ? "Cut-off" : "Documents cut-off"}: ${stamp(c.oldNote)} → ${stamp(c.newNote)}` };
  const fact = FACT_LABEL[c.kind];
  return fact ? { ...base, kind: "changed", text: `${fact}: ${words(c.oldNote)} → ${words(c.newNote)}` } : null;
}

export interface HistoryLink {
  jobNumber: string;
  linkedAt: Date;
  linkedByName: string;
  linkedNote: string;
  /** Null while the shipment is still on the sailing. */
  removedAt: Date | null;
  removedByName: string;
  /** "removed", "moved", "cancelled" or "shipment_deleted"; "" for one taken off before this was kept. */
  removedReason: string;
  removedNote: string;
  /** Where a moved shipment went: "WEEK 52"; "" when not known. */
  movedTo: string;
}

/** What a link tells the history: that the shipment came on - `afterLeaving`: the sailing had left by then - and, once it left, how. */
export function linkEntries(l: HistoryLink, afterLeaving = false): SailingHistoryEntry[] {
  const job = l.jobNumber || "A shipment";
  const entries: SailingHistoryEntry[] = [
    { at: l.linkedAt.toISOString(), by: l.linkedByName, kind: "linked", text: l.linkedNote ? `${job} linked after the sailing ${afterLeaving ? "had left" : "was closed for cargo or past its cut-off"}: ${l.linkedNote}` : `${job} linked` },
  ];
  if (!l.removedAt) return entries;
  const base = { at: l.removedAt.toISOString(), by: l.removedByName };
  if (l.removedReason === "moved") entries.push({ ...base, kind: "moved", text: `${job} moved to ${l.movedTo || "another sailing"}${l.removedNote ? `: ${l.removedNote}` : ""}` });
  else if (l.removedReason === "cancelled") entries.push({ ...base, kind: "removed", text: `${job} taken off: the sailing was cancelled` });
  else if (l.removedReason === "shipment_deleted") entries.push({ ...base, kind: "removed", text: `${job} left the sailing: the shipment was deleted` });
  else entries.push({ ...base, kind: "removed", text: `${job} removed from the sailing${l.removedNote ? `: ${l.removedNote}` : ""}` });
  return entries;
}

/** The most entries a history shows. */
export const HISTORY_MAX = 300;

const LEFT_STAGES = SAILING_STAGES.filter(stageHasLeft).map((s) => SAILING_STAGE_LABEL[s]);

/** Whether the sailing had left at that moment, by the last kept change of its stage until then. */
function hadLeftAt(at: Date, changes: readonly Parameters<typeof changeEntry>[0][]): boolean {
  let last: Parameters<typeof changeEntry>[0] | null = null;
  for (const c of changes) if (c.kind === "stage" && c.changedAt <= at && (!last || c.changedAt > last.changedAt)) last = c;
  return last !== null && LEFT_STAGES.some((label) => last.newNote.startsWith(label));
}

/** The rows of one save carry the same time: in this order then, the stage with what it brought first, whatever else after it. */
const SAME_TIME = ["stage", "departure", "cutoff", "docs_cutoff", "load_state", "screening", "vessel", "voyage", "pol", "pod", "hub", "container_type", "containers", "master_job"];
const placeOf = (kind: string) => (SAME_TIME.includes(kind) ? SAME_TIME.indexOf(kind) : SAME_TIME.length);

/** A sailing's history, the latest first: its making, every kept change of it, and every shipment that came on or left. */
export function sailingHistory(
  sailing: { createdAt: Date; createdByName: string },
  changes: readonly Parameters<typeof changeEntry>[0][],
  links: readonly HistoryLink[],
): SailingHistoryEntry[] {
  const rows: { entry: SailingHistoryEntry; place: number }[] = [
    ...changes.flatMap((c) => {
      const entry = changeEntry(c);
      return entry ? [{ entry, place: placeOf(c.kind) }] : [];
    }),
    ...links.flatMap((l) => linkEntries(l, hadLeftAt(l.linkedAt, changes))).map((entry) => ({ entry, place: SAME_TIME.length })),
    { entry: { at: sailing.createdAt.toISOString(), by: sailing.createdByName, kind: "created", text: "Sailing created" }, place: SAME_TIME.length + 1 },
  ];
  return rows
    .sort((a, b) => b.entry.at.localeCompare(a.entry.at) || a.place - b.place || a.entry.text.localeCompare(b.entry.text))
    .slice(0, HISTORY_MAX)
    .map((r) => r.entry);
}
