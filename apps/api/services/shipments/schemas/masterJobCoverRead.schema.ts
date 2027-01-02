import { index, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { masterJobTable } from "./masterJob.schema";

// When each user last saw a master job they were made the Handled By or Holiday Cover of: one given to them before that
// is no longer news in the bell (lib/coverBell).
export const masterJobCoverReadTable = pgTable(
  "master_job_cover_read",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    masterJobId: uuid("master_job_id").notNull().references(() => masterJobTable.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    tenantIndex("master_job_cover_read", table),
    index("master_job_cover_read_master_job_idx").on(table.masterJobId),
    unique("master_job_cover_read_user_master_job_uq").on(table.userId, table.masterJobId),
  ],
);
