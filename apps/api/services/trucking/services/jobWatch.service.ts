import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { adminRecipientGroups } from "../../../lib/adminRecipients";
import { appUrl } from "../../../lib/appUrl";
import { businessDay, businessTime } from "../../../lib/businessDate";
import { EMAIL_DISABLED, sendEmail } from "../../../lib/email";
import type { TruckingStuckJob } from "../interfaces/managers.interfaces";
import { formatDay } from "../lib/format";
import { WATCHED, missedJobs, stuckJobs, type WatchedJob } from "../lib/jobWatch";
import { jobMissRepository } from "../repositories/jobMiss.repository";
import { jobRunRepository } from "../repositories/jobRun.repository";
import { retentionRepository } from "../repositories/retention.repository";

// A scheduled job that stops tells somebody (Owl Council 4, K35 (b)): a red line on every manager's Cockpit, and one
// e-mail to the admins. A stopped job cannot say so itself, so each of them looks after the others: the one that runs
// every minute sees a daily one missing, and the daily ones see that one. Should all stop at once, the red line is left:
// the Cockpit works it out on its own. A daily job that gets through the other companies but not one has not stopped:
// that company alone is told, on its own Cockpit and to its own admins (jobMiss). E-mails go out once lib/email has a
// provider; until then they are only logged.

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/**
 * Runs a scheduled job and notes how it ended. Noting never fails the job, and the job's failure is still the caller's.
 * A daily job that goes company by company answers the companies it missed: it got through the others, so the run is a
 * good one, and each company missed is noted apart (jobMiss), to be told to that company alone. One that missed every
 * company throws instead: no run at all.
 */
export async function runWatched(job: WatchedJob, run: () => Promise<readonly string[] | void>): Promise<void> {
  const note = async (what: () => Promise<void>) => {
    try {
      await what();
    } catch (err) {
      log.error(err, "trucking: a scheduled job's run was not noted", { job });
    }
  };
  try {
    const missed = await run();
    const at = new Date();
    if (missed) await note(async () => jobMissRepository.settle(job, missed, (await jobRunRepository.all()).find((r) => r.job === job)?.lastOkAt ?? null, at));
    await note(() => jobRunRepository.ok(job, at));
  } catch (err) {
    await note(() => jobRunRepository.failed(job, errorText(err), new Date()));
    throw err;
  } finally {
    await note(() => tellOfStuck(new Date()));
  }
}

/**
 * The jobs that stopped, shown on every company's Cockpit, and those that run but went without this company, shown on
 * its own only. A job that stopped is not said twice.
 */
export async function readStuckJobs(companyId: string, now = new Date()): Promise<TruckingStuckJob[]> {
  const [runs, misses] = await Promise.all([jobRunRepository.all(), jobMissRepository.of(companyId)]);
  const stopped = stuckJobs(runs, now);
  const keys = new Set(stopped.map((j) => j.key));
  return [...stopped, ...missedJobs(misses.filter((m) => !keys.has(m.job)), now)];
}

/**
 * Once for each stop: a job told of is told of again only after it ran in between; a company a job went without, again
 * only after a run did its part in between. A telling that reached nobody gives its claim back, so the next run tries again.
 */
export async function tellOfStuck(now: Date): Promise<void> {
  await jobRunRepository.expect(WATCHED, now);
  const stopped = stuckJobs(await jobRunRepository.all(), now);
  for (const job of stopped) {
    if (!(await jobRunRepository.claimTelling(job.key as WatchedJob, now))) continue;
    log.error("trucking: a scheduled job stopped", { job: job.key, lastOkAt: job.lastOkAt });
    await tellOnce(() => tellAdmins(job), () => jobRunRepository.untell(job.key as WatchedJob));
  }
  const keys = new Set(stopped.map((j) => j.key));
  for (const miss of await jobMissRepository.untold()) {
    if (keys.has(miss.job)) continue;
    const [job] = missedJobs([miss], now);
    if (!job || !(await jobMissRepository.claimTelling(miss.job, miss.companyId, now))) continue;
    log.error("trucking: a scheduled job went without a company", { job: miss.job, companyId: miss.companyId, lastOkAt: job.lastOkAt });
    await tellOnce(() => tellCompany(job, miss.companyId), () => jobMissRepository.untell(miss.job, miss.companyId));
  }
}

/** Tells of a stop claimed; when the telling fails or reaches nobody, the claim is given back. */
async function tellOnce(tell: () => Promise<boolean>, giveBack: () => Promise<void>): Promise<void> {
  let told = false;
  try {
    told = await tell();
  } finally {
    if (!told) await giveBack();
  }
}

const when = (at: string) => `${formatDay(businessDay(new Date(at)))} ${businessTime(new Date(at))} (Prague time)`;
const PASS_ON = "Please pass this on to whoever looks after the app.";
const SHOWN_AT = () => `It is shown on Trucking → Managers until it runs: ${appUrl()}/trucking/managers`;

/** Sends each message; told when one went out, or when e-mail is off (then the log and the Cockpit say it), or there is nobody to write to. */
async function sendAll(job: TruckingStuckJob, messages: { to: string[]; subject: string; text: string }[]): Promise<boolean> {
  let told = !messages.length;
  for (const message of messages) {
    const { sent, error } = await sendEmail(message);
    if (sent || error === EMAIL_DISABLED) told = true;
    if (!sent) log.warn("trucking: admins not e-mailed of a stopped job", { job: job.key, error });
  }
  return told;
}

/** The admins of the companies that use Trucking, a message to each company's, and the superadmins. */
async function tellAdmins(job: TruckingStuckJob): Promise<boolean> {
  const companies = new Set(await retentionRepository.companiesWithData());
  const { admins } = await auth.adminContacts();
  const last = job.lastOkAt ? `Its last good run was ${when(job.lastOkAt)}.` : "It has not finished a run yet.";
  const message = {
    subject: `Shipment Tracker: ${job.name} has stopped`,
    text: [`${job.name} has stopped.`, "", last, `Until it runs again, ${job.means}.`, "", SHOWN_AT(), PASS_ON].join("\n"),
  };
  return sendAll(
    job,
    adminRecipientGroups(admins.filter((a) => a.role === "superadmin" || companies.has(a.companyId))).map((to) => ({ ...message, to })),
  );
}

/** A job that went without one company: that company's admins, and the superadmins (who look after the app) with the company named. */
async function tellCompany(job: TruckingStuckJob, companyId: string): Promise<boolean> {
  const { admins } = await auth.adminContacts();
  const last = job.lastOkAt ? `The last run that did it was ${when(job.lastOkAt)}.` : "No run has done it yet.";
  const text = (whose: string) =>
    [`${job.name} runs for the other companies, but has not been done for ${whose}.`, "", last, `Until it is, ${job.means}.`, "", SHOWN_AT(), PASS_ON].join("\n");
  const own = admins.filter((a) => a.role !== "superadmin" && a.companyId === companyId).map((a) => a.email);
  const supers = admins.filter((a) => a.role === "superadmin").map((a) => a.email);
  return sendAll(job, [
    ...(own.length ? [{ to: own, subject: `Shipment Tracker: ${job.name} has not been done for your company`, text: text("your company") }] : []),
    ...(supers.length ? [{ to: supers, subject: `Shipment Tracker: ${job.name} has not been done for one company`, text: text(`the company ${companyId}`) }] : []),
  ]);
}
