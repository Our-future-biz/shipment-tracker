import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/db";
import type { WatchedJob } from "../lib/jobWatch";
import { truckingJobRunTable, type TruckingJobRunRecord } from "../schemas/truckingJobRun.schema";

const r = truckingJobRunTable;

// How Trucking's scheduled jobs last ran: the app's own rows, no company's.
export const jobRunRepository = {
  all: async (): Promise<TruckingJobRunRecord[]> => db.select().from(r),

  /** Expects these jobs from now on; one expected already keeps its row. */
  async expect(jobs: readonly WatchedJob[], at: Date): Promise<void> {
    await db.insert(r).values(jobs.map((job) => ({ job, watchedSince: at }))).onConflictDoNothing();
  },

  async ok(job: WatchedJob, at: Date): Promise<void> {
    const good = { lastOkAt: at, lastError: "", toldAt: null };
    await db.insert(r).values({ job, watchedSince: at, ...good }).onConflictDoUpdate({ target: r.job, set: good });
  },

  async failed(job: WatchedJob, error: string, at: Date): Promise<void> {
    const bad = { lastFailedAt: at, lastError: error };
    await db.insert(r).values({ job, watchedSince: at, ...bad }).onConflictDoUpdate({ target: r.job, set: bad });
  },

  /** True for the one run that gets to tell of it. */
  async claimTelling(job: WatchedJob, at: Date): Promise<boolean> {
    const rows = await db.update(r).set({ toldAt: at }).where(and(eq(r.job, job), isNull(r.toldAt))).returning({ job: r.job });
    return rows.length > 0;
  },

  /** Gives the claim back when nobody could be told, so the next run tells again. */
  async untell(job: WatchedJob): Promise<void> {
    await db.update(r).set({ toldAt: null }).where(eq(r.job, job));
  },
};
