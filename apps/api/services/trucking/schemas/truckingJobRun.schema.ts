import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { WatchedJob } from "../lib/jobWatch";

// How each scheduled job of Trucking last ran (Owl Council 4, K35), so one that stopped is told. The app's, not a
// company's: one row per job, written over by each run and never edited by a person, so it has none of the default and
// tenant columns (rules/encore-ts-standards.md) - a deliberate exception, as trucking_retention_run.
export const truckingJobRunTable = pgTable("trucking_job_run", {
  job: text("job").$type<WatchedJob>().primaryKey(),
  /** Since when it is expected: a job that never ran is late from here */
  watchedSince: timestamp("watched_since", { withTimezone: true }).notNull().defaultNow(),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  lastFailedAt: timestamp("last_failed_at", { withTimezone: true }),
  lastError: text("last_error").notNull().default(""),
  /** When the admins were told it stopped; emptied by its next good run */
  toldAt: timestamp("told_at", { withTimezone: true }),
});

export type TruckingJobRunRecord = typeof truckingJobRunTable.$inferSelect;
