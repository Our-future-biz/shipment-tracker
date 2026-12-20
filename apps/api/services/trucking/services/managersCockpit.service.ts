import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import type { Actor } from "../../../lib/rbac";
import type { ConsignmentScope, ConsignmentView } from "../interfaces/interfaces";
import type { TruckingCockpitLists, TruckingCockpitScreening, TruckingCockpitSignal, TruckingManagersCockpit } from "../interfaces/managers.interfaces";
import { BEFORE_PICKUP } from "../lib/consignmentRules";
import { cockpitCards, cockpitCustomers, haulierFigures, isHandledBy, type JudgedConsignment } from "../lib/managersCockpit";
import { HAULIER_FIGURES_SHARED_SECONDS, managersLimits, STALE_PENDING_MINUTES } from "../lib/managersLimits";
import { NOBODY, personOfKey } from "../lib/personKey";
import { SharedReads } from "../lib/sharedReads";
import { haulierRepository } from "../repositories/haulier.repository";
import { haulierOpenWorkRepository } from "../repositories/haulierOpenWork.repository";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import { inView, type JudgedInWork } from "./consignment.service";
import { goChecklistOf } from "./goChecklist.service";
import { haulierService } from "./haulier.service";
import { truckingManagersAuditService } from "./managersAudit.service";
import { awayLine, userIdsByEmail, withPeople } from "./managersTeam.service";
import { readStuckJobs } from "./jobWatch.service";
import { newHaulierCompanies } from "./newHaulierCompanies";
import { sharedInWork } from "./sharedInWork";

// Trucking → Managers, the Cockpit tab (Council Outlay 16, step 2). READ ONLY: nothing is stamped, sent
// or refreshed. The consignments, their signals and the list tiles come from the Consignments list's own
// read (consignmentService.judgedInWork, inView), so a tile and the list it opens agree; shared for 30 seconds (sharedInWork).
//
// The consignments are the page: when they cannot be read the request fails and the page says so. The
// quiet lines under the cards are read after them, one after another (the page asks every minute, and one
// manager must not hold the pool); one that fails is named in `notKnown` and is null, never a 0 (D29).

/** How many consignments with a failed update the health line names. */
const FAILED_NAMED = 5;

const NOT_READ = {
  holidays: "the company's holidays (counting only weekends and public holidays)",
  screening: "the sanctions screening",
  claims: "the cargo claims of the jobs",
  stopDays: "the public holidays at the stops abroad",
  people: "who handles the jobs",
  away: "who is away",
  hauliers: "the hauliers",
  health: "the updates to the jobs",
  setup: "the setup checklist",
  audit: "what managers overrode in the last days",
  jobs: "whether the scheduled jobs run",
} as const;

async function part<T>(name: string, notKnown: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    log.warn("trucking: managers cockpit part not read", { part: name, error: err instanceof Error ? err.message : String(err) });
    notKnown.push(name);
    return null;
  }
}

const LIST_VIEWS: readonly (keyof TruckingCockpitLists & ConsignmentView)[] = ["pickupToday", "pickupNext", "onRoad", "deliveryToday", "atWarehouse", "adrSoon", "expressSoon"];

const listTiles = ({ judged, day, flags }: JudgedInWork): TruckingCockpitLists =>
  Object.fromEntries(LIST_VIEWS.map((view) => [view, judged.filter((j) => inView(j.item, view, day, flags)).length])) as unknown as TruckingCockpitLists;

/** The customers, and the hauliers of their trips, not screened (lately) before a pick-up; null when the screening was not read. */
function notScreened({ judged, screenings, haulierOf }: JudgedInWork): TruckingCockpitScreening | null {
  if ([...screenings.values()].includes("unread")) return null;
  const due = (id: string | undefined) => !!id && ["none", "due", "changed"].includes(screenings.get(id) ?? "");
  const early = judged.map((j) => j.item).filter((i) => BEFORE_PICKUP.includes(i.status));
  return {
    customers: new Set(early.map((i) => i.customerId).filter(due)).size,
    hauliers: new Set(early.map((i) => haulierOf.get(i.id)).filter(due)).size,
  };
}

/** Every haulier with its approval and screening: many reads for three counts, so not every minute (Owl Council 4, step 7). */
const hauliersRead = new SharedReads<{ list: Awaited<ReturnType<typeof haulierService.list>>; waiting: Awaited<ReturnType<typeof haulierService.waitingForApproval>> }>(HAULIER_FIGURES_SHARED_SECONDS);

/** An approval, a block or another saved profile shows at once; a screening or an insurance ending within the 5 minutes. */
const haulierReads = async (companyId: string, day: string, now: Date) =>
  (
    await hauliersRead.read(
      companyId,
      `${day} ${await haulierRepository.lastChange(companyId)}`,
      async () => ({ list: await haulierService.list(companyId, {}), waiting: await haulierService.waitingForApproval(companyId) }),
      now,
    )
  ).value;

