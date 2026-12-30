import type { interfaces } from "@/lib/api";
import { addDays, formatDate } from "@/lib/date";

// What a manager does from Shipments → Managers (Council Outlay 11, step 3) and Trucking → Managers (Council Outlay 16, step 8): hands jobs over, nudges the people of
// a job, dismisses a missed cut-off - and, on Settings → Users, is told how many jobs still name a person before
// that person is deactivated. The server decides each of them (apps/api shipments lib/handOver, lib/nudge,
// lib/cutoffDismissals); here are only the dialogs' own rules and words, so they say what the server will do.

/** A reason is asked for with every action: at least this many characters, at most the next (the server's rule). */
export const MIN_ACTION_REASON = 3;
export const MAX_ACTION_REASON = 500;
export const actionReasonOk = (reason: string): boolean => reason.trim().length >= MIN_ACTION_REASON && reason.trim().length <= MAX_ACTION_REASON;

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personEmail = (value: string | null | undefined) => (value ?? "").split(" — ")[0]!.trim().toLowerCase();

// ── Hand-over (D11) ──

/** The most jobs one hand-over takes (the server's limit). */
export const HAND_OVER_MAX_JOBS = 200;

/** A job as the hand-over dialog gets it: its people as stored. */
export interface HandOverJob {
  id: string;
  /** A master job, not a shipment: `jobNumber` is its MCZ number. */
  masterJob?: boolean;
  jobNumber: string;
  handledBy: string;
  holidayCover: string;
}

/** What the dialog's Holiday Cover choice is: left alone, set to somebody, or cleared. */
export type CoverChoice = "leave" | "set" | "clear";

/** What was picked in the dialog: `handledBy` "" leaves Handled By as it is. */
export interface HandOverChoice {
  handledBy: string;
  cover: CoverChoice;
  holidayCover: string;
}

/** Whom the jobs go to, as the server reads it: null leaves the field, "" clears the cover. */
export interface HandOverTarget {
  handledBy: string | null;
  holidayCover: string | null;
}

export function handOverTarget(choice: HandOverChoice): HandOverTarget {
  const handledBy = personEmail(choice.handledBy) || null;
  const cover = personEmail(choice.holidayCover);
  return { handledBy, holidayCover: choice.cover === "clear" ? "" : choice.cover === "set" && cover ? cover : null };
}

/** Why the hand-over cannot be sent yet, or null (the reason is checked on its own: actionReasonOk). */
export function handOverProblem(choice: HandOverChoice, jobs: number, masterJobs = 0): string | null {
  if (jobs + masterJobs === 0) return "No job is chosen";
  if (jobs > HAND_OVER_MAX_JOBS) return `At most ${HAND_OVER_MAX_JOBS} jobs go in one hand-over (${jobs} are chosen): choose fewer`;
  if (masterJobs > HAND_OVER_MAX_JOBS) return `At most ${HAND_OVER_MAX_JOBS} master jobs go in one hand-over (${masterJobs} are chosen): choose fewer`;
  if (choice.cover === "set" && !personEmail(choice.holidayCover)) return "Pick who covers, or leave the Holiday Cover as it is";
  const target = handOverTarget(choice);
  if (target.handledBy === null && target.holidayCover === null) return "Choose a new Handled By, a Holiday Cover, or both";
  return null;
}

/** One field of one job in the preview: what it holds and what it will hold. */
export interface HandOverFieldChange {
  from: string;
  to: string;
}

/** What the hand-over does to one job; both null when it is already so (the server then skips it). */
export interface HandOverPreviewRow {
  job: HandOverJob;
  handledBy: HandOverFieldChange | null;
  holidayCover: HandOverFieldChange | null;
}

/**
 * What will change, job by job. A person is compared by e-mail, as the server compares (an old value with a
 * name after it counts as that person), so the preview and the answer agree on what is "already so".
 */
export function handOverPreview(jobs: readonly HandOverJob[], target: HandOverTarget): HandOverPreviewRow[] {
  return jobs.map((job) => ({
    job,
    handledBy: target.handledBy !== null && personEmail(job.handledBy) !== target.handledBy ? { from: job.handledBy.trim(), to: target.handledBy } : null,
    holidayCover:
      target.holidayCover !== null && personEmail(job.holidayCover) !== target.holidayCover ? { from: job.holidayCover.trim(), to: target.holidayCover } : null,
  }));
}

/** Who is Handled By on every one of the jobs already, by e-mail: the one person handing them over to changes nothing (SHP-2949). "" when they are not all one person's. */
export function handledByOfAll(jobs: readonly HandOverJob[]): string {
  const [first, ...others] = jobs.map((job) => personEmail(job.handledBy));
  return first && others.every((email) => email === first) ? first : "";
}

