import type { CnbImportRunRecord } from "../schemas/cnbImportRun.schema";

// ČNB is given 10 seconds an answer, and a run reads a few yearly files at most.
const RUN_ENDS_WITHIN_MS = 10 * 60 * 1000;

/** What the log says of a run the server never finished. */
export const INTERRUPTED = "The server was restarted during the import";

/**
 * An import run as it is shown. One still "running" long after any import ends was cut off by a restart of
 * the server and nothing will finish it: it is shown as failed.
 */
export function shownRun(run: CnbImportRunRecord, now = Date.now()): CnbImportRunRecord {
  if (run.status !== "running" || now - run.startedAt.getTime() < RUN_ENDS_WITHIN_MS) return run;
  return { ...run, status: "failed", error: INTERRUPTED };
}
