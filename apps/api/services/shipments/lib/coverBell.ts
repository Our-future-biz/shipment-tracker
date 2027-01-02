// The bell's "Shipments you now cover" (owner decisions, 17 Nov and 29 Dec 2026): a person made a
// shipment's Handled By or Holiday Cover by somebody else is told so, with its open to-dos if it has
// any, so they see what they now cover. Who is told and when it stops is decided here, pure, so it is unit-tested; the
// repository only narrows the rows down (the company, the person's e-mail, live shipments).

import type { CoverMasterJobNotice, CoverNotesNotice } from "../interfaces/interfaces";
import { personEmail } from "./shipmentEditRule";

/** The shipment's fields a change of which makes a person cover it, as the audit log names them. */
export const COVER_FIELDS = ["personInCharge", "holidayCover"] as const;
const ROLE: Record<(typeof COVER_FIELDS)[number], CoverNotesNotice["role"]> = { personInCharge: "Handled By", holidayCover: "Holiday Cover" };

/** How many open to-dos' titles a line shows. */
export const COVER_TITLES_SHOWN = 3;

/** A change of a shipment's Handled By or Holiday Cover to the reader, with the shipment as it is now. */
export interface CoverAssignmentRow {
  shipmentId: string;
  jobNumber: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  /** Who made the change. */
  userId: string;
  changedAt: Date;
  /** The shipment's people now. */
  personInCharge: string;
  holidayCover: string;
  /** When the reader last opened the shipment's Notes To-Do tab; null when never. */
  readAt: Date | null;
}

/** The same of a master job, from its own history; userId null: the app itself. */
export interface CoverMasterJobRow extends Omit<CoverAssignmentRow, "shipmentId" | "jobNumber" | "userId"> {
  masterJobId: string;
  mczNumber: string;
  userId: string | null;
}

/** An open to-do of a shipment, in the tab's order. */
export interface OpenNoteRow {
  shipmentId: string;
  text: string;
}

const isCoverField = (field: string): field is (typeof COVER_FIELDS)[number] => (COVER_FIELDS as readonly string[]).includes(field);

/**
 * Whether this change tells the reader: it put them in the field, and somebody else made it - not
 * the reader naming themselves, nor a value that already named them only rewritten (an e-mail with
 * a name after it, normalized).
 */
export function tellsReader(row: Pick<CoverMasterJobRow, "field" | "oldValue" | "newValue" | "userId">, me: { userId: string; email: string }): boolean {
  if (!isCoverField(row.field) || !row.userId || row.userId === me.userId) return false;
  return personEmail(row.newValue) === me.email && personEmail(row.oldValue) !== me.email;
}

/**
 * The change that still tells the reader of each job, the newest first: its latest that put them in a role they still
 * have, not seen since.
 */
function stillTelling<T extends Omit<CoverMasterJobRow, "masterJobId" | "mczNumber">>(rows: readonly T[], idOf: (row: T) => string, me: { userId: string; email: string }): { row: T; role: CoverNotesNotice["role"] }[] {
  const done = new Set<string>();
  return [...rows]
    .sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime())
    .flatMap((row) => {
      if (done.has(idOf(row)) || !tellsReader(row, me)) return [];
      // A role they no longer have is no news, an earlier change that gave them the other one still is.
      const field = row.field as (typeof COVER_FIELDS)[number];
      if (personEmail(row[field]) !== me.email) return [];
      done.add(idOf(row));
      return row.readAt && row.changedAt <= row.readAt ? [] : [{ row, role: ROLE[field] }];
    });
}

/** The master jobs the reader was made to cover, one notice each: until its line, or its page, is opened. */
export const coverMasterJobNotices = (rows: readonly CoverMasterJobRow[], me: { userId: string; email: string }, names: ReadonlyMap<string, string>): CoverMasterJobNotice[] =>
  stillTelling(rows, (r) => r.masterJobId, me).map(({ row, role }) => ({ masterJobId: row.masterJobId, mczNumber: row.mczNumber, role, by: names.get(row.userId ?? "") ?? "", at: row.changedAt.toISOString() }));

/**
 * The bell's lines, one per shipment (its latest change that tells the reader), the newest first, with
 * its open to-dos if there are any. A line stays while the reader is still what the change made them -
 * its Handled By or its Holiday Cover - and has not seen it since: opened the line, or the shipment's
 * Notes To-Do tab.
 */
export function coverNotices(
  rows: readonly CoverAssignmentRow[],
  openNotes: readonly OpenNoteRow[],
  me: { userId: string; email: string },
  names: ReadonlyMap<string, string>,
): CoverNotesNotice[] {
  const open = new Map<string, string[]>();
  for (const note of openNotes) open.set(note.shipmentId, [...(open.get(note.shipmentId) ?? []), note.text]);
  return stillTelling(rows, (r) => r.shipmentId, me).map(({ row, role }) => {
    const titles = open.get(row.shipmentId) ?? [];
    return {
      shipmentId: row.shipmentId,
      jobNumber: row.jobNumber,
      role,
      by: names.get(row.userId) ?? "",
      at: row.changedAt.toISOString(),
      openCount: titles.length,
      titles: titles.slice(0, COVER_TITLES_SHOWN),
    };
  });
}
