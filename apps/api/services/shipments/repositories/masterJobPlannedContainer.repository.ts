import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import {
  masterJobPlannedContainerTable as t,
  type MasterJobPlannedContainerRecord,
  type NewMasterJobPlannedContainerRecord,
} from "../schemas/masterJobPlannedContainer.schema";

type Values = Omit<NewMasterJobPlannedContainerRecord, "companyId" | "masterJobId" | "position" | "containerNumber" | "createdAt" | "updatedAt" | "deletedAt">;

// The containers planned on a master job. Written in the turn that holds the master job (masterJobRepository.turn).
class MasterJobPlannedContainerRepository {
  async list(masterJobId: string, companyId: string, tx?: Tx): Promise<MasterJobPlannedContainerRecord[]> {
    return (tx ?? db)
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)))
      .orderBy(asc(t.position), asc(t.createdAt), asc(t.id));
  }

  /** The plan as `rows` from now on, in this order: those with the id of one there change it, the others are new, those left out go. */
  async replace(tx: Tx, masterJobId: string, companyId: string, rows: readonly Values[]): Promise<void> {
    const now = new Date();
    const own = and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt));
    const had = new Set((await this.list(masterJobId, companyId, tx)).map((r) => r.id));
    const gone = [...had].filter((id) => !rows.some((r) => r.id === id));
    if (gone.length > 0) await tx.update(t).set({ deletedAt: now, updatedAt: now }).where(and(own, inArray(t.id, gone)));
    for (const [position, { id, ...values }] of rows.entries()) {
      if (id && had.has(id)) await tx.update(t).set({ ...values, position, updatedAt: now }).where(and(own, eq(t.id, id)));
      else await tx.insert(t).values({ ...values, position, companyId, masterJobId });
    }
  }

  async setNumber(tx: Tx, id: string, masterJobId: string, companyId: string, containerNumber: string): Promise<void> {
    await tx
      .update(t)
      .set({ containerNumber, updatedAt: new Date() })
      .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt), eq(t.id, id)));
  }

  /** The numbers corrected on the master job's containers, the new one to the old (masterJob.service renamedContainers). */
  async renumber(tx: Tx, masterJobId: string, companyId: string, renamed: ReadonlyMap<string, string>): Promise<void> {
    if (renamed.size === 0) return;
    const now = new Map([...renamed].map(([to, from]) => [from, to]));
    // Read first: two numbers can have been swapped.
    const rows = await this.list(masterJobId, companyId, tx);
    // Two rows never share a number: one corrected into a container the plan has already stays, shown as gone.
    const kept = new Set(rows.map((r) => r.containerNumber).filter((n) => !now.has(n)));
    for (const row of rows) {
      const to = now.get(row.containerNumber);
      if (row.containerNumber && to && !kept.has(to)) await this.setNumber(tx, row.id, masterJobId, companyId, to);
    }
  }
}

export const masterJobPlannedContainerRepository = new MasterJobPlannedContainerRepository();