/** For the tests. */
export const forgetHauliers = (): void => hauliersRead.clear();

/** The e-mail the key in the page address names; "" for nobody, null when the company has no such person (any more). */
async function personNamed(key: string, consignments: readonly JudgedConsignment[]): Promise<string | null> {
  const ids = key === NOBODY ? new Map<string, string>() : await userIdsByEmail().catch((): null => null);
  const email = personOfKey(key, ids ?? new Map(), new Set(consignments.map((c) => personEmail(c.people?.handledBy ?? ""))));
  // "They have nothing" would be a guess.
  if (email === null && !ids) throw APIError.unavailable("The company's users could not be read just now: try again in a moment");
  return email;
}

class TruckingManagersCockpitService {
  async cockpit(actor: Actor, narrowed: { scope?: ConsignmentScope; signal: TruckingCockpitSignal | null; person?: string | null; customer?: string | null }, now = new Date()): Promise<TruckingManagersCockpit> {
    const companyId = actor.companyID;
    const everyone = await sharedInWork(actor, narrowed.scope, now);
    const consignments = await withPeople(everyone.judged);
    const { customer } = narrowed;
    // Without the jobs' people "this person has nothing" would be a guess.
    if (narrowed.person && !consignments) throw APIError.unavailable("Who handles the jobs could not be read just now: try again in a moment");
    const person = narrowed.person ? await personNamed(narrowed.person, consignments ?? []) : null;
    const theirs = (consignments ?? everyone.judged).filter((c) => !narrowed.person || (person !== null && isHandledBy(c, person)));
    const judged = customer ? theirs.filter((c) => c.item.customerId === customer) : theirs;
    const own = new Set(judged.map((c) => c.item.id));
    const inWork = narrowed.person || customer ? { ...everyone, judged: everyone.judged.filter((j) => own.has(j.item.id)) } : everyone;
    const notKnown: string[] = [];
    if (!consignments) notKnown.push(NOT_READ.people);
    if (!inWork.holidaysKnown) notKnown.push(NOT_READ.holidays);
    if (!inWork.claimsKnown) notKnown.push(NOT_READ.claims);
    if (!inWork.stopDaysKnown) notKnown.push(NOT_READ.stopDays);
    const screening = notScreened(inWork);
    if (!screening) notKnown.push(NOT_READ.screening);

    const away = consignments && (await part(NOT_READ.away, notKnown, () => awayLine(consignments, { today: everyone.day, holidays: everyone.holidays })));
    const hauliers = await part(NOT_READ.hauliers, notKnown, async () => {
      const { list, waiting } = await haulierReads(companyId, inWork.day, now);
      const { blockedIds, ...figures } = haulierFigures(list, waiting, (await newHaulierCompanies()).length, inWork.day);
      return { ...figures, blockedOpenTrips: (await haulierOpenWorkRepository.openWorkOf(companyId, blockedIds)).length };
    });
    const health = await part(NOT_READ.health, notKnown, async () => {
      const unsent = await truckingOutboxRepository.unsentByConsignment(companyId, STALE_PENDING_MINUTES);
      const failed = unsent.filter((u) => Number(u.failed) > 0);
      const sum = (pick: (u: (typeof unsent)[number]) => number) => unsent.reduce((n, u) => n + Number(pick(u)), 0);
      return {
        staleMinutes: STALE_PENDING_MINUTES,
        waiting: sum((u) => u.waiting),
        failed: sum((u) => u.failed),
        failedConsignments: failed.length,
        failedOn: failed.slice(0, FAILED_NAMED).map((u) => ({ id: u.consignmentId, ref: u.ref })),
      };
    });
    const setupToDo = await part(NOT_READ.setup, notKnown, async () => (await goChecklistOf(companyId, now)).items.filter((i) => i.state === "todo").map((i) => i.title));
    const stuckJobs = await part(NOT_READ.jobs, notKnown, () => readStuckJobs(companyId, now));
    const audit = await part(NOT_READ.audit, notKnown, () => truckingManagersAuditService.line(companyId, now));

    return {
      asOf: everyone.at.toISOString(),
      limits: managersLimits(),
      person,
      stuckJobs,
      today: inWork.day,
      lists: listTiles(inWork),
      ...cockpitCards(judged, narrowed.signal),
      peopleKnown: !!consignments,
      away,
      claimsKnown: inWork.claimsKnown,
      customers: cockpitCustomers(theirs),
      // Of the consignments counted here: a person's or a customer's own, as every other figure of their Cockpit.
      coverUnchecked: inWork.coverUnchecked.filter((id) => own.has(id)).length,
      ltlWithoutHub: inWork.ltlWithoutHub.filter((id) => own.has(id)).length,
      screening,
      hauliers,
      health,
      setupToDo,
      audit,
      notKnown,
    };
  }
}

export const truckingManagersCockpitService = new TruckingManagersCockpitService();
