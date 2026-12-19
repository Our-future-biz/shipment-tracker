import { addDays } from "./businessDate";
import { workingDaysSince } from "./workingDays";

// The people of a job, as the Team tabs of Shipments → Managers and Trucking → Managers judge them
// by one rule: who is away and whether somebody covers, and whose load stands out. Pure: no database,
// no Encore. Each page words it its own way. Tested in shipments/tests/managersCockpitTeam.test.ts and
// trucking/tests/managersTeam.test.ts.

/** "Away from dd.mm.": an absence with no cover that starts within this many working days of today. */
export const AWAY_SOON_WORKING_DAYS = 2;
/** A person is marked "high load" with more active work than this many times the median… */
export const HIGH_LOAD_FACTOR = 1.5;
/** …of the people with any - and only when there are at least this many of them: a median of two says nothing. */
export const HIGH_LOAD_MIN_PEOPLE = 3;

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
export const personEmail = (value: string | null | undefined): string => (value ?? "").split(" — ")[0]!.trim().toLowerCase();

/** A user's absence (auth's absences ending today or later). */
export interface AbsenceFact {
  /** Who is away, by e-mail (trimmed, lower case). */
  email: string;
  /** Prague days, YYYY-MM-DD, both included. */
  fromDate: string;
  toDate: string;
  /** Whether the absence names who covers meanwhile. */
  hasCover: boolean;
}

/**
 * The last day of the absence `email` is in today, carried on through any absence of theirs that
 * starts the day after (a holiday followed by sick leave is one time away); null when they are not
 * away today.
 */
export function awayUntilOf(absences: readonly AbsenceFact[], email: string, today: string): string | null {
  const own = absences.filter((a) => a.email === email).sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1));
  const first = own.find((a) => a.fromDate <= today && a.toDate >= today);
  if (!first) return null;
  let until = first.toDate;
  for (const a of own) if (a.fromDate > first.fromDate && a.fromDate <= addDays(until, 1) && a.toDate > until) until = a.toDate;
  return until;
}

/** Everybody away today, by e-mail, with the last day they are away. */
export function awayToday(absences: readonly AbsenceFact[], today: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const email of new Set(absences.map((a) => a.email))) {
    const until = awayUntilOf(absences, email, today);
    if (until) out.set(email, until);
  }
  return out;
}

/**
 * What a job's people being away comes to; null for nothing:
 *  - "both": Handled By and Holiday Cover are away today; `until` the day the first of them is back
 *  - "cover": only the Holiday Cover is
 *  - "uncovered": Handled By is away today and nobody covers
 *  - "soon": an absence of Handled By that names no cover starts within AWAY_SOON_WORKING_DAYS
 */
export type AwayCase = { kind: "both" | "cover" | "uncovered"; until: string } | { kind: "soon"; from: string };

/**
 * Who answers for a job while its Handled By is away. `away`: awayToday. A Holiday Cover who is not a
 * user (`userEmails`, when known: deactivated, say) covers nobody.
 */
export function awayCaseOf(
  job: { personInCharge: string | null; holidayCover: string | null },
  absences: readonly AbsenceFact[],
  away: ReadonlyMap<string, string>,
  today: string,
  holidays: readonly string[],
  userEmails: ReadonlySet<string> | null = null,
): AwayCase | null {
  const email = personEmail(job.personInCharge);
  const named = personEmail(job.holidayCover);
  const cover = named && (!userEmails || userEmails.has(named)) ? named : "";
  const until = email ? away.get(email) : undefined;
  if (cover) {
    const coverUntil = away.get(cover);
    if (!coverUntil) return null;
    return until ? { kind: "both", until: until < coverUntil ? until : coverUntil } : { kind: "cover", until: coverUntil };
  }
  if (!email) return null;
  if (until) return { kind: "uncovered", until };
  const soon = absences
    .filter((a) => a.email === email && !a.hasCover && a.fromDate > today && workingDaysSince(today, a.fromDate, holidays) <= AWAY_SOON_WORKING_DAYS)
    .sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1))[0];
  return soon ? { kind: "soon", from: soon.fromDate } : null;
}

/**
 * The amount of active work above which a person carries a high load: HIGH_LOAD_FACTOR times the
 * median of the people with any. Null with fewer than HIGH_LOAD_MIN_PEOPLE such people: among two,
 * one is always "above the other". `active`: each person's active jobs or consignments.
 */
export function highLoadAbove(active: readonly number[]): number | null {
  const loads = active.filter((n) => n > 0).sort((a, b) => a - b);
  if (loads.length < HIGH_LOAD_MIN_PEOPLE) return null;
  const mid = Math.floor(loads.length / 2);
  const median = loads.length % 2 ? loads[mid]! : (loads[mid - 1]! + loads[mid]!) / 2;
  return median * HIGH_LOAD_FACTOR;
}
