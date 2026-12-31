import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { masterJobRepository } from "./masterJob.repository";
import { masterJobDocumentTable, type MasterJobDocumentRecord, type NewMasterJobDocumentRecord } from "../schemas/masterJobDocument.schema";

class MasterJobDocumentRepository extends TenantRepository<typeof masterJobDocumentTable> {
  constructor() {
    super(db, masterJobDocumentTable, "master_job_document");
  }

  /** Sets a replaced handed-over document aside: its name gets `prefix`, once, and it stands for no type any more; whether one was. */
  async setAside(tx: Tx, masterJobId: string, companyId: string, sourceRef: string, prefix: string): Promise<boolean> {
    const m = masterJobDocumentTable;
    const rows = await tx
      .update(m)
      .set({ fileName: sql`${prefix} || ${m.fileName}`, documentType: "Other", updatedAt: new Date() })
      .where(and(eq(m.companyId, companyId), eq(m.masterJobId, masterJobId), eq(m.sourceRef, sourceRef), isNull(m.deletedAt), sql`left(${m.fileName}, ${prefix.length}) <> ${prefix}`))
      .returning({ id: m.id });
    return rows.length > 0;
  }

  /** Of these handed-over documents, those still on the master job. */
  async bySourceRefs(masterJobIds: string[], companyId: string, sourceRefs: string[]): Promise<{ masterJobId: string; sourceRef: string; fileName: string }[]> {
    if (masterJobIds.length === 0 || sourceRefs.length === 0) return [];
    const m = masterJobDocumentTable;
    return this.db.select({ masterJobId: m.masterJobId, sourceRef: m.sourceRef, fileName: m.fileName }).from(m).where(and(eq(m.companyId, companyId), inArray(m.masterJobId, masterJobIds), inArray(m.sourceRef, sourceRefs), isNull(m.deletedAt)));
  }

  /** Adds a document to a live master job, after `before` in the same transaction, which throws to refuse; null when the job was deleted meanwhile (masterJobRepository.deleteEmpty holds the same lock). */
  async addToLive(companyId: string, values: Omit<NewMasterJobDocumentRecord, "companyId">, before?: (tx: Tx) => Promise<void>): Promise<MasterJobDocumentRecord | null> {
    return db.transaction(async (tx) => {
      if (!(await masterJobRepository.lockLive(tx, values.masterJobId, companyId))) return null;
      await before?.(tx);
      const [row] = await tx.insert(masterJobDocumentTable).values({ ...values, companyId }).returning();
      return row!;
    });
  }

  /** A master job's documents, oldest first (as a shipment's). */
  async listByMasterJobId(masterJobId: string, companyId: string): Promise<MasterJobDocumentRecord[]> {
    return this.db
      .select()
      .from(masterJobDocumentTable)
      .where(
        and(
          eq(masterJobDocumentTable.companyId, companyId),
          eq(masterJobDocumentTable.masterJobId, masterJobId),
          isNull(masterJobDocumentTable.deletedAt),
        ),
      )
      .orderBy(asc(masterJobDocumentTable.createdAt));
  }

  /** Of these master jobs, those that have a document of this type. */
  async withType(masterJobIds: string[], companyId: string, documentType: string): Promise<Set<string>> {
    if (masterJobIds.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ id: masterJobDocumentTable.masterJobId })
      .from(masterJobDocumentTable)
      .where(
        and(
          eq(masterJobDocumentTable.companyId, companyId),
          inArray(masterJobDocumentTable.masterJobId, masterJobIds),
          eq(masterJobDocumentTable.documentType, documentType),
          isNull(masterJobDocumentTable.deletedAt),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** One live document of this master job in this company; null when there is none. */
  async getForMasterJob(id: string, masterJobId: string, companyId: string): Promise<MasterJobDocumentRecord | null> {
    const [row] = await this.db
      .select()
      .from(masterJobDocumentTable)
      .where(
        and(
          eq(masterJobDocumentTable.id, id),
          eq(masterJobDocumentTable.masterJobId, masterJobId),
          eq(masterJobDocumentTable.companyId, companyId),
          isNull(masterJobDocumentTable.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }
}

export const masterJobDocumentRepository = new MasterJobDocumentRepository();
