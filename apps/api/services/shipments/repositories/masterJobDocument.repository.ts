import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { masterJobRepository } from "./masterJob.repository";
import { masterJobDocumentTable, type MasterJobDocumentRecord, type NewMasterJobDocumentRecord } from "../schemas/masterJobDocument.schema";

class MasterJobDocumentRepository extends TenantRepository<typeof masterJobDocumentTable> {
  constructor() {
    super(db, masterJobDocumentTable, "master_job_document");
  }

  /** Adds a document to a live master job; null when the job was deleted meanwhile (masterJobRepository.deleteEmpty holds the same lock). */
  async addToLive(companyId: string, values: Omit<NewMasterJobDocumentRecord, "companyId">): Promise<MasterJobDocumentRecord | null> {
    return db.transaction(async (tx) => {
      if (!(await masterJobRepository.lockLive(tx, values.masterJobId, companyId))) return null;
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
