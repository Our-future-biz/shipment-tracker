import { sql } from "drizzle-orm";
import { check, date, foreignKey, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { FilingKey } from "../lib/managersCockpit";
import { masterJobTable } from "./masterJob.schema";

// A filing (VGM, SI, AMS, ISF) somebody marked as sent for a whole master job (Council Outlay 17, E1). It speaks for
// the shipments that were in the box then, on the vessel it was sent for (lib/masterJobFilings). Taken back, or marked
// anew, sets deleted_at: the row stays as the record of what was sent.
export const masterJobFilingTable = pgTable(
  "master_job_filing",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    masterJobId: uuid("master_job_id").notNull(),
    // By the key of its cut-off in the shared rule.
    filing: text("filing").$type<FilingKey>().notNull(),
    // The deadline it had when it was marked; null for none.
    dueDate: date("due_date", { mode: "string" }),
    dueTime: text("due_time").notNull().default(""),
    vessel: text("vessel").notNull().default(""),
    voyage: text("voyage").notNull().default(""),
    shipmentIds: uuid("shipment_ids").array().notNull().default([]),
    // The shipments whose checklist it ticked: taking it back takes back those ticks and no others.
    tickedIds: uuid("ticked_ids").array().notNull().default([]),
    sentById: uuid("sent_by_id").notNull(),
    // As named then.
    sentByName: text("sent_by_name").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("master_job_filing", table),
    tenantIndex("master_job_filing", table),
    uniqueIndex("master_job_filing_live_unique").on(table.companyId, table.masterJobId, table.filing).where(sql`deleted_at IS NULL`),
    foreignKey({ name: "master_job_filing_master_job_fk", columns: [table.masterJobId], foreignColumns: [masterJobTable.id] }).onDelete("cascade"),
    check("master_job_filing_filing_check", sql`${table.filing} IN ('vgmClosing', 'siClosing', 'amsDeadline', 'isfDeadline')`),
  ],
);

export type MasterJobFilingRecord = typeof masterJobFilingTable.$inferSelect;
export type NewMasterJobFilingRecord = typeof masterJobFilingTable.$inferInsert;
