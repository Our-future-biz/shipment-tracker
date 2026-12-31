import { pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

// The corrections of a master job's container numbers already put on its cost lines, one row each: Shipments sends a
// correction until it is taken, so it can come twice, and a swap of two numbers done twice would swap them back. The app
// keeps it for itself and nobody edits it: keyed by the correction, with none of the usual columns.
export const masterJobContainerRenameTable = pgTable(
  "master_job_container_rename",
  {
    companyId: uuid("company_id").notNull(),
    // Shipments' id of the correction.
    changeId: text("change_id").notNull(),
    masterJobId: uuid("master_job_id").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: "master_job_container_rename_pkey", columns: [table.companyId, table.changeId] })],
);