/** The jobs of a preview that change at all. */
export const handOverChanging = (rows: readonly HandOverPreviewRow[]): HandOverJob[] => rows.filter((r) => r.handledBy || r.holidayCover).map((r) => r.job);

const jobsWord = (n: number) => `${n} job${n === 1 ? "" : "s"}`;
const masterJobsWord = (n: number) => `${n} master job${n === 1 ? "" : "s"}`;
const both = (jobs: number, masterJobs: number): string => [jobs || !masterJobs ? jobsWord(jobs) : "", masterJobs ? masterJobsWord(masterJobs) : ""].filter(Boolean).join(" and ");

export const masterJobsIn = (jobs: readonly HandOverJob[]): number => jobs.filter((j) => j.masterJob).length;
/** "12 jobs and 3 master jobs"; a kind there is none of is left out. */
export const jobsInWords = (jobs: readonly HandOverJob[]): string => both(jobs.length - masterJobsIn(jobs), masterJobsIn(jobs));

/**
 * The request: a field left alone is left out, so the server leaves it alone too. `shown` carries the people each
 * job had in the preview (mock test S20-123): a job somebody changed since is left as they made it, not overwritten.
 */
export function handOverRequest(
  jobs: readonly HandOverJob[],
  target: HandOverTarget,
  reason: string,
): {
  shipmentIds: string[];
  masterJobIds?: string[];
  handledBy?: string;
  holidayCover?: string;
  reason: string;
  shown: Record<string, { handledBy: string; holidayCover: string }>;
} {
  return {
    shipmentIds: jobs.filter((j) => !j.masterJob).map((j) => j.id),
    ...(masterJobsIn(jobs) ? { masterJobIds: jobs.filter((j) => j.masterJob).map((j) => j.id) } : {}),
    ...(target.handledBy !== null ? { handledBy: target.handledBy } : {}),
    ...(target.holidayCover !== null ? { holidayCover: target.holidayCover } : {}),
    reason: reason.trim(),
    shown: Object.fromEntries(jobs.map((j) => [j.id, { handledBy: j.handledBy, holidayCover: j.holidayCover }])),
  };
}

/** What a hand-over did (HandOverResult). */
interface HandedOver {
  changed: number;
  skipped: readonly unknown[];
  masterJobsChanged?: number;
  masterJobsSkipped?: readonly unknown[];
}

const leftOf = (result: HandedOver): number => result.skipped.length + (result.masterJobsSkipped?.length ?? 0);
const changedOf = (result: HandedOver): number => result.changed + (result.masterJobsChanged ?? 0);

/** The answer in one sentence: "3 jobs and 1 master job handed over, 1 left as it was". */
export function handOverResultText(result: HandedOver): string {
  const changed = changedOf(result) > 0 ? `${both(result.changed, result.masterJobsChanged ?? 0)} handed over` : "No job was changed";
  const left = leftOf(result);
  return left > 0 ? `${changed}, ${left} left as ${left === 1 ? "it was" : "they were"}` : changed;
}

// ── Nudge (D17) ──

/** The longest to-do a nudge takes (the server's limit). */
export const NUDGE_MAX_TEXT = 300;

/**
 * The working day after `day` (YYYY-MM-DD): Saturdays and Sundays are skipped. Only the dialog's first offer of a
 * due date - public holidays are not looked up for it, and the manager picks any day from today on.
 */
export function nextWorkingDay(day: string): string {
  let next = addDays(day, 1);
  while ([0, 6].includes(new Date(`${next}T00:00:00Z`).getUTCDay())) next = addDays(next, 1);
  return next;
}

/** Why the nudge cannot be sent yet, or null. `today` is the company's day (the server refuses an earlier one). */
export function nudgeProblem(nudge: { text: string; dueDate: string; handledBy: string }, today: string): string | null {
  if (!personEmail(nudge.handledBy)) return "Name somebody in Handled By first";
  if (!nudge.text.trim()) return "Say what has to be done";
  if (nudge.text.trim().length > NUDGE_MAX_TEXT) return `At most ${NUDGE_MAX_TEXT} characters`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nudge.dueDate)) return "Say by when it has to be done";
  if (nudge.dueDate < today) return "The due date has passed: choose today or a later day";
  return null;
}

/**
 * Who was told of a nudge: the job's Handled By and Holiday Cover as far as they are users, tagged in the chat
 * line. The server refuses a nudge nobody could be told of, so there is always somebody.
 */
export const nudgeToldText = (told: readonly string[]): string => `Told under the bell: ${told.join(", ") || "nobody"}`;

// ── Dismissing a missed cut-off ──

export const CUTOFF_KEYS = ["closingDate", "vgmClosing", "siClosing", "amsDeadline", "isfDeadline"] as const;
export type CutoffKey = (typeof CUTOFF_KEYS)[number];

