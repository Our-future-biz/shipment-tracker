import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import type { TruckingApprovalNoteQueue } from "../interfaces/managers.interfaces";
import { truckingApprovalNoteTable } from "../schemas/truckingApprovalNote.schema";

const n = truckingApprovalNoteTable;
export type ApprovalNoteRecord = typeof n.$inferSelect;

// The dispatcher's optional note for the manager (Council Outlay 16, D15).
class ApprovalNoteRepository {
  async list(companyId: string, queue: TruckingApprovalNoteQueue): Promise<ApprovalNoteRecord[]> {
    return db.select().from(n).where(and(eq(n.companyId, companyId), eq(n.queue, queue)));
  }

  async find(companyId: string, queue: TruckingApprovalNoteQueue, subjectId: string): Promise<ApprovalNoteRecord | null> {
    const [row] = await db.select().from(n).where(and(eq(n.companyId, companyId), eq(n.queue, queue), eq(n.subjectId, subjectId)));
    return row ?? null;
  }

  /** The last note written stands; an empty one takes it back. */
  async save(companyId: string, queue: TruckingApprovalNoteQueue, subjectId: string, note: { text: string; byUserId: string | null; byName: string }, at = new Date()): Promise<void> {
    await db
      .insert(n)
      .values({ companyId, queue, subjectId, ...note, at })
      .onConflictDoUpdate({ target: [n.companyId, n.queue, n.subjectId], set: { ...note, at } });
  }
}

export const approvalNoteRepository = new ApprovalNoteRepository();
