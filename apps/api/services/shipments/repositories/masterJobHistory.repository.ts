import { and, desc, eq, gte, isNull, notInArray, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { MASTER_JOB_EVENTS, type MasterJobChange } from "../lib/masterJobHistory";
import { masterJobTable, type MasterJobRecord } from "../schemas/masterJob.schema";
import { masterJobChangeTable as t, type MasterJobChangeRecord } from "../schemas/masterJobChange.schema";
import { NoteChangedMeanwhile } from "./coLoadingLog.repository";

/** The master job a line is about, and who made the change: null for the app itself. */
export interface MasterJobChangeOf {
  companyId: string;
  masterJobId: string;
  userId: string | null;
}

// A master job's history and its hand-over note (Council Outlay 17, S4 and S6). A line is written in the transaction of
// the change it tells of.
class MasterJobHistoryRepository {
  async add(tx: Tx, of: MasterJobChangeOf, changes: readonly MasterJobChange[], changedAt?: Date): Promise<void> {
    if (changes.length === 0) return;
    // clock_timestamp(), not the transaction's now(): of two changes at one moment, the one that waited its turn is the later.
    await tx.insert(t).values(changes.map((c) => ({ ...of, ...c, changedAt: changedAt ?? sql`clock_timestamp()` })));
  }

  /** Lines another service tells at least once, each under an id of its own: one written already is left. None for a master job the company does not have. */
  async addTold(of: MasterJobChangeOf, lines: readonly (MasterJobChange & { id: string })[], changedAt: Date): Promise<void> {
    if (lines.length === 0 || !(await this.find(of.masterJobId, of.companyId))) return;
    await db.insert(t).values(lines.map((l) => ({ ...of, ...l, changedAt }))).onConflictDoNothing({ target: t.id });
  }

  /** A deletion taken back right away (masterJob.repository restoreDeleted): its line goes too. */
  async takeBackDeleted(tx: Tx, masterJobId: string, companyId: string, deletedAt: Date): Promise<void> {
    await tx.delete(t).where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), eq(t.field, MASTER_JOB_EVENTS.deleted), eq(t.changedAt, deletedAt)));
  }

  /** The company's master job, a deleted one too: its history is what is left of it. */
  async find(id: string, companyId: string): Promise<Pick<MasterJobRecord, "mczNumber" | "deletedAt" | "freightMode" | "tradeDirection"> | null> {
    const m = masterJobTable;
    const [row] = await db
      .select({ mczNumber: m.mczNumber, deletedAt: m.deletedAt, freightMode: m.freightMode, tradeDirection: m.tradeDirection })
      .from(m)
      .where(and(eq(m.id, id), eq(m.companyId, companyId)))
      .limit(1);
    return row ?? null;
  }

  /** Up to `limit` lines, the newest first; those older than the line `before` when given. `without`: fields left out. */
  async page(masterJobId: string, companyId: string, limit: number, before: string | null, without: readonly string[]): Promise<MasterJobChangeRecord[]> {
    // Compared in the database, which keeps the microseconds JavaScript's dates drop.
    const older = before
      ? sql`(${t.changedAt}, ${t.id}) < (SELECT b.changed_at, b.id FROM master_job_change b WHERE b.id = ${before} AND b.master_job_id = ${masterJobId} AND b.company_id = ${companyId})`
      : undefined;
    return db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), older, without.length ? notInArray(t.field, [...without]) : undefined))
      .orderBy(desc(t.changedAt), desc(t.id))
      .limit(limit);
  }

  /** The company's hand-overs since `since`, the newest first, each with its master job's number: of a deleted one too. */
  async handOversSince(companyId: string, since: Date, limit: number) {
    return db
      .select({ masterJobId: t.masterJobId, mczNumber: masterJobTable.mczNumber, userId: t.userId, newValue: t.newValue, changedAt: t.changedAt })
      .from(t)
      .innerJoin(masterJobTable, and(eq(masterJobTable.id, t.masterJobId), eq(masterJobTable.companyId, t.companyId)))
      .where(and(eq(t.companyId, companyId), eq(t.field, MASTER_JOB_EVENTS.handOver), gte(t.changedAt, since)))
      .orderBy(desc(t.changedAt), desc(t.id))
      .limit(limit);
  }

  /**
   * Writes the hand-over note with its line in the history; null when there is no such master job. The same note writes
   * nothing. A note changed since `expected`, the one the page showed, throws NoteChangedMeanwhile.
   */
  async setNote(id: string, companyId: string, note: string, expected: string, by: { id: string; name: string }): Promise<MasterJobRecord | null> {
    const m = masterJobTable;
    return db.transaction(async (tx) => {
      const live = and(eq(m.id, id), eq(m.companyId, companyId), isNull(m.deletedAt));
      const [now] = await tx.select().from(m).where(live).for("update");
      if (!now || now.note === note) return now ?? null;
      if (now.note !== expected) throw new NoteChangedMeanwhile(now.noteByName);
      const at = new Date();
      const [row] = await tx.update(m).set({ note, noteByName: by.name, noteAt: at, updatedAt: at }).where(live).returning();
      await this.add(tx, { companyId, masterJobId: id, userId: by.id }, [{ field: MASTER_JOB_EVENTS.note, oldValue: now.note || null, newValue: note || null }]);
      return row ?? null;
    });
  }
}

export const masterJobHistoryRepository = new MasterJobHistoryRepository();
