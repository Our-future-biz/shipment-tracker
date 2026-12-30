import type { FilingKey } from "../lib/managersCockpit";
import { filedFor } from "../lib/masterJobFilings";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { masterJobFilingRepository } from "../repositories/masterJobFiling.repository";

/** What the pages show after "Not known right now:" when the filings could not be read: none is then treated as sent. */
export const FILINGS_NOT_KNOWN = "filings sent on master jobs";

/**
 * The jobs, each with the filings its master job was marked as sent for with it in the box (`filed`), which the shared
 * cut-off rule then leaves out (lib/managersCockpit cutoffsOf). One left behind (Short-shipped) goes on another ship: its
 * filings are still to send. Two queries at most, none when no job is on a master job. It throws when a read fails: the
 * caller goes on with the jobs as they are and names FILINGS_NOT_KNOWN.
 */
export async function withFilingsSent<J extends { id: string; masterJobId?: string | null }>(companyId: string, jobs: readonly J[]): Promise<(J & { filed?: FilingKey[] })[]> {
  const sent = await masterJobFilingRepository.withVessels(companyId, [...new Set(jobs.flatMap((j) => j.masterJobId ?? []))]);
  if (sent.length === 0) return [...jobs];
  const leftBehind = await coLoadingSailingRepository.leftBehindOfEach([...new Set(sent.map((f) => f.masterJobId))], companyId);
  return jobs.map((job) => {
    const own = sent.filter((f) => f.masterJobId === job.masterJobId);
    return own.length > 0 && !leftBehind.get(own[0]!.masterJobId)?.has(job.id) ? { ...job, filed: filedFor(job.id, own, own[0]!.now) } : job;
  });
}
