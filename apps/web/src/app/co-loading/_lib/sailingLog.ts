// A sailing's Checklist and history tab and the checklist it carries (Council Outlay 14, C5 and C6):
// the customers still to tell, the hand-over note's box, and the company's lists of steps as
// Co-Loading settings edits them. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { businessDateTime } from "@/lib/date";

/** The rows not told yet: what the tick-all ticks, and what the count says is still to do. */
export const toTell = <T extends Pick<interfaces.SailingNoticeRow, "told">>(rows: readonly T[]): T[] => rows.filter((r) => r.told === null);

/**
 * How many customers are still to tell on a sailing, as the board counts them: of the shipments rolled on from it and,
 * once it has left, of those that sailed. Customers to tell's count of its own lists; the board and the sailing's header
 * take the server's count (`notTold`).
 */
export const notToldOf = (n: Pick<interfaces.SailingCustomerNotices, "hasSailed" | "sailed" | "rolled">): number =>
  (n.hasSailed ? toTell(n.sailed).length : 0) + toTell(n.rolled).length;

/**
 * What a recording says of the notices that did not reach the customers' Communication log (COL-2785); null when all did.
 * The notices themselves stand, so nothing is recorded again: the entry is written there by hand.
 */
export const notLoggedWords = (jobNumbers: readonly string[] | undefined): string | null =>
  jobNumbers?.length ? `${jobNumbers.join(", ")}: recorded as told, but not written to the customer's Communication log. Write it there yourself.` : null;

/**
 * What a recording says of the ticked shipments: how many customers it recorded as told (`done`), and how many were told
 * already, where nothing new is recorded (`already`); each null when there is none. `recorded` is the server's count.
 */
export function recordedWords(ticked: number, recorded: number): { done: string | null; already: string | null } {
  const rest = ticked - recorded;
  return {
    done: recorded > 0 ? (recorded === 1 ? "Recorded: 1 customer told" : `Recorded: ${recorded} customers told`) : null,
    already: rest > 0 ? `${rest === 1 ? "1 customer was" : `${rest} customers were`} told already: nothing new was recorded for ${rest === 1 ? "that shipment" : "those shipments"}.` : null,
  };
}

/** The ticked shipments whose customers were told that the cargo sailed already: who told them and when, said before it is recorded again; null when none was. */
export function toldAgainWords(rows: readonly interfaces.SailingNoticeRow[], ticked: readonly string[]): string | null {
  const told = rows.filter((r) => r.told !== null && ticked.includes(r.shipmentId));
  if (told.length === 0) return null;
  return `Told already: ${told.map((r) => `${r.jobNumber || "a shipment with no number yet"} (${r.told!.byName || "somebody"}, ${businessDateTime(r.told!.at)})`).join(", ")}. Click Record again if you told ${told.length === 1 ? "that customer" : "those customers"} once more.`;
}

/** What the list shows of the ticked shipments, sent with a recording: one told or moved on since then is refused by the server. */
export const seenOf = (rows: readonly interfaces.SailingNoticeRow[], ticked: readonly string[]): { shipmentId: string; toldAt?: string; movedAt?: string }[] =>
  rows.filter((r) => ticked.includes(r.shipmentId)).map((r) => ({ shipmentId: r.shipmentId, toldAt: r.told?.at, movedAt: r.movedAt }));

/**
 * What taking these shipments off a sailing that has left warns of: the ones whose customer is recorded as told that the
 * cargo sailed (Customers to tell). Null when none was, or while the notices are not read. A warning only.
 */
export function sailedToldWords(notices: Pick<interfaces.SailingCustomerNotices, "sailed"> | null, shipmentIds: readonly string[]): string | null {
  const told = (notices?.sailed ?? []).filter((r) => r.told !== null && shipmentIds.includes(r.shipmentId));
  if (told.length === 0) return null;
  const one = told.length === 1;
  return `${told.map((r) => r.jobNumber).join(", ")}: the ${one ? "customer was" : "customers were"} already told that ${one ? "it" : "they"} sailed on this sailing. Tell them if ${one ? "it" : "they"} did not.`;
}

/** How much of the checklist is done, "2 of 6": a step no longer on the company's list still shows with its tick, but is not counted. */
export function checklistCount(checklist: readonly Pick<interfaces.SailingLog["checklist"][number], "doneAt" | "offList">[]): string {
  const steps = checklist.filter((i) => !i.offList);
  return `${steps.filter((i) => i.doneAt).length} of ${steps.length}`;
}

/**
 * Whether the ticks and the note can be changed, by the sailing's service, and why not (`hint`, "" when they can): not
 * on a closed one, nor before it is read - which is not "closed", and is said as what it is.
 */
export function logEditing(service: { closedAt?: string | null } | null, loading: boolean): { readOnly: boolean; hint: string } {
  if (service?.closedAt) return { readOnly: true, hint: "The service is closed: nothing changes until a manager reopens it." };
  if (service) return { readOnly: false, hint: "" };
  return { readOnly: true, hint: loading ? "Reading the sailing's service…" : "The sailing's service could not be read, so nothing can be changed here yet." };
}

export type ChecklistDirection = "import" | "export";

/** The two lists of checklist steps as their boxes hold them: one step per line. */
export type ChecklistTexts = Record<ChecklistDirection, string>;

/** The stored lists as the boxes show them; empty before they are read. */
export const checklistTexts = (s: { checklistImport: string[]; checklistExport: string[] } | null | undefined): ChecklistTexts => ({
  import: (s?.checklistImport ?? []).join("\n"),
  export: (s?.checklistExport ?? []).join("\n"),
});

/** The hand-over note's box: what is typed in it, and the stored note it started from. */
export interface NoteEditor {
  text: string;
  startedFrom: string;
}

/**
 * The box when the stored note is read (again): it follows the stored note while nothing else is
 * typed in it - or once it says the same, as after one's own save. Anything else typed is kept: a
 * colleague's note read meanwhile never wipes it.
 */
export function noteEditorOnRead(now: NoteEditor, stored: string): NoteEditor {
  return now.text === now.startedFrom || now.text.trim() === stored ? { text: stored, startedFrom: stored } : now;
}

/**
 * What Save sends: the note, and the note the box started from as `expected`, so a note a colleague
 * changed meanwhile is refused by the server (naming who) instead of written over unseen.
 */
export const noteRequest = (e: NoteEditor): { note: string; expected: string } => ({ note: e.text.trim(), expected: e.startedFrom });

/** Something typed in the box is not saved yet: leaving the tab or the page asks first. */
export const noteUnsaved = (e: NoteEditor, stored: string): boolean => e.text !== e.startedFrom && e.text.trim() !== stored;

/** A colleague's note was stored since the box started from another, and the box says something else: theirs is shown beside it. */
export const noteChangedMeanwhile = (e: NoteEditor, stored: string): boolean => e.startedFrom !== stored && e.text.trim() !== stored;
