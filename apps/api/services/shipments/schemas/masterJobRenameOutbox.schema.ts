import { sql } from "drizzle-orm";
import { foreignKey, index, jsonb, pgTable, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { outboxColumns, outboxStatusCheck } from "../../../lib/outbox/outbox.columns";
import { masterJobTable } from "./masterJob.schema";

// Container numbers corrected on a master job, owed to Invoicing, whose cost lines name containers by their number.
// Written in the correction's own turn and sent after the commit (then by the shipments-master-job-rename-outbox cron).
// The row's id names the correction there: sent again, it changes nothing.
export const masterJobRenameOutboxTable = pgTable(
  "master_job_rename_outbox",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    masterJobId: uuid("master_job_id").notNull(),
    /** All corrected at once, so two numbers can be swapped. */
    renames: jsonb("renames").$type<{ from: string; to: string }[]>().notNull(),
    // Acting user, status, attempts, next try, claim and last error (shared with other outboxes).
    ...outboxColumns,
  },
  (table) => [
    ...defaultTableIndexes("master_job_rename_outbox", table),
    tenantIndex("master_job_rename_outbox", table),
    index("master_job_rename_outbox_due_idx").on(table.nextAttemptAt).where(sql`status = 'pending'`),
    index("master_job_rename_outbox_master_job_idx").on(table.masterJobId, table.createdAt),
    foreignKey({ name: "master_job_rename_outbox_master_job_fk", columns: [table.masterJobId], foreignColumns: [masterJobTable.id] }).onDelete("cascade"),
    outboxStatusCheck("master_job_rename_outbox_status_check", table),
  ],
);

export type MasterJobRenameOutboxRecord = typeof masterJobRenameOutboxTable.$inferSelect;
export type NewMasterJobRenameOutboxRecord = typeof masterJobRenameOutboxTable.$inferInsert;
