import { businessDay } from "../../../lib/businessDate";
import { dayOffWord } from "../../../lib/workingDays";
import type { AnyClaimStatus } from "../interfaces/interfaces";
import { claimCarrierOf, claimDeadlines, TIME_LIMITS_OFF, type ClaimJob, type ClaimTimeLimits } from "./claimTimeLimits";
import { CLAIM_NOTICE_URGENT_DAYS_BEFORE, CLAIM_OPEN_ATTENTION_DAYS, CLAIM_SUIT_ATTENTION_DAYS, CLAIM_SUIT_URGENT_DAYS } from "./cockpitThresholds";
import type { OpsSignal } from "./managersCockpit";
import { workingDayEnd } from "./managersCockpitExtra";

// The cargo claims' signals on Shipments → Managers (Council Outlay 11, D21), family "claim". Pure;
// tested in tests/managersCockpitClaims.test.ts. A claim on costs is the Money tab's
// (lib/managersMoney cost_claim), not this file's.
//
// With the company's claim time limits switched on (lib/claimTimeLimits), per open cargo claim:
//   ATTENTION  from its creation while the carrier is not notified ("notice by dd.mm.", when the
//              job's delivery - else its ATA - says when that is)
//   URGENT     from CLAIM_NOTICE_URGENT_DAYS_BEFORE working day before the notice deadline (D6: a
//              Monday deadline from the Friday before), and once it passed
//   URGENT     the carrier was notified after the deadline, until a manager confirms that the insurer
//              knows (Owl Council 4, K26): a late notice can cost the claim and the cover
//   ATTENTION  the suit time bar CLAIM_SUIT_ATTENTION_DAYS calendar days ahead, URGENT at
//              CLAIM_SUIT_URGENT_DAYS and once it passed - until the claim is settled, rejected or
//              withdrawn (a time bar of months is counted in calendar days, as the law counts it)
// Switched off (the default: the numbers are not confirmed with the insurer) none of these: an
// open claim only says "Cargo claim open since dd.mm." CLAIM_OPEN_ATTENTION_DAYS days after it was
// raised - as it does with them on when none of them stands.

/** An open cargo claim of a job, as these rules read it. */
export interface CargoClaimFact {
  id: string;
  createdAt: Date;
  status: AnyClaimStatus;
  /** The day the carrier was notified; null when not yet. */
  noticeDate: string | null;
  /** A manager confirmed that the insurer knows of a late notice; null when not */
  lateNoticeConfirmedAt: Date | null;
}

/** What the cockpit knows of the jobs' cargo claims. */
export interface ClaimFacts {
  /** The open cargo claims of the jobs, by shipment id (a job with none has no entry); null when they could not be read - then no tag. */
  byJob: ReadonlyMap<string, readonly CargoClaimFact[]> | null;
  /** The company's time limits; null when they could not be read - then no time-limit tag (the "open since" still stands). */
  limits: ClaimTimeLimits | null;
}

/** Nothing asked: no tag. */
export const NO_CLAIM_FACTS: ClaimFacts = { byJob: new Map(), limits: TIME_LIMITS_OFF };

/** What the page shows after "Not known right now:" for the parts: the claims, the limits, and the jobs no longer active that have one (X8). */
export const CLAIM_PARTS = { claims: "cargo claims", limits: "claim time limits", claimOnlyJobs: "claims of invoiced or cancelled jobs" } as const;

