import { and, desc, eq, isNull } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { ChangedBy, KeptChange } from "../lib/coLoadingChange";
import { coLoadingChangeTable as t, type CoLoadingChangeRecord } from "../schemas/coLoadingChange.schema";

/** The most changes a history reads. */
const HISTORY_READ = 300;

// The kept changes of a Co-Loading service, and of the company's settings (no service). Every statement names the company.
export const coLoadingChangeRepository = {
  /** Keeps these changes in the transaction that makes them, so there is no change without its record. */
  async record(tx: Tx, companyId: string, serviceId: string | null, changes: readonly KeptChange[], by: ChangedBy): Promise<void> {
    if (changes.length === 0) return;
    await tx.insert(t).values(changes.map((c) => ({ companyId, serviceId, ...c, changedById: by.id, changedByName: by.name })));
  },

  /** The latest first; `serviceId` null: the company's settings. */
  async list(companyId: string, serviceId: string | null): Promise<CoLoadingChangeRecord[]> {
    return db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), serviceId === null ? isNull(t.serviceId) : eq(t.serviceId, serviceId)))
      .orderBy(desc(t.changedAt), desc(t.id))
      .limit(HISTORY_READ);
  },
};
