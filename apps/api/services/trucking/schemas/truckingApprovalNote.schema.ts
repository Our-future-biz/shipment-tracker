import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";
import type { TruckingApprovalNoteQueue } from "../interfaces/managers.interfaces";

// The optional note whoever booked it leaves for the manager (Council Outlay 16, D15): why the margin is below the
// floor, or why the goods should go above the haulier's cover. What waits is worked out from the records themselves;
// only the note is kept, one per consignment (margin) or trip (cover), the last one written.
export const truckingApprovalNoteTable = pgTable(
  "trucking_approval_note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    queue: text("queue").$type<TruckingApprovalNoteQueue>().notNull(),
    /** The consignment (margin) or the trip (cover) */
    subjectId: uuid("subject_id").notNull(),
    text: text("text").notNull(),
    byUserId: uuid("by_user_id"),
    /** Display name at the time */
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("trucking_approval_note_unique").on(table.companyId, table.queue, table.subjectId),
    check("trucking_approval_note_queue_check", sql`${table.queue} IN ('margin', 'cover')`),
  ],
);
