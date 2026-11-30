import { pgTable, jsonb, timestamp, uuid } from "drizzle-orm/pg-core";
import type { RetentionRun } from "../interfaces/interfaces";

// The retention job's last run per company (Owl Council 3, D29), apart from the settings row: a company that never
// saved its settings has none, and the row's updatedAt and version mean "a manager saved them" (Settings confirmed).
// Runs recorded before this table are still read from trucking_settings.retention_run.
// One row per company, written over by each run, never deleted or edited by a person: the company is the key, so it has
// none of the default and tenant columns (rules/encore-ts-standards.md) - a deliberate exception.
export const truckingRetentionRunTable = pgTable("trucking_retention_run", {
  companyId: uuid("company_id").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  run: jsonb("run").$type<RetentionRun>().notNull(),
});

export type TruckingRetentionRunRecord = typeof truckingRetentionRunTable.$inferSelect;
