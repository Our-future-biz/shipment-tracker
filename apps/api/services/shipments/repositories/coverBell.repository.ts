import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { COVER_FIELDS, type CoverAssignmentRow, type CoverMasterJobRow, type OpenNoteRow } from "../lib/coverBell";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { masterJobTable as m } from "../schemas/masterJob.schema";
import { masterJobChangeTable as change } from "../schemas/masterJobChange.schema";
import { masterJobCoverReadTable as masterJobRead } from "../schemas/masterJobCoverRead.schema";
import { shipmentTable as s } from "../schemas/shipment.schema";
import { shipmentAuditTable as audit } from "../schemas/shipmentAudit.schema";
import { shipmentNoteTable as note } from "../schemas/shipmentNote.schema";
import { shipmentNotesReadTable as read } from "../schemas/shipmentNotesRead.schema";

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const namedEmail = (column: PgColumn) => sql`lower(trim(split_part(${column}, ' — ', 1)))`;
const isOwn = (email: string): SQL => or(sql`${namedEmail(s.personInCharge)} = ${email}`, sql`${namedEmail(s.holidayCover)} = ${email}`)!;

/** What the bell reads about the shipments a user was made to cover (lib/coverBell decides what shows). */
class CoverBellRepository {
  /**
   * The changes since `since` that put this user in a live shipment's Handled By or Holiday Cover,
   * on a shipment they still cover, with when they last opened its Notes To-Do tab; the newest first.
   */
  async assignments(companyId: string, userId: string, email: string, since: Date, limit: number): Promise<CoverAssignmentRow[]> {
    return db
      .select({
        shipmentId: audit.shipmentId,
        jobNumber: s.jobNumber,
        field: audit.field,
        oldValue: audit.oldValue,
        newValue: audit.newValue,
        userId: audit.userId,
        changedAt: audit.changedAt,
        personInCharge: s.personInCharge,
        holidayCover: s.holidayCover,
        readAt: read.readAt,
      })
      .from(audit)
      .innerJoin(s, and(eq(s.id, audit.shipmentId), eq(s.companyId, companyId)))
      .leftJoin(read, and(eq(read.shipmentId, audit.shipmentId), eq(read.userId, userId), eq(read.companyId, companyId)))
      .where(
        and(
          eq(audit.companyId, companyId),
          inArray(audit.field, [...COVER_FIELDS]),
          sql`${namedEmail(audit.newValue)} = ${email}`,
          gte(audit.changedAt, since),
          isNull(s.deletedAt),
          sql`${s.status} IS DISTINCT FROM ${CANCELLED_STATUS}`,
          isOwn(email),
        ),
      )
      .orderBy(desc(audit.changedAt))
      .limit(limit);
  }

  /** The same of the live master jobs, with when the user last saw each. The app's own changes (an absence's cover) are left out. */
  async masterJobAssignments(companyId: string, userId: string, email: string, since: Date, limit: number): Promise<CoverMasterJobRow[]> {
    return db
      .select({
        masterJobId: change.masterJobId,
        mczNumber: m.mczNumber,
        field: change.field,
        oldValue: change.oldValue,
        newValue: change.newValue,
        userId: change.userId,
        changedAt: change.changedAt,
        personInCharge: m.personInCharge,
        holidayCover: m.holidayCover,
        readAt: masterJobRead.readAt,
      })
      .from(change)
      .innerJoin(m, and(eq(m.id, change.masterJobId), eq(m.companyId, companyId)))
      .leftJoin(masterJobRead, and(eq(masterJobRead.masterJobId, change.masterJobId), eq(masterJobRead.userId, userId), eq(masterJobRead.companyId, companyId)))
      .where(
        and(
          eq(change.companyId, companyId),
          inArray(change.field, [...COVER_FIELDS]),
          isNotNull(change.userId),
          sql`${namedEmail(change.newValue)} = ${email}`,
          gte(change.changedAt, since),
          isNull(m.deletedAt),
          or(sql`${namedEmail(m.personInCharge)} = ${email}`, sql`${namedEmail(m.holidayCover)} = ${email}`),
        ),
      )
      .orderBy(desc(change.changedAt))
      .limit(limit);
  }

  /** The open to-dos of these shipments, in the Notes To-Do tab's order: starred first (the latest starred on top), then newest. */
  async openNotes(companyId: string, shipmentIds: readonly string[]): Promise<OpenNoteRow[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ shipmentId: note.shipmentId, text: note.text })
      .from(note)
      .where(and(eq(note.companyId, companyId), inArray(note.shipmentId, [...shipmentIds]), isNull(note.doneAt), isNull(note.deletedAt)))
      .orderBy(desc(note.pinned), sql`${note.pinnedAt} DESC NULLS LAST`, desc(note.createdAt));
  }

  /** This user has just seen these shipments: opened the Notes To-Do tab, or the bell's line. Only the company's live ones are marked. */
  async markRead(companyId: string, userId: string, shipmentIds: readonly string[]): Promise<void> {
    if (shipmentIds.length === 0) return;
    const live = await db
      .select({ id: s.id })
      .from(s)
      .where(and(eq(s.companyId, companyId), inArray(s.id, [...shipmentIds]), isNull(s.deletedAt)));
    if (live.length === 0) return;
    const now = new Date();
    await db
      .insert(read)
      .values(live.map(({ id }) => ({ companyId, userId, shipmentId: id, readAt: now })))
      .onConflictDoUpdate({ target: [read.userId, read.shipmentId], set: { readAt: now, updatedAt: now } });
  }

  /** This user has just seen these master jobs: opened one, or the bell's line. Only the company's live ones are marked. */
  async markMasterJobsRead(companyId: string, userId: string, masterJobIds: readonly string[]): Promise<void> {
    if (masterJobIds.length === 0) return;
    const live = await db
      .select({ id: m.id })
      .from(m)
      .where(and(eq(m.companyId, companyId), inArray(m.id, [...masterJobIds]), isNull(m.deletedAt)));
    if (live.length === 0) return;
    const now = new Date();
    await db
      .insert(masterJobRead)
      .values(live.map(({ id }) => ({ companyId, userId, masterJobId: id, readAt: now })))
      .onConflictDoUpdate({ target: [masterJobRead.userId, masterJobRead.masterJobId], set: { readAt: now, updatedAt: now } });
  }
}

export const coverBellRepository = new CoverBellRepository();
