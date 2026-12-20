import type { TruckingStuckJob } from "../interfaces/managers.interfaces";

// Which of Trucking's scheduled jobs stopped (Owl Council 4, K35). Pure; tested in tests/jobWatch.test.ts.

export type WatchedJob = "updates" | "vat" | "retention" | "accrual";

const HOUR = 3_600_000;
/** Two runs missed, and an hour for a late start. */
const DAILY = 49 * HOUR;

export const WATCHED_JOBS: Readonly<Record<WatchedJob, { name: string; means: string; every: "minute" | "day"; lateAfterMs: number }>> = {
  updates: { name: "Sending Trucking's updates to the jobs", means: "an update that did not go out at once (dates, costs, Billing) is not sent again", every: "minute", lateAfterMs: HOUR / 4 },
  vat: { name: "The daily VAT register check", means: "the hauliers we owe are not checked before they are paid", every: "day", lateAfterMs: DAILY },
  retention: { name: "The daily removal of old personal data", means: "contacts and drivers stay longer than the promised 12 months", every: "day", lateAfterMs: DAILY },
  accrual: { name: "The evening close of last month's accrual", means: "a month nobody closes by hand stays open", every: "day", lateAfterMs: DAILY },
};
export const WATCHED = Object.keys(WATCHED_JOBS) as WatchedJob[];

export interface JobRun {
  job: WatchedJob;
  watchedSince: Date;
  lastOkAt: Date | null;
}

/** The jobs with no good run for too long. One with no row yet is not expected anywhere (`encore run` starts no cron jobs). */
export const stuckJobs = (runs: readonly JobRun[], now: Date): TruckingStuckJob[] =>
  WATCHED.flatMap((key) => {
    const run = runs.find((r) => r.job === key);
    if (!run || now.getTime() - (run.lastOkAt ?? run.watchedSince).getTime() < WATCHED_JOBS[key].lateAfterMs) return [];
    return [{ key, name: WATCHED_JOBS[key].name, means: WATCHED_JOBS[key].means, lastOkAt: run.lastOkAt?.toISOString() ?? null }];
  });

/** A company a daily job went without, since `missedSince`; `lastOkAt`: the job's last good run before that. */
export interface JobMiss {
  job: WatchedJob;
  missedSince: Date;
  lastOkAt: Date | null;
}

/**
 * The jobs that run but went without one company for as long as a stopped job is late (the same rule: two runs missed):
 * told to that company alone. Only one company's misses at a time.
 */
export const missedJobs = (misses: readonly JobMiss[], now: Date): TruckingStuckJob[] =>
  stuckJobs(misses.map((m) => ({ job: m.job, watchedSince: m.missedSince, lastOkAt: m.lastOkAt })), now).map((j) => ({ ...j, thisCompanyOnly: true }));
