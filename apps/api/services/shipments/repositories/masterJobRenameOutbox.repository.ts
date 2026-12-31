import { asc, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { masterJobRenameOutboxTable, type MasterJobRenameOutboxRecord, type NewMasterJobRenameOutboxRecord } from "../schemas/masterJobRenameOutbox.schema";
import { OutboxRepository } from "../../../lib/outbox/outboxRepository";

const o = masterJobRenameOutboxTable;

// The container numbers corrected on master jobs that Invoicing is owed (schemas/masterJobRenameOutbox). Claiming and
// settling come from the shared OutboxRepository; those of one master job go out in the order they were made.
class MasterJobRenameOutboxRepository extends OutboxRepository<typeof masterJobRenameOutboxTable> {
  constructor() {
    super(db, masterJobRenameOutboxTable, "master_job_rename_outbox", { orderKey: "master_job_id", sentAfterCancelNote: "sent just before it was cancelled" });
  }

  /** In the turn that holds the master job, so the rows' times are in the order of the corrections: the clock, not the transaction's start. */
  async enqueue(tx: Tx, row: Omit<NewMasterJobRenameOutboxRecord, "createdAt">): Promise<void> {
    await tx.insert(o).values({ ...row, createdAt: sql`clock_timestamp()` as unknown as Date });
  }

  // Takes up to `limit` due rows; with `masterJobId`, only that master job's (the delivery straight after its save).
  async claimDue(limit: number, masterJobId?: string): Promise<MasterJobRenameOutboxRecord[]> {
    const ids = await this.claimDueRows(limit, masterJobId ? sql`AND x.master_job_id = ${masterJobId}` : sql``);
    if (!ids.length) return [];
    return db.select().from(o).where(inArray(o.id, ids)).orderBy(asc(o.createdAt), asc(o.id));
  }
}

export const masterJobRenameOutboxRepository = new MasterJobRenameOutboxRepository();
