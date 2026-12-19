import { sql } from "drizzle-orm";
import { check, date, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { MonthEndAccrual, MonthEndTotals, MonthEndUnpriced } from "../interfaces/reports.interfaces";

// A month's haulier accrual as it was closed (Owl Council 4, F8 · K9): the rows, their sums, who and when. The list itself
// is worked out fresh each time it is opened, so without this nobody could show later what was accrued. Written once, by a
// manager or by the app on the 3rd working day; a trigger refuses UPDATE and DELETE.
export const truckingAccrualMonthTable = pgTable(
  "trucking_accrual_month",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    /** "YYYY-MM" */
    month: text("month").notNull(),
    /** Its last day */
    monthEnd: date("month_end", { mode: "string" }).notNull(),
    rows: jsonb("rows").$type<MonthEndAccrual[]>().notNull(),
    totals: jsonb("totals").$type<MonthEndTotals>().notNull(),
    /** Done, without a price and without an invoice: said, not accrued */
    unpriced: jsonb("unpriced").$type<MonthEndUnpriced[]>().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: text("closed_by").notNull().default(""),
    /** null = the app closed it */
    closedByUserId: uuid("closed_by_user_id"),
  },
  (table) => [
    tenantIndex("trucking_accrual_month", table),
    uniqueIndex("trucking_accrual_month_unique").on(table.companyId, table.month),
    check("trucking_accrual_month_month_check", sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);

export type TruckingAccrualMonthRecord = typeof truckingAccrualMonthTable.$inferSelect;
export type NewTruckingAccrualMonthRecord = typeof truckingAccrualMonthTable.$inferInsert;
