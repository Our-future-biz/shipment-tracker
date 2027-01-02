import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { companyUsers, requireUserEmail, type CompanyUser } from "../../../lib/companyUsers";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import type { HandOverJobItem, HandOverJobsAnswer, HandOverResult, HandOverSkipped, HandOverSkippedMasterJob, HandledByCount, OpsCockpitDirection, OpsCockpitMode } from "../interfaces/interfaces";
import {
  ALREADY_SO,
  CHANGED_MEANWHILE,
  HAND_OVER_FIELD,
  HAND_OVER_MAX_IDS_SENT,
  HAND_OVER_MAX_JOBS,
  JOB_NOT_FOUND,
  MASTER_JOB_NOT_FOUND,
  MAX_HAND_OVER_REASON,
  MIN_HAND_OVER_REASON,
  asShown,
  handOverChange,
  handOverLine,
  listTarget,
  stillAsDecided,
  type HandOverShown,
  type HandOverTarget,
} from "../lib/handOver";
import { inDirection, inMode } from "../lib/managersCockpit";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { PERSON_FIELDS } from "../lib/people";
import { personEmail } from "../lib/shipmentEditRule";
import { handOverJobsRepository } from "../repositories/handOverJobs.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { masterJobHouseKindsRepository } from "../repositories/masterJobHouseKinds.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import { masterJobService } from "./masterJob.service";
import { asItGoes } from "./masterJobState.service";
import { shipmentService, type StillHolds } from "./shipment.service";

/** What a hand-over asks for, as the request sends it. */
export interface HandOverInput {
  shipmentIds: string[];
  /** Master jobs handed over with them, or by themselves. */
  masterJobIds?: string[];
  /** The new Handled By (a user's e-mail); left out or "" leaves Handled By as it is - a hand-over never leaves a job with nobody. */
  handledBy?: string;
  /** The new Holiday Cover (a user's e-mail), or "" to clear it; left out leaves it as it is. */
  holidayCover?: string;
  reason: string;
  /**
   * The people each job had in the dialog's preview, by its id (mock test S20-123): a job whose
   * Handled By / Holiday Cover is no longer so is left as it is. Left out (or a job missing), not checked.
   */
  shown?: Record<string, HandOverShown>;
}

/** A job or master job left as it was: its number, "" when it was not found, and why. */
interface LeftAsItWas {
  number: string;
  why: string;
}

// Jobs changed side by side: each is its own write turn on its own row, so they do not wait for
// one another - and 200 one after another would keep the manager waiting.
const AT_ONCE = 5;

// Handing many jobs over (lib/handOver), and counting the jobs a person still has before they are
// deactivated. Managers only: the endpoints check the role (requireRole) and hand the manager over
// as `actor`, or their company.
class HandOverService {
  /**
   * Changes Handled By and / or Holiday Cover on each job through the shipment service's update, as
   * the manager - the very write an edit of the two fields on the job makes, so its checks, its
   * history lines and the bell of whoever now covers the job are the same - with one more history
   * line, in the same write turn, saying it was a hand-over and why. The turn checks first that the
   * job still has the people it was read with: one changed meanwhile is left as it is, with no line.
   * A job that can't be changed is left as it is and named with the reason; the others go on.
   */
  async handOver(actor: Actor, input: HandOverInput): Promise<HandOverResult> {
    const reason = (input.reason ?? "").trim();
    const sent = Array.isArray(input.shipmentIds) ? input.shipmentIds : [];
    const sentMasterJobs = Array.isArray(input.masterJobIds) ? input.masterJobIds : [];
    const tooMany = `At most ${HAND_OVER_MAX_JOBS} jobs can be handed over at once`;
    const tooManyMasterJobs = `At most ${HAND_OVER_MAX_JOBS} master jobs can be handed over at once`;
    // Bounded as sent, before anything is done with the list: a job named over and over is not a way past the cap.
    if (sent.length > HAND_OVER_MAX_IDS_SENT) throw APIError.invalidArgument(tooMany);
    if (sentMasterJobs.length > HAND_OVER_MAX_IDS_SENT) throw APIError.invalidArgument(tooManyMasterJobs);
    // What the preview showed is read only for the jobs asked for, but bounded as sent all the same: one
    // entry per job, as many as the list may carry (review of system-22).
    if (input.shown && Object.keys(input.shown).length > HAND_OVER_MAX_IDS_SENT) throw APIError.invalidArgument(tooMany);
    const ids = [...new Set(sent)];
    const masterJobIds = [...new Set(sentMasterJobs)];
    if (ids.length + masterJobIds.length === 0) throw APIError.invalidArgument("Choose at least one job to hand over");
    if (ids.length > HAND_OVER_MAX_JOBS) throw APIError.invalidArgument(tooMany);
    if (masterJobIds.length > HAND_OVER_MAX_JOBS) throw APIError.invalidArgument(tooManyMasterJobs);
    if (reason.length < MIN_HAND_OVER_REASON) throw APIError.invalidArgument("Say why the jobs are handed over");
    if (reason.length > MAX_HAND_OVER_REASON) throw APIError.invalidArgument(`The reason is too long (at most ${MAX_HAND_OVER_REASON} characters)`);
    const givesHandledBy = !!(input.handledBy ?? "").trim();
    const givesCover = input.holidayCover !== undefined;
    if (!givesHandledBy && !givesCover) throw APIError.invalidArgument("Choose a new Handled By, a Holiday Cover, or both");

    // The people are checked once, by the rule the single edit uses: a name that is no user of the
    // company refuses the whole hand-over, rather than every job one by one.
    const users = await this.users();
    const target: HandOverTarget = {
      handledBy: givesHandledBy ? requireUserEmail(input.handledBy, PERSON_FIELDS.personInCharge, users) : null,
      holidayCover: givesCover ? requireUserEmail(input.holidayCover, PERSON_FIELDS.holidayCover, users) : null,
    };

    const jobs = await this.each(ids, (id) => this.one(actor, id, target, reason, shownOf(input.shown, id)));
    const masterJobs = await this.each(masterJobIds, (id) => this.oneMasterJob(actor, id, target, reason, shownOf(input.shown, id)));
    return {
      changed: jobs.changed,
      skipped: jobs.skipped.map(({ id, number, why }): HandOverSkipped => ({ shipmentId: id, jobNumber: number, why })),
      masterJobsChanged: masterJobs.changed,
      masterJobsSkipped: masterJobs.skipped.map(({ id, number, why }): HandOverSkippedMasterJob => ({ masterJobId: id, mczNumber: number, why })),
    };
  }

