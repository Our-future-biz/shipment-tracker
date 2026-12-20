import { businessDay } from "../../../lib/businessDate";
import { addWorkingDays } from "../../../lib/workingDays";
import type { TruckingApprovalNote, TruckingApprovalQueue, TruckingApprovalRow, TruckingManagersApprovals } from "../interfaces/managers.interfaces";
import type { TruckingEventAnswer } from "../schemas/truckingEvent.schema";
import { INVOICE_DUE_WORKING_DAYS, INVOICE_WAITS_WORKING_DAYS } from "./managersLimits";

// Trucking → Managers, the Approvals tab (Council Outlay 16, step 4): who may answer what waits, and how urgent it
// is. Pure. Whether somebody may answer is asked of the refusal of the action itself (`refusalFor`), so the page and
// the server never disagree, and the same question put to every manager at work says when nobody can (D17).

export const APPROVAL_QUEUES: readonly TruckingApprovalQueue[] = ["margin", "notice", "invoice", "haulier", "buyPrice", "cover", "exception", "charges"];

/** Whether `n` working days have passed since that day: the n-th one counts as passed. */
export const waitedWorkingDays = (since: string, n: number, today: string, holidays: readonly string[]): boolean => addWorkingDays(since, n, holidays) <= today;

/**
 * How urgent a haulier invoice (or credit note) waiting for approval is: the one rule of the Approvals tab, the Money
 * tab and Shipments → Managers → Money. A credit note has nothing to pay, so its due date does not press.
 */
export function invoiceApprovalLevel(i: { kind: string; dueDate: string | null; createdAt: string }, today: string, holidays: readonly string[]): "urgent" | "attention" | null {
  if (i.kind === "INVOICE" && i.dueDate && i.dueDate <= addWorkingDays(today, INVOICE_DUE_WORKING_DAYS, holidays)) return "urgent";
  return waitedWorkingDays(businessDay(new Date(i.createdAt)), INVOICE_WAITS_WORKING_DAYS, today, holidays) ? "attention" : null;
}

/** What a manager is asked to decide on an invoice: what holds it, else how far it is from the expected cost. */
export const invoiceAsks = (i: { holdReasons: readonly string[]; difference: number; currency: string }): string =>
  i.holdReasons.length ? i.holdReasons.join("; ") : `${Math.abs(i.difference).toLocaleString("en-GB")} ${i.currency} ${i.difference < 0 ? "below" : "above"} the expected cost`;

export interface Answerer {
  userId: string;
  role: string;
}

/** What waits, before it is known who reads it. */
export interface WaitingItem extends Omit<TruckingApprovalRow, "state" | "why" | "nobodyHere" | "act" | "margin"> {
  margin?: TruckingApprovalRow["margin"];
  act?: TruckingApprovalRow["act"];
  /** Why this manager may not answer it, or null: the action's own refusal. Left out: any manager may. */
  refusalFor?: (person: Answerer) => string | null;
  /** What has to come first (papers missing): nobody can answer it yet. */
  first?: string | null;
  /** Decided already, only not closed */
  decided?: boolean;
}

/** `present`: the managers at work today; null when they could not be read, and then nobody is said to be missing. */
export function approvalRow({ refusalFor, first, decided, act, margin, ...item }: WaitingItem, reader: Answerer, present: readonly Answerer[] | null): TruckingApprovalRow {
  const base = { ...item, margin: margin ?? null, act: null, nobodyHere: false, why: "" };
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
export function approvalCounts(queues: TruckingManagersApprovals["queues"]): { waiting: number; yours: number; nobody: number } {
  const rows = APPROVAL_QUEUES.flatMap((q) => queues[q] ?? []);
  const yours = rows.filter((r) => r.state === "yours").length;
  return { yours, nobody: rows.filter((r) => r.nobodyHere).length, waiting: yours + rows.filter((r) => r.state === "another").length };
}

/** A note counts for what waits now: one written before the last answer belongs to that one. */
export function noteFor(note: TruckingApprovalNote | undefined, answeredAt: string | null | undefined): TruckingApprovalNote | null {
  if (!note?.text) return null;
  return answeredAt && note.at <= answeredAt ? null : note;
}

/**
 * Who wrote the note that still stands (noteFor), to be told of the answer: nobody for a note taken back (emptied) or
 * written before the last answer, which was for that one.
 */
export const noteAuthorOf = (note: { text: string; at: Date; byUserId: string | null } | null | undefined, answeredAt: string | null | undefined): string | null =>
  note && noteFor({ text: note.text, byName: "", at: note.at.toISOString() }, answeredAt) ? note.byUserId : null;

/** When a manager last answered a margin, yes or no: a note written before it was for that answer. */
export const marginAnsweredAt = (c: { marginApproval: { at: string } | null; marginRefusal?: { at: string } | null }): string | null =>
  [c.marginApproval?.at, c.marginRefusal?.at].filter((at): at is string => !!at).sort().at(-1) ?? null;

/** Whom an answer is for: each once, never the one who gave it. */
export const tellOf = (ids: readonly (string | null | undefined)[], answeredBy: string): string[] => [...new Set(ids.filter((id): id is string => !!id && id !== answeredBy))];

/**
 * The answer kept with the event of a decision: the bell of those it is for, and the page's Answered list, read it.
 * `handlers`: the job's Handled By, told too (services/jobHandler); null when they could not be read - the answer then
 * says they were not told (handlersUnread), never as if there were none.
 */
export const answerOf = (title: string, href: string, ids: readonly (string | null | undefined)[], answeredBy: string, handlers: readonly string[] | null = []): TruckingEventAnswer => ({
  title,
  href,
  to: tellOf([...ids, ...(handlers ?? [])], answeredBy),
  ...(handlers === null ? { handlersUnread: true as const } : {}),
});
