import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// The history of a master job (Council Outlay 17, S4): each change of its fields, its shipments, its containers and its
// costs, that it was made and that it was deleted. Never updated. No foreign key: a deleted shipment's line is written
// while that shipment alone is held, and checking the master job there would lock the two the other way round
// (masterJob.repository turn).
export const masterJobChangeTable = pgTable(
  "master_job_change",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    masterJobId: uuid("master_job_id").notNull(),
    // Null: the app itself (the Holiday Cover of a user who is away).
    userId: uuid("user_id"),
    // A field of the master job, or one of lib/masterJobHistory MASTER_JOB_EVENTS.
    field: text("field").notNull(),
    // Which one: the shipment's number, the container's number; "" for a field.
    subject: text("subject").notNull().default(""),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("master_job_change_master_job_idx").on(table.companyId, table.masterJobId, table.changedAt)],
);

export type MasterJobChangeRecord = typeof masterJobChangeTable.$inferSelect;
export type NewMasterJobChangeRecord = typeof masterJobChangeTable.$inferInsert;
