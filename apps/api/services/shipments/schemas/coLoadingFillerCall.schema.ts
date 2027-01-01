import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// A customer of a Co-Loading service called because they were not seen for four weeks (Council Outlay 19, S9): who called,
// when, and what was said. Kept per service, so "Who fills the box" shows that they were called until they book again. The
// call also stands in the customer's own Communication log.
export const coLoadingFillerCallTable = pgTable(
  "co_loading_filler_call",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    // A company of the Customer Database: another service's database, so a bare uuid.
    customerId: uuid("customer_id").notNull(),
    note: text("note").notNull().default(""),
    calledById: uuid("called_by_id"),
    calledByName: text("called_by_name").notNull().default(""),
    calledAt: timestamp("called_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("co_loading_filler_call_company_id_idx").on(table.companyId), index("co_loading_filler_call_service_idx").on(table.companyId, table.serviceId, table.calledAt)],
);

export type CoLoadingFillerCallRecord = typeof coLoadingFillerCallTable.$inferSelect;
