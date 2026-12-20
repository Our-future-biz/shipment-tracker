import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { companyAbsences } from "../../../lib/cockpitPeople";
import type { AbsenceFact } from "../../../lib/cockpitPeopleRules";
import { companyUsers } from "../../../lib/companyUsers";
import type { Actor } from "../../../lib/rbac";
import type { TruckingCockpitAway, TruckingManagersTeam } from "../interfaces/managers.interfaces";
import type { JobPeople, JudgedConsignment } from "../lib/managersCockpit";
import { managersLimits } from "../lib/managersLimits";
import { awayUncovered, teamOf } from "../lib/managersTeam";
import { lastTouched } from "../repositories/event.repository";
import { inView } from "./consignment.service";
import { sharedInWork } from "./sharedInWork";

// Trucking → Managers, the Team tab (Council Outlay 16, step 8), and what the Cockpit says of people. READ ONLY: a job
// is handed over, and somebody nudged, in Shipments (POST /shipments/hand-over, /shipments/:id/nudge).
//
// The consignments and their jobs' people are the page: without them the request fails. The users, the absences and the
// last changes are parts of it: one that fails is named in `notKnown` and is null, never a 0 (D29).

/** The most jobs Shipments answers at once (roadJob.service MAX_IDS). */
const JOBS_AT_ONCE = 500;

const NOT_READ = {
  holidays: "the company's holidays (counting only weekends and public holidays)",
  claims: "the cargo claims of the jobs",
  stopDays: "the public holidays at the stops abroad",
  users: "the company's users",
  away: "who is away",
  touched: "when a consignment was last changed",
} as const;

/** The people of the jobs as Shipments has them now; a job it no longer has is left out. */
async function peopleOfJobs(shipmentIds: readonly string[]): Promise<Map<string, JobPeople>> {
  const ids = [...new Set(shipmentIds)];
  const out = new Map<string, JobPeople>();
  for (let i = 0; i < ids.length; i += JOBS_AT_ONCE) {
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: ids.slice(i, i + JOBS_AT_ONCE) });
    for (const j of found) out.set(j.id, { handledBy: j.personInCharge ?? "", holidayCover: j.holidayCover ?? "" });
  }
  return out;
}

/** The consignments with their jobs' people; null when Shipments could not be asked. */
export async function withPeople(judged: readonly JudgedConsignment[]): Promise<JudgedConsignment[] | null> {
  try {
    const people = await peopleOfJobs(judged.map((j) => j.item.shipmentId));
    return judged.map((j) => ({ ...j, people: people.get(j.item.shipmentId) }));
  } catch (err) {
    log.warn("trucking: the people of the jobs not read", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

async function part<T>(name: string, notKnown: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    log.warn("trucking: managers team part not read", { part: name, error: err instanceof Error ? err.message : String(err) });
    notKnown.push(name);
    return null;
  }
}

/** The company's users: their ids by e-mail. */
export const userIdsByEmail = async (): Promise<Map<string, string>> => {
  const users = await companyUsers();
  // A company always has the user asking: none is not "nobody is a user".
  if (!users.length) throw new Error("no users answered");
  return new Map(users.map((u) => [u.email, u.id]));
};

/** The Cockpit's line of who is away with nobody covering. Fails without the users too: a cover who left would count as one, and the line would say too few. */
export async function awayLine(consignments: readonly JudgedConsignment[], clock: { today: string; holidays: readonly string[] }): Promise<TruckingCockpitAway> {
  const absences: AbsenceFact[] = await companyAbsences(clock.today);
  if (!absences.length) return { people: 0, jobs: 0 };
  return awayUncovered(consignments, { absences, userIds: await userIdsByEmail() }, clock);
}

class TruckingManagersTeamService {
  async team(actor: Actor, now = new Date()): Promise<TruckingManagersTeam> {
    const inWork = await sharedInWork(actor, undefined, now);
    const consignments = await withPeople(inWork.judged);
    if (!consignments) throw APIError.unavailable("Who handles the jobs could not be read just now: try again in a moment");
    const notKnown: string[] = [];
    if (!inWork.holidaysKnown) notKnown.push(NOT_READ.holidays);
    if (!inWork.claimsKnown) notKnown.push(NOT_READ.claims);
    if (!inWork.stopDaysKnown) notKnown.push(NOT_READ.stopDays);
    const users = await part(NOT_READ.users, notKnown, userIdsByEmail);
    const absences = await part(NOT_READ.away, notKnown, () => companyAbsences(inWork.day));
    const touched = await part(NOT_READ.touched, notKnown, () => lastTouched(actor.companyID, inWork.judged.map((j) => j.item.id)));
    const { people, withoutJob } = teamOf(
      { consignments, inView: (c, view) => inView(c.item, view, inWork.day, inWork.flags), touched, absences, userIds: users },
      { today: inWork.day, holidays: inWork.holidays },
    );
    return { asOf: inWork.at.toISOString(), limits: managersLimits(), today: inWork.day, people, withoutJob, notKnown };
  }
}

export const truckingManagersTeamService = new TruckingManagersTeamService();
