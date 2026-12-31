import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// What the handling agent of an import service corrects on a box that has left (Council Outlay 18, B8): "seal changed", "one
// carton left behind". It changes nothing by itself: one of our people makes the change and marks it done with an answer.
export const coLoadingBoxCorrectionTable = pgTable(
  "co_loading_box_correction",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    sailingId: uuid("sailing_id").notNull(),
    agentCustomerId: uuid("agent_customer_id").notNull(),
    // What it is about (lib/coLoadingAgentBox CORRECTION_KINDS).
    kind: text("kind").notNull(),
    text: text("text").notNull(),
    sentById: uuid("sent_by_id"),
    sentByName: text("sent_by_name").notNull().default(""),
    // Null while it waits for us.
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneById: uuid("done_by_id"),
    doneByName: text("done_by_name").notNull().default(""),
    // Our answer, which the agent reads.
    answer: text("answer").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_box_correction", table),
    tenantIndex("co_loading_box_correction", table),
    index("co_loading_box_correction_sailing_idx").on(table.companyId, table.sailingId),
    check("co_loading_box_correction_kind_check", sql`${table.kind} IN ('seal', 'container', 'weight', 'left_behind', 'documents', 'other')`),
  ],
);

export type CoLoadingBoxCorrectionRecord = typeof coLoadingBoxCorrectionTable.$inferSelect;