/** What a cut-off is called (the server's own names of them). */
export const CUTOFF_NAMES: Record<CutoffKey, string> = {
  closingDate: "Closing",
  vgmClosing: "VGM",
  siClosing: "SI",
  amsDeadline: "AMS",
  isfDeadline: "ISF",
};

/** A cut-off's name by its key; the key itself when it is none of the five. */
export const cutoffName = (key: string): string => CUTOFF_NAMES[key as CutoffKey] ?? key;

/** A standing dismissal in one line: "Closing 16.11.2026". */
export const dismissalTitle = (d: { cutoff: string; cutoffDate: string }): string => `${cutoffName(d.cutoff)} ${formatDate(d.cutoffDate)}`.trim();

// ── Settings → Users: the jobs a person still handles (D13) ──

export const HANDLED_BY_COUNT_NOT_READ = "How many jobs this person handles could not be read";
export const HANDLES_NO_JOB = "No active job or master job names this person in Handled By or Holiday Cover.";

/** What the server counts of a person (HandledByCount). */
interface HandledByNamed {
  handledBy: number;
  covers: number;
  masterHandledBy?: number;
  masterCovers?: number;
}

const jobsNaming = (n: number) => `${n} active job${n === 1 ? " names" : "s name"} this person`;

/**
 * The warning before a user is deactivated, or null when no active job names them. The deactivation is never
 * held up by it. A job the person handles stays with them, URGENT on Shipments → Managers ("Handled By is not a
 * user"), until a manager hands it over. A job they only cover says it on Shipments → Managers too ("Holiday Cover
 * is not a user") until its cover is changed: said apart, in so many words (S16). Master jobs give no such signal: they
 * are said in a sentence of their own, with where they are handed over.
 */
export function handledByWarning(count: HandledByNamed): string | null {
  const { handledBy: n, covers: m } = count;
  const handled = n > 0 ? `${jobsNaming(n)} in Handled By: ${n === 1 ? "it stays" : "they stay"} URGENT on Shipments → Managers until handed over` : "";
  const covered =
    m > 0
      ? `${m} active job${m === 1 ? " has" : "s have"} this person as Holiday Cover: ${m === 1 ? "it" : "they"} will show "Holiday Cover is not a user" on Shipments → Managers until changed`
      : "";
  const onMasterJobs = [
    count.masterHandledBy ? `${masterJobsWord(count.masterHandledBy)} in Handled By` : "",
    count.masterCovers ? `${masterJobsWord(count.masterCovers)} in Holiday Cover` : "",
  ].filter(Boolean);
  const masterJobs = onMasterJobs.length ? `This person is named on ${onMasterJobs.join(" and on ")}: a manager hands them over on Shipments → Managers, Team` : "";
  return [handled, covered, masterJobs].filter(Boolean).join(". ") || null;
}

// ── Handing over all of a person's jobs (X9, K18) ──

/** The Team row's action: "Hand over all 12 active jobs and 3 master jobs…" ("…the 1 active job…" for one alone). */
export function handOverAllLabel(active: number, masterJobs = 0): string {
  const what = [active > 0 || !masterJobs ? `${active} active job${active === 1 ? "" : "s"}` : "", masterJobs ? masterJobsWord(masterJobs) : ""].filter(Boolean).join(" and ");
  return `Hand over ${active + masterJobs === 1 ? "the" : "all"} ${what}…`;
}

/** Whether a Team row offers to hand over all its jobs: a person (never the jobs nobody handles) with an active job or a master job here. */
export const canHandOverAll = (row: { nobody: boolean; active: number; masterJobs?: number | null }): boolean => !row.nobody && (row.active > 0 || (row.masterJobs ?? 0) > 0);

/**
 * What the dialog says of the jobs the server listed for the person: all of them, or the first 200 when there are
 * more (one hand-over takes 200: the rest are handed over by doing it again). `scope`: the mode and direction they
 * were listed in, "" for all.
 */
export function handOverAllNote(
  listed: { jobs: readonly unknown[]; total: number; masterJobs?: readonly unknown[]; masterJobsTotal?: number },
  person: string,
  scope: string,
  opts: { as?: "handledBy" | "holidayCover"; changing?: boolean } = {},
): string {
  const masterJobs = listed.masterJobsTotal ?? 0;
  if (masterJobs === 0) return jobsNote(listed, person, scope, opts);
  const cut = masterJobs > (listed.masterJobs?.length ?? 0);
  const which = `${masterJobsWord(masterJobs)} ${opts.as === "holidayCover" ? "they cover" : "they handle"}${opts.changing ? " that this changes" : ""}`;
  const theirs = cut ? `${listed.masterJobs?.length ?? 0} of the ${which}: hand over the rest the same way once these are done.` : `${masterJobs === 1 ? "The" : "All"} ${which}, not Done yet.`;
  return listed.total === 0 ? `${theirs} No active job${opts.changing ? " changes" : ` with ${person}`}.` : `${jobsNote(listed, person, scope, opts)} With them: ${theirs.charAt(0).toLowerCase()}${theirs.slice(1)}`;
}

