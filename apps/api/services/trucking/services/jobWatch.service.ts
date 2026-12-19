import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { adminRecipientGroups } from "../../../lib/adminRecipients";
import { appUrl } from "../../../lib/appUrl";
import { businessDay, businessTime } from "../../../lib/businessDate";
import { sendEmail } from "../../../lib/email";
import type { TruckingStuckJob } from "../interfaces/managers.interfaces";
import { formatDay } from "../lib/format";
import { WATCHED, stuckJobs, type WatchedJob } from "../lib/jobWatch";
import { jobRunRepository } from "../repositories/jobRun.repository";
import { retentionRepository } from "../repositories/retention.repository";

// A scheduled job that stops tells somebody (Owl Council 4, K35 (b)): a red line on every manager's Cockpit, and one
// e-mail to the admins. A stopped job cannot say so itself, so each of them looks after the others: the one that runs
// every minute sees a daily one missing, and the daily ones see that one. Should all stop at once, the red line is left:
// the Cockpit works it out on its own. E-mails go out once lib/email has a provider; until then they are only logged.

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/** Runs a scheduled job and notes how it ended. Noting never fails the job, and the job's failure is still the caller's. */
export async function runWatched(job: WatchedJob, run: () => Promise<void>): Promise<void> {
  const note = async (what: () => Promise<void>) => {
    try {
      await what();
    } catch (err) {
      log.error(err, "trucking: a scheduled job's run was not noted", { job });
    }
  };
  try {
    await run();
    await note(() => jobRunRepository.ok(job, new Date()));
  } catch (err) {
    await note(() => jobRunRepository.failed(job, errorText(err), new Date()));
    throw err;
  } finally {
    await note(() => tellOfStuck(new Date()));
  }
}

export const readStuckJobs = async (now = new Date()): Promise<TruckingStuckJob[]> => stuckJobs(await jobRunRepository.all(), now);

/** Once for each stop: a job told of is told of again only after it ran in between. */
export async function tellOfStuck(now: Date): Promise<void> {
  await jobRunRepository.expect(WATCHED, now);
  for (const job of await readStuckJobs(now)) {
    if (!(await jobRunRepository.claimTelling(job.key as WatchedJob, now))) continue;
    log.error("trucking: a scheduled job stopped", { job: job.key, lastOkAt: job.lastOkAt });
    await tellAdmins(job);
  }
}

/** The admins of the companies that use Trucking, a message to each company's, and the superadmins. */
async function tellAdmins(job: TruckingStuckJob): Promise<void> {
  const companies = new Set(await retentionRepository.companiesWithData());
  const { admins } = await auth.adminContacts();
  const last = job.lastOkAt ? `Its last good run was ${formatDay(businessDay(new Date(job.lastOkAt)))} ${businessTime(new Date(job.lastOkAt))} (Prague time).` : "It has not finished a run yet.";
  const message = {
    subject: `Shipment Tracker: ${job.name} has stopped`,
    text: [`${job.name} has stopped.`, "", last, `Until it runs again, ${job.means}.`, "", `It is shown on Trucking → Managers until it runs: ${appUrl()}/trucking/managers`, "Please pass this on to whoever looks after the app."].join("\n"),
  };
  for (const to of adminRecipientGroups(admins.filter((a) => a.role === "superadmin" || companies.has(a.companyId)))) {
    const { sent, error } = await sendEmail({ ...message, to });
    if (!sent) log.warn("trucking: admins not e-mailed of a stopped job", { job: job.key, error });
  }
}
