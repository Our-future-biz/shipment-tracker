import { businessDay } from "../../../lib/businessDate";
import { awayCaseOf, awayToday, highLoadAbove, personEmail, type AbsenceFact } from "../../../lib/cockpitPeopleRules";
import { workingDaysSince } from "../../../lib/workingDays";
import type { TruckingCockpitAway, TruckingTeamJob, TruckingTeamPerson } from "../interfaces/managers.interfaces";
import { isLive, standingOf, type JudgedConsignment } from "./managersCockpit";
import { NOT_TOUCHED_WORKING_DAYS } from "./managersLimits";
import { personKey } from "./personKey";

// Trucking → Managers, the Team tab (Council Outlay 16, step 8): who answers for how much. A consignment is its road
// job's Handled By's (D18 (a)): Trucking keeps no people of its own, and Shipments hands the jobs over. What is urgent
// is the Cockpit's to say (managersCockpit standingOf), who is away the app's one rule (lib/cockpitPeopleRules). A
// fact that was not read is null and is never 0 (D29). Pure; tested in tests/managersTeam.test.ts.

export interface TeamClock {
  today: string;
  /** The company's own days off */
  holidays: readonly string[];
}

export interface TeamReads {
  consignments: readonly JudgedConsignment[];
  /** Whether the Consignments list's view holds the consignment */
  inView: (c: JudgedConsignment, view: "pickupToday" | "pickupNext") => boolean;
  /** The last change by one of ours, by consignment; one with none has no entry */
  touched: ReadonlyMap<string, Date> | null;
  absences: readonly AbsenceFact[] | null;
  /** The company's users: their ids by e-mail, in lower case */
  userIds: ReadonlyMap<string, string> | null;
}

/** The live consignments' jobs with somebody in Handled By who is away, or soon is, and nobody covering: by job id, whose it is. */
function uncoveredJobs(live: readonly JudgedConsignment[], { absences, userIds }: Pick<TeamReads, "absences" | "userIds">, clock: TeamClock): { jobs: Map<string, string>; awayFrom: Map<string, string> } {
  const jobs = new Map<string, string>();
  const awayFrom = new Map<string, string>();
  if (!absences) return { jobs, awayFrom };
  const away = awayToday(absences, clock.today);
  const emails = userIds && new Set(userIds.keys());
  for (const { item, people } of live) {
    if (!people) continue;
    const found = awayCaseOf({ personInCharge: people.handledBy, holidayCover: people.holidayCover }, absences, away, clock.today, clock.holidays, emails);
    // With only the Holiday Cover away, Handled By is at work.
    if (!found || found.kind === "cover") continue;
    const email = personEmail(people.handledBy);
    jobs.set(item.shipmentId, email);
    if (found.kind === "soon") awayFrom.set(email, found.from);
  }
  return { jobs, awayFrom };
}

/** The Cockpit's line: how many are away with nobody covering, and on how many jobs. */
export function awayUncovered(consignments: readonly JudgedConsignment[], reads: Pick<TeamReads, "absences" | "userIds">, clock: TeamClock): TruckingCockpitAway {
  const { jobs } = uncoveredJobs(consignments.filter((c) => isLive(c.item)), reads, clock);
  return { people: new Set(jobs.values()).size, jobs: jobs.size };
}

/** Nobody of ours changed it, booking included, for NOT_TOUCHED_WORKING_DAYS. */
function isUntouched({ item }: JudgedConsignment, touched: ReadonlyMap<string, Date>, clock: TeamClock): boolean {
  const last = touched.get(item.id) ?? new Date(item.createdAt);
  return workingDaysSince(businessDay(last), clock.today, clock.holidays) >= NOT_TOUCHED_WORKING_DAYS;
}

const byPickup = (a: JudgedConsignment, b: JudgedConsignment) => a.item.pickupDate.localeCompare(b.item.pickupDate) || a.item.ref.localeCompare(b.item.ref);

/** A job once, however many consignments it has, the earliest pick-up first. */
function jobsOf(live: readonly JudgedConsignment[]): TruckingTeamJob[] {
  const jobs = new Map<string, TruckingTeamJob>();
  for (const { item, people } of [...live].sort(byPickup)) {
    if (people && !jobs.has(item.shipmentId)) jobs.set(item.shipmentId, { id: item.shipmentId, jobNumber: item.jobNumber, ...people });
  }
  return [...jobs.values()];
}

/** The people of the consignments, who only stands in as a Holiday Cover too, and how many consignments have no job any more. */
export function teamOf(reads: TeamReads, clock: TeamClock): { people: TruckingTeamPerson[]; withoutJob: number } {
  const { consignments, touched, absences, userIds } = reads;
  const live = consignments.filter((c) => isLive(c.item));
  const away = absences && awayToday(absences, clock.today);
  const uncovered = uncoveredJobs(live, reads, clock);
  const covers = new Map<string, number>();
  for (const job of jobsOf(live)) {
    const cover = personEmail(job.holidayCover);
    if (cover && cover !== personEmail(job.handledBy)) covers.set(cover, (covers.get(cover) ?? 0) + 1);
  }

  // One ready to bill or cancelled is nobody's work any more, but while the Cockpit's cards hold it it is on its person's row too.
  const own = new Map<string, JudgedConsignment[]>([...covers.keys()].map((email) => [email, []]));
  for (const c of consignments) {
    if (!c.people || !(isLive(c.item) || standingOf(c))) continue;
    const email = personEmail(c.people.handledBy);
    own.set(email, [...(own.get(email) ?? []), c]);
  }

  const people = [...own].map(([email, all]): TruckingTeamPerson => {
    const mine = all.filter((c) => isLive(c.item));
    const standings = all.flatMap((c) => standingOf(c) ?? []);
    return {
      key: personKey(email, userIds),
      handledBy: email,
      isUser: email && userIds ? userIds.has(email) : null,
      consignments: mine.length,
      ftl: mine.filter((c) => c.item.scope === "FTL").length,
      ltl: mine.filter((c) => c.item.scope === "LTL").length,
      urgent: standings.filter((s) => s.urgent).length,
      attention: standings.filter((s) => !s.urgent).length,
      noTruck: standings.filter((s) => s.signals.has("noTruck")).length,
      haulier: standings.filter((s) => s.signals.has("haulier")).length,
      exceptions: standings.filter((s) => s.signals.has("exceptions")).length,
      podMissing: standings.filter((s) => s.signals.has("podMissing")).length,
      pickupToday: mine.filter((c) => reads.inView(c, "pickupToday")).length,
      pickupNext: mine.filter((c) => reads.inView(c, "pickupNext")).length,
      notTouched: touched && mine.filter((c) => isUntouched(c, touched, clock)).length,
      covers: covers.get(email) ?? 0,
      jobs: jobsOf(mine),
      highLoad: false,
      awayUntil: away?.get(email) ?? null,
      awayFrom: uncovered.awayFrom.get(email) ?? null,
      uncovered: [...uncovered.jobs.values()].filter((e) => e === email).length,
    };
  });
  // "Nobody" is no person: not in the median, never a high load.
  const above = highLoadAbove(people.filter((p) => p.handledBy).map((p) => p.consignments));
  for (const p of people) p.highLoad = above !== null && !!p.handledBy && p.consignments > above;
  people.sort((a, b) => b.consignments - a.consignments || Number(!a.handledBy) - Number(!b.handledBy) || a.handledBy.localeCompare(b.handledBy));
  return { people, withoutJob: live.filter((c) => !c.people).length };
}
