import { sql } from "drizzle-orm";
import { pgTable, text, uuid, index, check } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { ScreeningResult } from "../../../lib/screening";
import { customerTable } from "./customer.schema";

// Every sanctions screening of a company (Owl Council 2, C9), kept as it was recorded: rows are only
// added, never changed. createdAt is when it was recorded. The last one is on the customer itself.
export const customerScreeningTable = pgTable(
  "customer_screening",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customerTable.id, { onDelete: "cascade" }),
    result: text("result").$type<ScreeningResult>().notNull(),
    // The lists it was checked against, as typed: "EU, UN, OFAC".
    lists: text("lists").notNull().default(""),
    note: text("note").notNull().default(""),
    screenedBy: text("screened_by").notNull().default(""),
    screenedByUserId: uuid("screened_by_user_id"),
  },
  (table) => [
    ...defaultTableIndexes("customer_screening", table),
    tenantIndex("customer_screening", table),
    index("customer_screening_customer_id_idx").on(table.customerId, table.createdAt),
    check("customer_screening_result_check", sql`${table.result} IN ('clear', 'possible_match', 'match')`),
  ],
);

export type CustomerScreeningRecord = typeof customerScreeningTable.$inferSelect;
