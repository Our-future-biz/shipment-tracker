import { pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { WatchedJob } from "../lib/jobWatch";

// A company a daily job of Trucking went without (Owl Council 4, K35): the job got through the other companies, so it has
// not stopped, but this company's part was not done. Told on that company's Cockpit and to its admins only - another
// company's failure is no business of theirs. One row per job and company while the runs miss it; the first run that
// does not miss it takes the row away. The app's own rows, written by the runs and never edited by a person: the job and
// the company are the key, so it has none of the default columns (rules/encore-ts-standards.md), as trucking_job_run.
export const truckingJobMissTable = pgTable(
  "trucking_job_miss",
  {
    job: text("job").$type<WatchedJob>().notNull(),
    companyId: uuid("company_id").notNull(),
    /** The first run that missed it */
    missedSince: timestamp("missed_since", { withTimezone: true }).notNull(),
    /** The job's last good run before that one: the last that did this company's part, as far as is known; null for none */
    lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
    /** When its admins were told; the row goes with the next run that does it */
    toldAt: timestamp("told_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ name: "trucking_job_miss_pkey", columns: [table.job, table.companyId] })],
);

export type TruckingJobMissRecord = typeof truckingJobMissTable.$inferSelect;
