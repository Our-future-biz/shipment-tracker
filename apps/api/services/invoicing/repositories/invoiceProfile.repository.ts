import { and, desc, eq, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import {
  invoiceProfileChangeTable as c,
  invoiceProfileTable as t,
  type InvoiceProfileChange,
  type InvoiceProfileChangeRecord,
  type InvoiceProfileRecord,
} from "../schemas/invoiceProfile.schema";
import type { InvoiceProfileInput } from "../lib/invoiceProfile";

/** The most changes the settings show. */
const CHANGES_SHOWN = 50;

/** The version of the saved details a form was filled from; "" = none saved yet. */
export const profileVersion = (row: Pick<InvoiceProfileRecord, "updatedAt"> | null): string => row?.updatedAt.toISOString() ?? "";

class InvoiceProfileRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "invoice_profile");
  }

  async getByCompany(companyId: string): Promise<InvoiceProfileRecord | null> {
    return this.getByColumnForCompany(t.companyId, companyId, companyId);
  }

  /**
   * Saves the company's one row and records what changed, in one transaction; null, and nothing written, when the row
   * is not the version the form was filled from any more. The row is locked for the check, so of two saves at once
   * the second is refused; two first saves meet at the unique index on company_id.
   */
  async save(
    companyId: string,
    data: InvoiceProfileInput,
    version: string,
    by: { userId: string; userEmail: string },
    changesFrom: (before: InvoiceProfileRecord | null) => InvoiceProfileChange[],
  ): Promise<InvoiceProfileRecord | null> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(t).where(and(eq(t.companyId, companyId), isNull(t.deletedAt))).for("update");
      if (profileVersion(before ?? null) !== version) return null;
      const [row] = before
        ? await tx.update(t).set({ ...data, updatedAt: new Date() }).where(and(eq(t.id, before.id), eq(t.companyId, companyId))).returning()
        : await tx.insert(t).values({ companyId, ...data }).onConflictDoNothing().returning();
      if (!row) return null;
      const changes = changesFrom(before ?? null);
      if (changes.length) await tx.insert(c).values({ companyId, changedById: by.userId, changedByName: by.userEmail, changes });
      return row;
    });
  }

  /** The record of changes, the newest first. */
  async listChanges(companyId: string): Promise<InvoiceProfileChangeRecord[]> {
    return this.db
      .select()
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt)))
      .orderBy(desc(c.createdAt))
      .limit(CHANGES_SHOWN);
  }
}

export const invoiceProfileRepository = new InvoiceProfileRepository();