  /** A few at once; those left as they were in the order they were asked for, whichever finished first. */
  private async each(ids: readonly string[], change: (id: string) => Promise<LeftAsItWas | null>): Promise<{ changed: number; skipped: ({ id: string } & LeftAsItWas)[] }> {
    const skipped: ({ id: string } & LeftAsItWas)[] = [];
    let changed = 0;
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const left = await change(id);
        if (left === null) changed++;
        else skipped.push({ id, ...left });
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, ids.length) }, worker));
    skipped.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return { changed, skipped };
  }

  // One job: null when it was changed, else why it was left as it is. Never throws.
  private async one(actor: Actor, id: string, target: HandOverTarget, reason: string, shown?: HandOverShown): Promise<LeftAsItWas | null> {
    let number = "";
    try {
      const job = isUuid(id) ? await shipmentRepository.getByIdForCompany(id, actor.companyID) : null;
      if (!job) return { number, why: JOB_NOT_FOUND };
      number = job.jobNumber ?? "";
      // First: the same hand-over sent again after a lost answer finds its own work, nobody else's.
      const change = handOverChange(job, target);
      if (!change) return { number, why: ALREADY_SO };
      // A job changed since the preview would otherwise be handed over on top of a change the manager never saw (mock test S20-123).
      if (!asShown(job, shown, target)) return { number, why: CHANGED_MEANWHILE };
      // Checked again in the write turn: the line names `job`'s people as "from", so it is written
      // only while they are still the ones the write replaces (lib/handOver stillAsDecided).
      const asDecided: StillHolds = (current) => {
        if (!stillAsDecided(current, job, change)) throw APIError.aborted(CHANGED_MEANWHILE);
      };
      await shipmentService.update(id, actor.companyID, change, actor.userID, actor.role, undefined, asDecided, {
        history: [{ field: HAND_OVER_FIELD, oldValue: null, newValue: handOverLine(job, change, reason) }],
      });
      return null;
    } catch (err) {
      // A refusal of the edit itself is the reason as the job's own page would give it.
      if (err instanceof APIError) return { number, why: err.message };
      log.error(err, "hand-over: a job could not be changed", { shipmentId: id });
      return { number, why: "Could not be changed just now: try this job again" };
    }
  }

  /**
   * One master job, as `one` a job: through its own update, held to the people it was read with, the hand-over's line in
   * the same write. Its shipments keep theirs: they are handed over as jobs.
   */
  private async oneMasterJob(actor: Actor, id: string, target: HandOverTarget, reason: string, shown?: HandOverShown): Promise<LeftAsItWas | null> {
    let number = "";
    try {
      const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, actor.companyID) : null;
      if (!masterJob) return { number, why: MASTER_JOB_NOT_FOUND };
      number = masterJob.mczNumber;
      const change = handOverChange(masterJob, target);
      if (!change) return { number, why: ALREADY_SO };
      if (!asShown(masterJob, shown, target)) return { number, why: CHANGED_MEANWHILE };
      const expected = Object.fromEntries((Object.keys(change) as (keyof typeof change)[]).map((field) => [field, masterJob[field]]));
      const line = { field: MASTER_JOB_EVENTS.handOver, oldValue: null, newValue: handOverLine(masterJob, change, reason) };
      await masterJobService.update(id, actor.companyID, change, actor.userID, actor, {
        expected,
        alsoWrite: (tx) => masterJobHistoryRepository.add(tx, { companyId: actor.companyID, masterJobId: id, userId: actor.userID }, [line]),
      });
      return null;
    } catch (err) {
      if (err instanceof APIError) return { number, why: err.code === "aborted" ? CHANGED_MEANWHILE : err.message };
      log.error(err, "hand-over: a master job could not be changed", { masterJobId: id });
      return { number, why: "Could not be changed just now: try this master job again" };
    }
  }

  /**
   * How many ACTIVE jobs, and master jobs, name this person in Handled By, and how many in Holiday Cover - the Users
   * page's warning before a user is deactivated (D13), so the jobs can be handed over. `email` as
   * sent, any case.
   */
  async handledByCount(companyId: string, email: string): Promise<HandledByCount> {
    const asked = (email ?? "").trim().toLowerCase();
    // "nobody" is the list filter's word for the jobs nobody handles: no person to count.
    if (!asked || asked === "nobody") throw APIError.invalidArgument("email is required: the person's e-mail");
    const [jobs, masterJobs] = await Promise.all([shipmentRepository.handledByCounts(companyId, asked), handOverJobsRepository.masterJobCounts(companyId, asked)]);
    return { ...jobs, masterHandledBy: masterJobs.handledBy, masterCovers: masterJobs.covers };
  }

  /**
   * A person's active jobs by Handled By - or, `as: "holidayCover"`, the jobs they cover (P12) - for handing
   * them all over at once (X9, K18): every one, quiet ones too - not only those the cockpit's cards show - in
   * the mode and direction asked, the oldest first and at most as many as one hand-over takes, with how many
   * there are in all. With the hand-over's `to` chosen, only the jobs it would change (n25): a cover given to
   * 240 jobs whose first 200 have it already lists the other 40. The person's master jobs that are not Done come
   * with them, picked by the same filters and `to`. The hand-over itself goes through handOver()
   * as any other. E-mails as sent, any case.
   */
  async jobsOf(
    companyId: string,
    email: string,
    filter: { mode?: string; direction?: string } = {},
    opts: { as?: "handledBy" | "holidayCover"; to?: { handledBy?: string; holidayCover?: string } } = {},
  ): Promise<HandOverJobsAnswer> {
    const asked = (email ?? "").trim().toLowerCase();
    const as = opts.as ?? "handledBy";
    // The jobs nobody handles have nobody to hand them over from: those are handed over one by one, or ticked.
    if (!asked || asked === "nobody") throw APIError.invalidArgument(`${as === "holidayCover" ? "coveredBy" : "handledBy"} is required: the person's e-mail`);
    const who = as === "holidayCover" ? { holidayCover: asked } : { handledBy: asked };
    const target = listTarget(opts.to);
    const [{ jobs, total }, masterJobs] = await Promise.all([
      handOverJobsRepository.ofPerson(companyId, who, filter, HAND_OVER_MAX_JOBS, target),
      this.masterJobsOf(companyId, asked, as, filter, target),
    ]);
    const item = (number: string, j: { id: string; personInCharge: string; holidayCover: string }): HandOverJobItem => ({ id: j.id, jobNumber: number, handledBy: j.personInCharge, holidayCover: j.holidayCover });
    return {
      jobs: jobs.map((j) => item(j.jobNumber, j)),
      total,
      masterJobs: masterJobs.slice(0, HAND_OVER_MAX_JOBS).map((m) => item(m.mczNumber, m)),
      masterJobsTotal: masterJobs.length,
    };
  }

  /** The person's master jobs that are not Done, in the mode and direction the Team tab counts them by (lib/managersCockpit). */
  private async masterJobsOf(companyId: string, email: string, as: "handledBy" | "holidayCover", filter: { mode?: string; direction?: string }, target: HandOverTarget | null): Promise<MasterJobRecord[]> {
    const mine = (await handOverJobsRepository.openMasterJobs(companyId)).filter(
      (m) => personEmail(as === "holidayCover" ? m.holidayCover : m.personInCharge) === email && (!target || handOverChange(m, target) !== null),
    );
    const { mode = "all", direction = "all" } = filter;
    if (mine.length === 0 || (mode === "all" && direction === "all")) return mine;
    const houses = await masterJobHouseKindsRepository.ofMasterJobs(mine.map((m) => m.id), companyId);
    return mine.filter((m) => {
      const { freightMode, tradeDirection } = asItGoes(m, houses.get(m.id) ?? []);
      return inMode({ freightMode, tradeDirection, department: "" }, mode as OpsCockpitMode) && inDirection({ tradeDirection }, direction.trim().toLowerCase() as OpsCockpitDirection);
    });
  }

  private async users(): Promise<CompanyUser[]> {
    try {
      return await companyUsers();
    } catch (err) {
      log.warn(err, "hand-over: the company's users could not be read");
      throw APIError.unavailable("The company's users could not be read just now - try again in a moment");
    }
  }
}

// The preview's people for one job, when the page sent them as strings (anything else: not checked).
function shownOf(shown: HandOverInput["shown"], id: string): HandOverShown | undefined {
  const one = shown && Object.prototype.hasOwnProperty.call(shown, id) ? shown[id] : undefined;
  return one && typeof one.handledBy === "string" && typeof one.holidayCover === "string" ? one : undefined;
}

export const handOverService = new HandOverService();