// On lib/managersCockpit OPS_RANK's own scale (lower = higher in its card). URGENT after the
// warehouse's and Trucking's own (61-62) and before free time (80): a deadline in days that, once
// missed, loses the claim. ATTENTION after theirs (251-252), before Needs Attention's late ones.
export const CLAIM_RANK = {
  noticeUrgent: 63,
  suitUrgent: 64,
  notNotified: 253,
  suitAhead: 254,
  openSince: 256,
} as const;

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const dmy = (day: string) => `${dm(day)}${day.slice(0, 4)}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const tag = (urgent: boolean, rank: number, text: string, title?: string): OpsSignal => ({ rank, text, urgent, kind: "claim", area: "details", ...(title ? { title } : {}) });

/** The rows of a read as the facts, by job: every open claim counts, whatever is filled in on it, as for the job's Claim field. */
export function claimFactsByJob(rows: readonly (CargoClaimFact & { shipmentId: string })[]): Map<string, CargoClaimFact[]> {
  const map = new Map<string, CargoClaimFact[]>();
  for (const r of rows) {
    const list = map.get(r.shipmentId) ?? [];
    list.push({ id: r.id, createdAt: r.createdAt, status: r.status, noticeDate: r.noticeDate, lateNoticeConfirmedAt: r.lateNoticeConfirmedAt });
    map.set(r.shipmentId, list);
  }
  return map;
}

/** Whether the carrier was notified after the deadline and no manager has confirmed yet that the insurer knows. */
export const lateNoticeOpen = (claim: Pick<CargoClaimFact, "noticeDate" | "lateNoticeConfirmedAt">, noticeBy: string | null): boolean =>
  !!noticeBy && !!claim.noticeDate && claim.noticeDate > noticeBy && !claim.lateNoticeConfirmedAt;

/** One open cargo claim's tags on `today`. */
function oneClaim(claim: CargoClaimFact, job: ClaimJob, limits: ClaimTimeLimits | null, today: string, holidays: readonly string[], who: string): OpsSignal[] {
  const out: OpsSignal[] = [];
  if (limits?.enabled) {
    const { noticeBy, suitBy } = claimDeadlines(job, limits);
    // The deadline stays the calendar day; on a weekend or a holiday that is said, as nobody takes the notice then.
    const off = (day: string) => {
      const word = dayOffWord(day, holidays);
      return word ? ` (${word})` : "";
    };
    const noticeTitle = noticeBy && off(noticeBy) ? `Not a working day: notify the ${who} before it` : undefined;
    const suitTitle = suitBy && off(suitBy) ? "Not a working day: act before it" : undefined;
    if (!claim.noticeDate) {
      if (!noticeBy) out.push(tag(false, CLAIM_RANK.notNotified, `Cargo claim: ${who} not notified`));
      else if (noticeBy < today) out.push(tag(true, CLAIM_RANK.noticeUrgent, `Cargo claim: ${who} not notified, notice deadline ${dm(noticeBy)}${off(noticeBy)} passed`));
      // From the working day before the deadline (D6): a deadline on a Monday is URGENT on the Friday before.
      else if (noticeBy <= workingDayEnd(today, CLAIM_NOTICE_URGENT_DAYS_BEFORE, holidays)) {
        out.push(tag(true, CLAIM_RANK.noticeUrgent, noticeBy === today ? `Cargo claim: notify the ${who} today${off(noticeBy)}` : `Cargo claim: notify the ${who} by ${dm(noticeBy)}${off(noticeBy)}`, noticeBy === today ? undefined : noticeTitle));
      } else out.push(tag(false, CLAIM_RANK.notNotified, `Cargo claim: ${who} not notified · notice by ${dm(noticeBy)}${off(noticeBy)}`, noticeTitle));
    }
    if (lateNoticeOpen(claim, noticeBy)) {
      out.push(tag(true, CLAIM_RANK.noticeUrgent, `Cargo claim: ${who} notified late, ${dm(claim.noticeDate!)} instead of ${dm(noticeBy!)}${off(noticeBy!)} · a manager confirms the insurer knows`));
    }
    if (suitBy) {
      const left = daysBetween(today, suitBy);
      if (left < 0) out.push(tag(true, CLAIM_RANK.suitUrgent, `Cargo claim: suit time-barred since ${dmy(suitBy)}${off(suitBy)}`));
      else if (left <= CLAIM_SUIT_URGENT_DAYS) out.push(tag(true, CLAIM_RANK.suitUrgent, `Cargo claim: suit time bar ${dmy(suitBy)}${off(suitBy)} · ${plural(left, "day")} left`, suitTitle));
      else if (left <= CLAIM_SUIT_ATTENTION_DAYS) out.push(tag(false, CLAIM_RANK.suitAhead, `Cargo claim: suit time bar ${dmy(suitBy)}${off(suitBy)} · ${plural(left, "day")} left`, suitTitle));
    }
  }
  if (out.length === 0) {
    const raised = businessDay(claim.createdAt);
    if (daysBetween(raised, today) >= CLAIM_OPEN_ATTENTION_DAYS) out.push(tag(false, CLAIM_RANK.openSince, `Cargo claim open since ${dm(raised)}`));
  }
  return out;
}

/**
 * The tags of a job's open cargo claims on `today` (the Prague day). The same words twice - two
 * claims of one job at the same stage - are said once. Nothing when the claims could not be read.
 * `holidays`: the company's own days off, for the notice deadline's working day before. The
 * carrier must be told, on a road job the haulier. Each tag leads to the job's claims.
 */
export function claimSignals(job: ClaimJob & { id: string }, facts: ClaimFacts, today: string, holidays: readonly string[] = []): OpsSignal[] {
  const claims = facts.byJob?.get(job.id);
  if (!claims?.length) return [];
  const who = claimCarrierOf(job);
  const seen = new Set<string>();
  return claims
    .flatMap((c) => oneClaim(c, job, facts.limits, today, holidays, who))
    .filter((s) => {
      if (seen.has(s.text)) return false;
      seen.add(s.text);
      return true;
    })
    .map((s) => ({ ...s, claimsOf: job.id }));
}
