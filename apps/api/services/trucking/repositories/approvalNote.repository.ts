import { and, eq, inArray } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { TruckingApprovalNoteQueue } from "../interfaces/managers.interfaces";
import { truckingApprovalNoteTable } from "../schemas/truckingApprovalNote.schema";

const n = truckingApprovalNoteTable;
export type ApprovalNoteRecord = typeof n.$inferSelect;

// The dispatcher's optional note for the manager (Council Outlay 16, D15).
class ApprovalNoteRepository {
  /** The notes of these subjects (consignments or trips) only: the unique index (company_id, queue, subject_id) serves it. */
  async listFor(companyId: string, queue: TruckingApprovalNoteQueue, subjectIds: readonly string[]): Promise<ApprovalNoteRecord[]> {
    if (!subjectIds.length) return [];
    return db
      .select()
      .from(n)
      .where(and(eq(n.companyId, companyId), eq(n.queue, queue), inArray(n.subjectId, [...new Set(subjectIds)])));
  }

  async find(companyId: string, queue: TruckingApprovalNoteQueue, subjectId: string): Promise<ApprovalNoteRecord | null> {
    const [row] = await db.select().from(n).where(and(eq(n.companyId, companyId), eq(n.queue, queue), eq(n.subjectId, subjectId)));
    return row ?? null;
  }

  /** The last note written stands; an empty one takes it back. `tx`: written in the caller's transaction. */
  async save(companyId: string, queue: TruckingApprovalNoteQueue, subjectId: string, note: { text: string; byUserId: string | null; byName: string }, tx?: Tx, at = new Date()): Promise<void> {
    await (tx ?? db)
      .insert(n)
      .values({ companyId, queue, subjectId, ...note, at })
      .onConflictDoUpdate({ target: [n.companyId, n.queue, n.subjectId], set: { ...note, at } });
  }
}

export const approvalNoteRepository = new ApprovalNoteRepository();
