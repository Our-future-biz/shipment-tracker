import { and, eq, isNull, notInArray } from "drizzle-orm";
import { db } from "../db/db";
import type { WatchedJob } from "../lib/jobWatch";
import { truckingJobMissTable, type TruckingJobMissRecord } from "../schemas/truckingJobMiss.schema";

const m = truckingJobMissTable;

// The companies Trucking's daily jobs went without (schemas/truckingJobMiss): the app's own rows, kept by the runs.
export const jobMissRepository = {
  /**
   * After a run that got through: the companies it missed are noted - one missed before keeps when that began and the
   * last good run before it - and every other company's row of the job goes, as the run did its part.
   */
  async settle(job: WatchedJob, missed: readonly string[], lastOkAt: Date | null, at: Date): Promise<void> {
    const companies = [...new Set(missed)];
    await db.transaction(async (tx) => {
      await tx.delete(m).where(companies.length ? and(eq(m.job, job), notInArray(m.companyId, companies)) : eq(m.job, job));
      if (companies.length) await tx.insert(m).values(companies.map((companyId) => ({ job, companyId, missedSince: at, lastOkAt }))).onConflictDoNothing();
    });
  },

  /** What the jobs miss of this company. */
  of: async (companyId: string): Promise<TruckingJobMissRecord[]> => db.select().from(m).where(eq(m.companyId, companyId)),

  /** The misses nobody was told of yet, of every company (the job watch tells each company of its own). */
  untold: async (): Promise<TruckingJobMissRecord[]> => db.select().from(m).where(isNull(m.toldAt)),

  /** True for the one run that gets to tell the company of it. */
  async claimTelling(job: WatchedJob, companyId: string, at: Date): Promise<boolean> {
    const rows = await db.update(m).set({ toldAt: at }).where(and(eq(m.job, job), eq(m.companyId, companyId), isNull(m.toldAt))).returning({ job: m.job });
    return rows.length > 0;
  },

  /** Gives the claim back when nobody could be told, so the next run tells again. */
  async untell(job: WatchedJob, companyId: string): Promise<void> {
    await db.update(m).set({ toldAt: null }).where(and(eq(m.job, job), eq(m.companyId, companyId)));
  },
};
