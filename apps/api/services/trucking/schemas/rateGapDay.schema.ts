import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, pgTable, primaryKey, uuid } from "drizzle-orm/pg-core";
import { truckingRateGapTable } from "./rateGap.schema";

// How often a coverage gap was asked for on one Prague day (Council Outlay 16, step 6): the gap's own count only ever
// grows, so it cannot say "3 times this week". Counted up by the rate engine, never edited: the gap and the day are the
// key, so it has none of the default columns (rules/encore-ts-standards.md) - a deliberate exception.
export const truckingRateGapDayTable = pgTable(
  "trucking_rate_gap_day",
  {
    gapId: uuid("gap_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    companyId: uuid("company_id").notNull(),
    count: integer("count").notNull().default(1),
  },
  (table) => [
    primaryKey({ name: "trucking_rate_gap_day_pk", columns: [table.gapId, table.day] }),
    foreignKey({ name: "trucking_rate_gap_day_gap_fk", columns: [table.gapId], foreignColumns: [truckingRateGapTable.id] }).onDelete("cascade"),
    index("trucking_rate_gap_day_company_idx").on(table.companyId, table.day),
    check("trucking_rate_gap_day_count_check", sql`${table.count} >= 1`),
  ],
);