function jobsNote(listed: { jobs: readonly unknown[]; total: number }, person: string, scope: string, opts: { as?: "handledBy" | "holidayCover"; changing?: boolean }): string {
  const role = opts.as === "holidayCover" ? "as Holiday Cover" : "in Handled By";
  // Once a new Handled By or cover is chosen, the server lists only the jobs it changes (n25).
  const of = `active job${listed.total === 1 ? "" : "s"} with ${person} ${role}${scope ? ` (${scope})` : ""}${opts.changing ? " that this changes" : ""}`;
  if (listed.total > listed.jobs.length) {
    return `${listed.jobs.length} of ${listed.total} ${of}: at most ${HAND_OVER_MAX_JOBS} go in one hand-over. Hand over the rest the same way once these are done.`;
  }
  if (opts.changing && listed.total === 0) return `No active job with ${person} ${role}${scope ? ` (${scope})` : ""} changes: they are all so already.`;
  // One job reads as one, not "All 1 active job…, quiet ones too" (mock test of 21 Nov).
  if (listed.total === 1) return `The one ${of} - whether or not it has a signal on the cards.`;
  return `All ${listed.total} ${of}, quiet ones too - not only those with a signal on the cards.`;
}

// ── Replacing a person as Holiday Cover (P12) ──

/** The Team row's action for the jobs the person covers: "Replace as Holiday Cover on 4 jobs and 1 master job…". */
export const replaceCoverLabel = (covers: number, masterCovers = 0): string => `Replace as Holiday Cover on ${both(covers, masterCovers)}…`;

/** Whether a Team row offers it: a person (never the jobs nobody handles) who covers an active job or a master job here. */
export const canReplaceCover = (row: { nobody: boolean; covers: number; masterCovers?: number | null }): boolean => !row.nobody && (row.covers > 0 || (row.masterCovers ?? 0) > 0);

/**
 * Shipments → Managers' Team tab, where the person's row offers "Hand over all N active jobs…" (and "Replace as
 * Holiday Cover…" for the jobs they cover) - every active job, quiet ones too. The Cockpit narrowed to them would
 * show only the jobs with a signal (S16). Null when no active job or master job names them: there is nothing to hand over.
 * `email` is kept for the callers; the Team tab lists everybody.
 */
export const handledByJobsHref = (_email: string, count: { handledBy: number; covers?: number; masterHandledBy?: number; masterCovers?: number }): string | null =>
  count.handledBy + (count.covers ?? 0) + (count.masterHandledBy ?? 0) + (count.masterCovers ?? 0) > 0 ? "/shipments/managers?tab=team" : null;

// ── What a row offers, and what is said afterwards ──

/** A nudge is a to-do for whoever handles the job: with nobody in Handled By there is nobody to nudge (the server refuses it). */
export const canNudge = (row: { handledBy: string }): boolean => row.handledBy.trim() !== "";

/** What the menu says under a "Nudge…" it cannot offer. */
export const NUDGE_NEEDS_HANDLED_BY = "Nobody in Handled By: hand the job over first";

/** What is said after an action. "info" for one that changed nothing: not a failure, but not done either. */
export interface ActionToast {
  tone: "success" | "info";
  text: string;
}

/** After a hand-over: how many jobs changed, and how many were left as they were (the dialog said why). */
export function handOverToast(result: HandedOver | null | undefined): ActionToast {
  if (!result) return { tone: "success", text: "Handed over" };
  const left = leftOf(result);
  const leftText = left === 0 ? "" : left === 1 ? "1 job left as it was" : `${left} jobs left as they were`;
  if (changedOf(result) === 0) return { tone: "info", text: leftText ? `No job was changed: ${leftText}` : "No job was changed" };
  return { tone: "success", text: [`${both(result.changed, result.masterJobsChanged ?? 0)} handed over`, leftText].filter(Boolean).join(", ") };
}

/** After a nudge: the to-do is on the job, and who has it under their bell. */
export function nudgeToast(jobNumber: string, result: Pick<interfaces.NudgeResult, "told"> | null | undefined): ActionToast {
  const on = jobNumber ? ` on ${jobNumber}` : "";
  if (!result) return { tone: "success", text: `Nudge left${on}` };
  if (result.told.length === 0) return { tone: "info", text: `To-do left${on}, but nobody has it under their bell: Handled By and Holiday Cover are not users` };
  return { tone: "success", text: `To-do left${on}; under the bell of ${result.told.join(" and ")}` };
}
