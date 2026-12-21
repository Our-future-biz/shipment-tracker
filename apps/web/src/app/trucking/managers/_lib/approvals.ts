import type { TruckingApprovalQueue, TruckingApprovalRow, TruckingManagersApprovals } from "@/hooks/useTruckingApprovals";
import type { TruckingTabUrgent } from "@/hooks/useTruckingManagersBadges";

// What Trucking → Managers → Approvals says (Council Outlay 16, step 4). What waits, who may answer it and how urgent it
// is come from the server (apps/api trucking/lib/managersApprovals); this names it.

/** The queues, in the order of the page: what is answered here first, then what stops a truck, then the rest. */
export const QUEUES: readonly { key: TruckingApprovalQueue; title: string; hint: string }[] = [
  { key: "margin", title: "Margins below the floor", hint: "The transport order waits for it. Nobody approves the margin of what they booked, planned or last priced." },
  { key: "cover", title: "Goods above the haulier's cover", hint: "The truck does not go until it is released. Opens the trip." },
  { key: "invoice", title: "Haulier invoices to approve", hint: "Four eyes: not by who entered the invoice, last changed the haulier's bank accounts, or gave up a claim on its trips. Opens the invoice." },
  { key: "haulier", title: "Hauliers to approve", hint: "Never approved, or changed since: a change for the better counts once approved, by another manager than who prepared it. Opens the haulier." },
  { key: "buyPrice", title: "Buy price rises", hint: "A haulier's new prices that go up are activated by a second manager, or rejected with a reason. Opens the comparison." },
  { key: "exception", title: "Exceptions to decide", hint: "Every open one: to decide, and decided but not closed. Opens the consignment." },
  { key: "charges", title: "Charges to record", hint: "A truck cancelled after the haulier confirmed it, or goods going back to the sender. Recorded on the trip; clear it here when there are none." },
  { key: "notice", title: "Notices to clear", hint: "Something a manager has to deal with. Clear it once it is dealt with, and say how." },
];

/** "7"; "3+" when a queue, or a part its count is made over (as the bell says it), was not read, "–" when only that is known; null for no badge. */
export function approvalsBadge({ approvals, isError }: { approvals: Pick<TruckingManagersApprovals, "queues" | "waiting" | "countsAtLeast"> | null; isError: boolean }): string | null {
  if (!approvals) return isError ? "–" : null;
  if (approvals.countsAtLeast.yours || QUEUES.some((q) => approvals.queues[q.key] === null)) return approvals.waiting ? `${approvals.waiting}+` : "–";
  return approvals.waiting ? String(approvals.waiting) : null;
}

/**
 * The URGENT rows of the Money or the Hauliers tab, as the server's badges read gives them (`tab` undefined until it is
 * in, null when that tab could not be read): "3"; "3+" when a part was not read, "–" when only that is known; null for
 * no badge.
 */
export function urgentBadge(tab: TruckingTabUrgent | null | undefined, isError: boolean): string | null {
  if (tab === undefined) return isError ? "–" : null;
  if (!tab) return "–";
  if (tab.partial) return tab.urgent ? `${tab.urgent}+` : "–";
  return tab.urgent ? String(tab.urgent) : null;
}

/** What stands beside a queue's title: how many wait, "not known" when it was not read. */
export function queueFigure(rows: readonly TruckingApprovalRow[] | null): string {
  if (!rows) return "not known";
  const waiting = rows.filter((r) => r.state === "yours" || r.state === "another").length;
  const rest = rows.length - waiting;
  return rest ? `${waiting} waiting · ${rest} more` : `${waiting} waiting`;
}

export interface StatePill {
  tone: "green" | "amber" | "red" | "slate";
  label: string;
}

export const NOBODY_HERE = "Nobody here can approve";

export function statePill(row: Pick<TruckingApprovalRow, "state" | "nobodyHere" | "act">): StatePill {
  if (row.nobodyHere) return { tone: "red", label: NOBODY_HERE };
  if (row.act?.kind === "company") return { tone: "green", label: "Company approval first" };
  if (row.state === "yours") return { tone: "green", label: "Yours to answer" };
  if (row.state === "another") return { tone: "amber", label: "Needs another manager" };
  return { tone: "slate", label: row.state === "waitsFirst" ? "Not ready yet" : "Decided, not closed" };
}

/** The answers given on this page itself (D14). */
export type AnswerKind = "margin" | "notice" | "company";

/**
 * The answer a row is given here, or null: then it opens its record. A margin is answered here only with its figures, and
 * an act this page does not know is never taken for another (a margin sent to Company approval).
 */
export function answerKindOf(row: Pick<TruckingApprovalRow, "act" | "margin">): AnswerKind | null {
  const kind: string | undefined = row.act?.kind;
  if (kind === "margin") return row.margin ? "margin" : null;
  return kind === "notice" || kind === "company" ? kind : null;
}

/** Under the pill: why not the reader; for what nobody at work may answer, what to do about it (D17). */
export const stateText = (row: Pick<TruckingApprovalRow, "why" | "nobodyHere">): string =>
  row.nobodyHere ? `${row.why}. Every manager at work today is barred: an admin makes one more user a manager, or it waits for one to come back` : row.why;
