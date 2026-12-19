import { boolean, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

// The daily VAT register check's last run per company (Council Outlay 16, step 6): whether it got through, so a manager
// sees a check that failed. One row per company, written over by each run, never edited by a person: the company is the
// key, so it has none of the default columns (rules/encore-ts-standards.md), as trucking_retention_run.
export const truckingVatRunTable = pgTable("trucking_vat_run", {
  companyId: uuid("company_id").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  failed: boolean("failed").notNull(),
});

export type TruckingVatRunRecord = typeof truckingVatRunTable.$inferSelect;
