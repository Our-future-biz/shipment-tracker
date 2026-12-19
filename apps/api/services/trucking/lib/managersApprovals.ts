import type { TruckingApprovalNote, TruckingApprovalQueue, TruckingApprovalRow, TruckingManagersApprovals } from "../interfaces/managers.interfaces";
import type { TruckingEventAnswer } from "../schemas/truckingEvent.schema";

// Trucking → Managers, the Approvals tab (Council Outlay 16, step 4): who may answer what waits, and how urgent it
// is. Pure. Whether somebody may answer is asked of the refusal of the action itself (`refusalFor`), so the page and
// the server never disagree, and the same question put to every manager at work says when nobody can (D17).

export const APPROVAL_QUEUES: readonly TruckingApprovalQueue[] = ["margin", "notice", "invoice", "haulier", "buyPrice", "cover", "exception", "charges"];

/** How long an answer stays on the page and in the bell of the one it is for, as Sales' Company approval. */
export const ANSWERED_SHOWN_DAYS = 30;

export interface Answerer {
  userId: string;
  role: string;
}

/** What waits, before it is known who reads it. */
export interface WaitingItem extends Omit<TruckingApprovalRow, "state" | "why" | "nobodyHere" | "act"> {
  act?: TruckingApprovalRow["act"];
  /** Why this manager may not answer it, or null: the action's own refusal. Left out: any manager may. */
  refusalFor?: (person: Answerer) => string | null;
  /** What has to come first (papers missing): nobody can answer it yet. */
  first?: string | null;
  /** Decided already, only not closed */
  decided?: boolean;
}

/** `present`: the managers at work today; null when they could not be read, and then nobody is said to be missing. */
export function approvalRow({ refusalFor, first, decided, act, ...item }: WaitingItem, reader: Answerer, present: readonly Answerer[] | null): TruckingApprovalRow {
  const base = { ...item, act: null, nobodyHere: false, why: "" };
  if (decided) return { ...base, state: "decided" };
  if (first) return { ...base, state: "waitsFirst", why: first };
  const refusal = refusalFor?.(reader) ?? null;
  if (!refusal) return { ...base, state: "yours", act: act ?? null };
  const nobodyHere = !!present && present.every((p) => refusalFor!(p) !== null);
  return { ...base, state: "another", why: refusal, nobodyHere, level: nobodyHere ? "urgent" : item.level };
}

const LEVEL_ORDER = { urgent: 0, attention: 1 } as const;
const rank = (r: TruckingApprovalRow) => (r.state === "decided" ? 4 : r.state === "waitsFirst" ? 3 : r.level ? LEVEL_ORDER[r.level] : 2);

/** The most urgent first, then what waits longest; what nobody can answer yet, and what is decided, last. */
export const sortedRows = (rows: readonly TruckingApprovalRow[]): TruckingApprovalRow[] =>
  [...rows].sort((a, b) => rank(a) - rank(b) || (a.since ?? "~").localeCompare(b.since ?? "~") || a.ref.localeCompare(b.ref));

/** What the tab's badge and the bell count. */
export function approvalCounts(queues: TruckingManagersApprovals["queues"]): { waiting: number; yours: number } {
  const rows = APPROVAL_QUEUES.flatMap((q) => queues[q] ?? []);
  const yours = rows.filter((r) => r.state === "yours").length;
  return { yours, waiting: yours + rows.filter((r) => r.state === "another").length };
}

/** A note counts for what waits now: one written before the last answer belongs to that one. */
export function noteFor(note: TruckingApprovalNote | undefined, answeredAt: string | null | undefined): TruckingApprovalNote | null {
  if (!note?.text) return null;
  return answeredAt && note.at <= answeredAt ? null : note;
}

/** Whom an answer is for: each once, never the one who gave it. */
export const tellOf = (ids: readonly (string | null | undefined)[], answeredBy: string): string[] => [...new Set(ids.filter((id): id is string => !!id && id !== answeredBy))];

/** The answer kept with the event of a decision: the bell of those it is for, and the page's Answered list, read it. */
export const answerOf = (title: string, href: string, ids: readonly (string | null | undefined)[], answeredBy: string): TruckingEventAnswer => ({ title, href, to: tellOf(ids, answeredBy) });
