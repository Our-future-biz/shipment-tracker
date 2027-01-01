import { APIError } from "encore.dev/api";
import { AGENT_ROLE } from "../../../lib/agentRole";
import log from "encore.dev/log";
import { companyUsers, userEmailOf } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { businessDay } from "../../../lib/businessDate";
import type { CoLoadingSailingItem, ContainerLine, LoadMarkSaid, SailingDeparture } from "../interfaces/interfaces";
import {
  actualDepartureRefusal,
  atdToCheckWords,
  dayWords,
  departurePlan,
  departureTakenBack,
  listWords,
  keepsOwnDays,
  notSailedWords,
  rolledNotice,
  rollWrite,
  shipmentsWords,
  type AtdOutcome,
  type DepartureHouse,
  type DeparturePlan,
  type NotSailedHouse,
  type OldMasterJob,
  type RollOptions,
  type RollOutcome,
  type RollSailing,
  type RollWrite,
  type SailingDeparted,
} from "../lib/coLoadingRoll";
import { isSailingStage, LINK_AT_ONCE_MAX, stageChange, stageHasLeft } from "../lib/coLoadingSailing";
import { arrivalOf } from "../lib/coLoadingSettings";
import { CONTAINERS_CHANGED } from "../lib/cargoLinesGuard";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { isDetailsManager, isOpenToPerson } from "../lib/shipmentEditRule";
import { shipmentService, type ShipmentUpdateData } from "./shipment.service";
import { coLoadingSailingRepository as repo, type WithinBox } from "../repositories/coLoadingSailing.repository";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { ownBoxLackingOf } from "./coLoadingBoxSeals";
import { coLoadingServiceService } from "./coLoadingService.service";
import { masterJobService } from "./masterJob.service";
import { keptBehindRefusal, plannedNote, stuffedRefusal, type WarehouseFact } from "../lib/coLoadingWarehouseRule";
import { isLeaving, notMarked } from "../lib/coLoadingLoadState";
import { keptCargo } from "../lib/masterJobSync";
import { markWords, sentences } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { coLoadingCopyService } from "./coLoadingCopy.service";
import { coLoadingStatusService } from "./coLoadingStatus.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { saidOf } from "./coLoadingLoadSaid";
import { readAs } from "./coLoadingReadAs";
import { warehouseFactsOf } from "./coLoadingWarehouseFacts";

type Actor = { userID: string; companyID: string; role: string };

const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");
const jobsOf = (houses: readonly { jobNumber: string }[]) => houses.map((h) => h.jobNumber).join(", ");
const whyNot = (err: unknown) => (err instanceof APIError ? err.message : "it could not be saved.");
const RULE = "Only the user in Handled By or Holiday Cover, or a manager,";
/** The dialogs' tick, as it is named there: by how many shipments the dialog is for, not by how many are refused. */
const tickedOff = (shipmentIds: readonly string[]) => (shipmentIds.length > 1 ? "them" : "it");

/**
 * The houses among these whose details this person may not change (lib/shipmentEditRule): at user
 * level, those that name another Person in Charge or Holiday Cover. A roll, a removal with "off the
 * Master Job" and "Departed" with its ATD change houses, so they are held to each house's own rule,
 * as the Master Jobs page is (Test Council S1-04, S1-Q1 (a)). An e-mail that cannot be read is no one's.
 */
async function notYours<T extends { personInCharge: string; holidayCover: string }>(houses: readonly T[], actor: { userID: string; role: string }): Promise<T[]> {
  if (houses.length === 0 || isDetailsManager(actor.role)) return [];
  const email = await userEmailOf(actor.userID).catch(() => "");
  return houses.filter((h) => !isOpenToPerson(h, "") && !isOpenToPerson(h, email));
}

/** The ids a request names, in the lower case the database stores them in: it finds them in any case, a comparison here does not. */
const asStored = (ids: readonly string[]): string[] => ids.map((id) => id.toLowerCase());

/** Each one once, by id. */
const once = <T extends { id: string }>(list: readonly T[]): T[] => [...new Map(list.map((x) => [x.id, x])).values()];

/**
 * A sailing's facts as a roll writes them, with its ETA from its service's transit days (null without them).
 * `transitUnread`: those days could not be read, so the ETA is not known rather than none (lib/coLoadingRoll rollWrite).
 */
const factsOf = (s: CoLoadingSailingRecord, transit: { transitDays: number | null; hubDays: number | null } | null, transitUnread = false): RollSailing => ({
  vessel: s.vessel,
  voyage: s.voyage,
  departureDate: s.departureDate,
  cutoffDate: s.cutoffDate,
  etaPort: arrivalOf(s.departureDate, transit).etaPort,
  ...(transitUnread ? { transitUnread: true } : {}),
});

/** The old box's Master Job as a shipment taken off it is compared with: its values and its containers. Null when it is gone. */
async function oldMasterJobOf(masterJobId: string, companyId: string): Promise<OldMasterJob | null> {
  const row = await masterJobRepository.getByIdForCompany(masterJobId, companyId);
  if (!row) return null;
  const containers = (await masterJobContainerRepository.listByMasterJobId(masterJobId, companyId)).map((c) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, shipmentIds: c.shipmentIds }));
  return { ...row, containers };
}

/**
 * The sailing's Master Job as it stood, read for what follows an action already saved (a mark, a
 * removal, a move): a read that fails is said, never answered as a raw error - the action stands,
 * and what the Master Job gave these shipments is not taken off them (second review, Minor 8).
 */
async function masterJobToCompare(sailing: CoLoadingSailingRecord, shipments: readonly { jobNumber: string }[], actor: Actor, notes: string[]): Promise<OldMasterJob | null> {
  try {
    return await oldMasterJobOf(sailing.masterJobId!, actor.companyID);
  } catch (err) {
    const one = shipments.length === 1;
    notes.push(`The Master Job of ${nameOf(sailing)} could not be read: what it gave ${jobsOf(shipments)} was not taken off ${one ? "it" : "them"} - check ${one ? "it" : "them"} yourself.`);
    log.warn(err, "Co-Loading: the sailing's Master Job could not be read for what follows a saved action", { sailingId: sailing.id });
    return null;
  }
}

/** A container row as the shipment's update takes it back. */
const lineOf = (c: { id: string; containerNumber: string; sealNumber: string; type: string; teu: string; packages: string; packageType: string; grossWeight: string; volume: string }): ContainerLine => ({
  id: c.id,
  containerNumber: c.containerNumber,
  sealNumber: c.sealNumber,
  type: c.type,
  teu: c.teu,
  packages: c.packages,
  packageType: c.packageType,
  grossWeight: c.grossWeight,
  volume: c.volume,
});

/**
 * What was written onto one shipment (writeOnto): the roll's write, with what of its departure was
 * taken off it and what of it stayed (Review R1-M1), and an ATD left on it that is to be checked
 * (second review, Minor 1).
 */
type TakenBack = RollWrite & { departure: string[]; departureKept: string[]; toCheck: string | null };

/**
 * Writes onto one shipment what a roll or a removal changes on it, through the shipment's own rules
 * so its History keeps it. First, in an update of its own, the departure the box gave a shipment
 * that did not sail in it (lib/coLoadingRoll departureTakenBack, Review R1-M1): refused - an invoiced
 * job's tax date, its people's rule - only that stays, named in the refusal's own words; an ATD that
 * stays as it is neither of the box's days is named as one to check (second review, Minor 1). Then,
 * on the shipment as it now is (a roll's copy is no longer left off as "Has departed already"), the
 * rest (rollWrite): what the old box gave it taken off, and - with `next` - the new sailing's facts.
 * A container taken off gives its cargo lines to the shipment, never deletes them (Review R1-M3); the
 * list is sent with the containers it was made from, so a colleague's change of them in between
 * refuses the write rather than being written over (Minor 7). What could not be read or written is
 * named: the action before it is saved and stands (Minor 8).
 */
async function writeOnto(
  shipmentId: string,
  jobNumber: string,
  old: { sailing: RollSailing; masterJob: OldMasterJob | null; departed?: SailingDeparted | null },
  next: RollSailing | null,
  actor: Actor,
  notes: string[],
): Promise<TakenBack | null> {
  const departure: string[] = [];
  const departureKept: string[] = [];
  let toCheck: string | null = null;
  const unread = (err: unknown): TakenBack => {
    notes.push(`${jobNumber}: it could not be read, so ${next ? "the new sailing's vessel and dates were not written to it and " : ""}what the old box gave it was not taken off - check it yourself.`);
    log.warn(err, "Co-Loading: a shipment could not be read for what follows a saved action", { shipmentId });
    return { data: {}, written: [], cleared: departure, stale: [], keptEtaWarehouse: null, skipped: null, failed: true, departure, departureKept, toCheck };
  };
  let s;
  try {
    s = await shipmentRepository.getByIdForCompany(shipmentId, actor.companyID);
  } catch (err) {
    return unread(err);
  }
  if (!s) return null;
  const back = departureTakenBack(s, old.masterJob, old.departed ?? null, CANCELLED_STATUS);
  toCheck = back.toCheck;
  if (toCheck && old.departed) notes.push(atdToCheckWords(jobNumber, nameOf(old.sailing), toCheck, old.departed));
  if (back.cleared.length > 0) {
    try {
      await shipmentService.update(shipmentId, actor.companyID, back.data, actor.userID, actor.role);
      s = { ...s, ...back.data };
      departure.push(...back.cleared);
    } catch (err) {
      departureKept.push(...back.cleared);
      notes.push(`${jobNumber}: its ${listWords(back.cleared)} ${back.cleared.length === 1 ? "was" : "were"} not taken off - ${whyNot(err)}`);
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment did not give back the box's departure", { shipmentId });
    }
  }
  let containers: ContainerLine[];
  try {
    containers = (await containerRepository.listByShipmentId(shipmentId, actor.companyID)).map(lineOf);
  } catch (err) {
    return unread(err);
  }
  const write = rollWrite({ ...s, containers }, old, next, CANCELLED_STATUS);
  const done: TakenBack = { ...write, cleared: [...departure, ...write.cleared], departure, departureKept, toCheck };
  if (Object.keys(write.data).length === 0) return done;
  const sendsContainers = "containers" in write.data;
  let into: string | undefined;
  try {
    // Its colli, weight and volume stay as it showed them with the container, as off a master job (lib/masterJobSync keptCargo).
    if (sendsContainers) {
      const [items, dimensions] = await Promise.all([cargoItemRepository.listByShipmentId(shipmentId, actor.companyID), cargoDimensionRepository.listByShipmentId(shipmentId, actor.companyID)]);
      const kept = keptCargo(containers, write.data.containers as ContainerLine[], items, dimensions);
      Object.assign(write.data, kept.figures, { containers: kept.lines });
      into = kept.into;
    }
    await shipmentService.update(shipmentId, actor.companyID, write.data as ShipmentUpdateData, actor.userID, actor.role, undefined, undefined, {
      keepCargoOfRemovedContainers: sendsContainers,
      ...(into ? { cargoOfRemovedTo: into } : {}),
      ...(sendsContainers ? { expectedContainers: containers } : {}),
    });
    return done;
  } catch (err) {
    // Refused as a colleague changed its containers meanwhile: nothing of the write is stored, nothing deleted (Minor 7).
    if (err instanceof APIError && err.message === CONTAINERS_CHANGED)
      notes.push(`${jobNumber}: its containers were changed meanwhile, so what the old box gave it was not taken off${next ? " and the new sailing's vessel and dates were not written" : ""} - check its containers, Master B/L and dates yourself.`);
    else notes.push(`${jobNumber}: ${next ? "the new sailing's vessel and dates were not written" : "what the old box gave it was not taken off"} - ${whyNot(err)}`);
    if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment did not take a roll's or a removal's write", { shipmentId });
    return { ...done, written: [], cleared: departure, failed: true };
  }
}

/**
 * Takes these houses off the sailing's Master Job by its own leave (which asks for its split to be processed again, S1-Q4,
 * and takes the Master Job's containers off them). The ones taken off, with the containers that went, in words; the others are named.
 */
async function takeOff(sailing: CoLoadingSailingRecord, houses: readonly { id: string; jobNumber: string }[], actor: Actor, notes: string[]): Promise<Map<string, string[]>> {
  const left = new Map<string, string[]>();
  // Only to say what went: a read that fails says nothing and stops nothing.
  const containersOf = async (id: string) => (await containerRepository.listByShipmentId(id, actor.companyID).catch(() => [])).map((c) => c.containerNumber);
  for (const h of houses) {
    try {
      const had = await containersOf(h.id);
      await masterJobService.unlinkShipment(sailing.masterJobId!, actor.companyID, h.id, actor.userID);
      const has = had.length > 0 ? await containersOf(h.id) : [];
      left.set(h.id, had.filter((number) => !has.includes(number)).map((number) => `container ${number || "with no number"}`));
    } catch (err) {
      notes.push(`${h.jobNumber} could not be taken off the Master Job of ${nameOf(sailing)}: ${whyNot(err)}`);
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment could not be taken off the sailing's Master Job", { shipmentId: h.id });
    }
  }
  return left;
}

/**
 * The sailing as it is now; as it was read before when it cannot be read: what was saved stands, never a raw error after
 * it. Then whether it left meanwhile is not known - an ATD Departed wrote to `houses` may stay - and that is said
 * (review of system-29: it was taken as "not departed" without a word).
 */
async function readAgain(sailing: CoLoadingSailingRecord, companyId: string, houses: readonly { jobNumber: string }[], notes: string[]): Promise<CoLoadingSailingRecord> {
  try {
    return (await repo.get(sailing.id, companyId)) ?? sailing;
  } catch (err) {
    log.warn(err, "Co-Loading: the sailing could not be read again after a mark, a removal or a move", { sailingId: sailing.id });
    if (houses.length > 0) notes.push(`The sailing ${nameOf(sailing)} could not be read again, so it is not known whether it left meanwhile: check the actual departure of ${jobsOf(houses)} yourself.`);
    return sailing;
  }
}

/**
 * Takes back what the box gave shipments that do not sail in it (Test Council S1-01, S1-03, S2-06;
 * Review R1-M1, R1-m7): `offMj` - asked for, and held to each house's rule before - leave the
 * sailing's Master Job by its own leave first, so through it they get neither its ATD nor a share of
 * its costs. Then each of them - and, with `afterLeaving` (marked Short-shipped on, or removed from,
 * a sailing that has left), each of `shipments` in no Master Job then - gives back through its own
 * update what is still the box's: its departure first, then its containers, Master B/L, booking,
 * vessel, ETD, ETA and closings (writeOnto). One left on the Master Job gives back what only the cargo in
 * the box has (notInBoxAnyMore). What was taken off each is named in the answer.
 */
async function takeBack(
  sailing: CoLoadingSailingRecord,
  shipments: readonly { id: string; jobNumber: string; masterJobId: string | null }[],
  offMj: readonly { id: string; jobNumber: string }[],
  afterLeaving: boolean,
  actor: Actor,
  answer: { leftMasterJob: number; notes: string[] },
): Promise<ReadonlyMap<string, string[]>> {
  const departed = afterLeaving && stageHasLeft(sailing.stage);
  // The Master Job as it stood: what it gave each house is compared with it.
  const masterJob = sailing.masterJobId && (offMj.length > 0 || departed) ? await masterJobToCompare(sailing, offMj.length > 0 ? offMj : shipments, actor, answer.notes) : null;
  const left = offMj.length > 0 ? await takeOff(sailing, offMj, actor, answer.notes) : new Map<string, string[]>();
  answer.leftMasterJob += left.size;
  const day: SailingDeparted | null = departed ? { departureDate: sailing.departureDate, masterJobAtd: masterJob?.actualDeparture ?? null } : null;
  for (const s of shipments) {
    const off = left.has(s.id);
    // In no Master Job now: never on one, or just taken off it.
    const inNone = off || !s.masterJobId;
    if (!off && !(day && inNone)) continue;
    const write = await writeOnto(s.id, s.jobNumber, { sailing: factsOf(sailing, null), masterJob: off ? masterJob : null, departed: inNone ? day : null }, null, actor, answer.notes);
    const cleared = [...(left.get(s.id) ?? []), ...(write?.cleared ?? [])];
    if (cleared.length > 0) answer.notes.push(`${s.jobNumber}: taken off it as the box's - ${listWords(cleared)}.`);
  }
  if (departed) await notInBoxAnyMore(sailing, shipments.filter((s) => !left.has(s.id)), actor, answer.notes);
  return left;
}

/**
 * Shipments marked Short-shipped on a sailing that has left, and kept on its Master Job (the dialog's tick taken off: "left
 * on the Master Job with its own vessel and dates"): the departure had given them the box's vessel, voyage and dates, and
 * nothing took those back - they read as sailed. Each gives back what it still holds of them (masterJobService.takeBoxFactsBack).
 * Best effort: the mark stands, and one that can't is named with why.
 */
async function notInBoxAnyMore(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string; masterJobId: string | null }[], actor: Actor, notes: string[]): Promise<void> {
  const onIt = shipments.filter((s) => sailing.masterJobId && s.masterJobId === sailing.masterJobId);
  if (onIt.length === 0) return;
  const notTaken = (jobs: string, why: string) => notes.push(`${jobs}: the vessel, voyage and dates the box gave were not taken off - ${why.replace(/\.$/, "")}.`);
  let behind: Set<string>;
  try {
    behind = new Set((await repo.leftBehindAmong(onIt.map((s) => s.id), actor.companyID)).map((s) => s.id));
  } catch (err) {
    notTaken(jobsOf(onIt), "it could not be read whether they are left behind: check them yourself");
    log.warn(err, "Co-Loading: the shipments left behind could not be read after a Short-shipped mark", { sailingId: sailing.id });
    return;
  }
  for (const s of onIt.filter((x) => behind.has(x.id))) {
    try {
      const { why, was } = await masterJobService.takeBoxFactsBack(s.id, actor.companyID, { userID: actor.userID, role: actor.role });
      const taken = [
        ...(was.vessel ? [`Vessel ${was.vessel}`] : []),
        ...(was.voyage ? [`Voyage ${was.voyage}`] : []),
        ...(was.estimatedDeparture ? [`ETD ${dayWords(was.estimatedDeparture)}`] : []),
        ...(was.estimatedArrival ? [`ETA ${dayWords(was.estimatedArrival)}`] : []),
        ...(was.actualDeparture ? [`ATD ${dayWords(was.actualDeparture)}`] : []),
        ...(was.actualArrival ? [`ATA ${dayWords(was.actualArrival)}`] : []),
      ];
      if (why) notTaken(s.jobNumber, why);
      else if (taken.length > 0) notes.push(`${s.jobNumber}: taken off it as the box's - ${listWords(taken)}. It stays on the Master Job.`);
    } catch (err) {
      notTaken(s.jobNumber, whyNot(err));
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment did not give back the box's vessel and days", { shipmentId: s.id });
    }
  }
}

/**
 * A shipment that is Loaded on a sailing that has left takes the day it left as its ATD, when it is
 * in no Master Job and carries none yet (Test Council S1-07): linked late, or marked Loaded after
 * the departure was written. The day is the sailing's Master Job's ATD when it carries one - the
 * day the carrier gave; a sailing set to Departed before "Departed" set its departure date still
 * holds its planned day there - else its departure date (Review R1-m5). Through its own rules; what
 * is not written is named, and so is a Master Job that cannot be read: the mark or link stands
 * (second review, Minor 8).
 */
async function lateDeparture(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string; status: string; masterJobId: string | null; actualDeparture: string | null }[], actor: Actor, notes: string[]): Promise<void> {
  if (!stageHasLeft(sailing.stage)) return;
  const due: (typeof shipments)[number][] = [];
  for (const s of shipments) {
    if (s.status === CANCELLED_STATUS || s.actualDeparture) continue;
    if (!s.masterJobId) due.push(s);
    else if (s.masterJobId !== sailing.masterJobId) notes.push(`${s.jobNumber} is in another Master Job: its actual departure comes from there.`);
  }
  if (due.length === 0) return;
  let masterJob: { actualDeparture: string | null } | null = null;
  try {
    masterJob = sailing.masterJobId ? await masterJobRepository.getByIdForCompany(sailing.masterJobId, actor.companyID) : null;
  } catch (err) {
    notes.push(`The Master Job of ${nameOf(sailing)} could not be read, so the day it left is not known: no actual departure was written to ${jobsOf(due)} - set it on ${due.length === 1 ? "it" : "them"} yourself.`);
    log.warn(err, "Co-Loading: the sailing's Master Job could not be read for a late departure", { sailingId: sailing.id });
    return;
  }
  const day = masterJob?.actualDeparture || sailing.departureDate;
  if (!day) return;
  for (const s of due) {
    try {
      await shipmentService.update(s.id, actor.companyID, { actualDeparture: day }, actor.userID, actor.role);
    } catch (err) {
      notes.push(`${s.jobNumber}: the actual departure ${dayWords(day)} was not written - ${whyNot(err)}`);
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment did not take its sailing's departure", { shipmentId: s.id });
    }
  }
}

/**
 * Shipments left behind of their Master Job (`before`) that no longer are, their Short-shipped mark taken back: each takes
 * the Master Job's vessel, voyage and dates at once (masterJobService.giveBoxFacts). One that can't is named with why;
 * the mark, link or move stands. They carry its costs again, so its people are asked to process the split. The ids of
 * those that have the dates now.
 */
export async function backInBox(before: readonly { id: string; jobNumber: string; masterJobId: string }[], actor: Actor, notes: string[]): Promise<Set<string>> {
  const given = new Set<string>();
  if (before.length === 0) return given;
  const notGiven = (jobs: string, why: string) => notes.push(`${jobs}: the vessel, voyage and dates of the Master Job were not written - ${why.replace(/\.$/, "")}.`);
  let still: Set<string>;
  try {
    still = new Set((await repo.leftBehindAmong(before.map((s) => s.id), actor.companyID)).map((s) => s.id));
  } catch (err) {
    notGiven(jobsOf(before), "it could not be read whether they are in its box now: check them yourself");
    log.warn(err, "Co-Loading: the shipments left behind could not be read after a mark, a link or a move", {});
    return given;
  }
  for (const s of before.filter((b) => !still.has(b.id))) {
    try {
      const why = await masterJobService.giveBoxFacts(s.id, actor.companyID, { userID: actor.userID, role: actor.role });
      if (why) notGiven(s.jobNumber, why);
      else given.add(s.id);
    } catch (err) {
      notGiven(s.jobNumber, whyNot(err));
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment did not take its Master Job's vessel and days", { shipmentId: s.id });
    }
    await masterJobService.splitFollowsBox(s.masterJobId, actor.companyID, [s], "back_in_box", actor.userID, actor.role);
  }
  return given;
}

/** Those left behind already, before a Short-shipped mark or link; null when they could not be read: it goes on, and nobody is asked for the split. */
async function leftBehindBefore(shipmentIds: string[], actor: Actor): Promise<{ id: string }[] | null> {
  try {
    return await repo.leftBehindAmong(shipmentIds, actor.companyID);
  } catch (err) {
    log.warn(err, "Co-Loading: the shipments left behind could not be read before a Short-shipped mark", {});
    return null;
  }
}

/**
 * Of these shipments, those that are left behind of the Master Job they are on now and were not `before`: only what
 * sailed carries the box's costs, so its people are asked to process the split. Best effort: the mark or link stands.
 */
async function leftOutOfBox(shipmentIds: string[], before: readonly { id: string }[] | null, actor: Actor): Promise<void> {
  if (!before) return;
  try {
    const now = await repo.leftBehindAmong(shipmentIds, actor.companyID);
    for (const s of now.filter((n) => !before.some((b) => b.id === n.id))) await masterJobService.splitFollowsBox(s.masterJobId, actor.companyID, [s], "left_behind", actor.userID, actor.role);
  } catch (err) {
    log.warn(err, "Co-Loading: the shipments left behind could not be read to ask for their Master Job's split", {});
  }
}

// A roll: shipments moved from one sailing to another with what belongs to it (Owl Council 2, L4,
// T3, S1, S2). The move itself is the sailing service's, with all its rules (same service, a
// sailing still to come, the reason, all or none). Before it, each house the roll would take off a
// Master Job is held to its own rule: one refused refuses the roll (Test Council S1-04, V-S1); the
// new sailing's facts are written through each shipment's own rules, so one the person may not
// change is still moved and named (Review R1-m9). What follows is best effort and said in the answer
// - the move stands either way: off the old sailing's Master Job with what it gave the house, its
// departure too where it did not sail in the box (Review R1-M1), the new sailing's facts on the
// shipments, and a line in each shipment's chat for its Person in Charge and Sales Person saying
// exactly what was done (S1-03).
// What a step could not write is kept on the sailing it was taken on, to be put right by hand (Council Outlay 19, T2).
class CoLoadingRollService {
  /** The answer of a step, once its notes are kept on the sailing. */
  private async kept<T extends { notes: string[] }>(sailingId: string, answer: T, actor: Actor): Promise<T> {
    await coLoadingTodoService.keep(sailingId, answer.notes, actor);
    return answer;
  }

  async move(sailingId: string, asked: string[], toSailingId: string, reason: string, options: RollOptions, actor: Actor, single = false, within?: WithinBox): Promise<RollOutcome> {
    return this.kept(sailingId, await this.moveNow(sailingId, asked, toSailingId, reason, options, actor, single, within), actor);
  }

  private async moveNow(sailingId: string, asked: string[], toSailingId: string, reason: string, options: RollOptions, actor: Actor, single: boolean, within?: WithinBox): Promise<RollOutcome> {
    const shipmentIds = asStored(asked);
    // What nobody may do comes first: no one is sent to a colleague or a manager over a move that is refused anyway.
    await coLoadingSailingService.moveAsked(sailingId, toSailingId, reason, actor.companyID, shipmentIds.length > 1);
    // As they stand before the move: which of them sit on the Master Job of the sailing they leave.
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    const before = from ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onOld = from?.masterJobId ? before.filter((s) => s.masterJobId === from.masterJobId) : [];
    const leaving = options.leaveMasterJob ? onOld : [];
    const refused = await notYours(leaving, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(
        `${RULE} can take ${jobsOf(refused)} off the Master Job of ${from ? nameOf(from) : "the sailing"}. Nothing was moved: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to move ${one ? "it" : "them"} without it.`,
      );
    }
    // A house stuffed in a box at the hub would leave in that box all the same (Test Council S5-05): refused before
    // anything moves. While the warehouse does not answer, nothing is known and nothing changes.
    const hub = await warehouseFactsOf(before.map((s) => s.id));
    const stuffed = stuffedRefusal(before, hub, "moved");
    if (stuffed) throw APIError.failedPrecondition(stuffed);
    // One left behind of its Master Job, kept on it and moved back to its sailing, is in the box again.
    const stay = shipmentIds.filter((id) => isUuid(id) && !leaving.some((s) => s.id === id));
    const behind = await repo.leftBehindAmong(stay, actor.companyID);
    if (single) await coLoadingSailingService.moveShipment(sailingId, shipmentIds[0] ?? "", toSailingId, reason, actor);
    else await coLoadingSailingService.moveShipments(sailingId, shipmentIds, toSailingId, reason, actor, within);
    const target = actor.role === AGENT_ROLE ? null : await repo.get(toSailingId, actor.companyID).catch(() => null);
    const where = target ? nameOf(target) : "another sailing";
    await coLoadingAgentRecordService.weDid(sailingId, "moved", shipmentIds, (jobs) => ({ text: sentences(`Moved to ${where}: ${jobs}`, reason.trim() && `Reason: ${reason.trim()}`), agentText: `Moved to ${where}: ${jobs}` }), actor, toSailingId);
    const outcome: RollOutcome = { moved: before.length || shipmentIds.length, copied: 0, leftMasterJob: 0, notes: [] };
    // Only planned into a box at the hub, not stuffed: moved, and the person is told to have it taken off the plan (S5-05).
    const planned = plannedNote(before, hub);
    if (planned) outcome.notes.push(planned);
    const inBoxAgain = await backInBox(behind, actor, outcome.notes);
    // The move is saved: from here on a read that fails is said, never answered as a raw error (second review, Minor 8).
    let to: CoLoadingSailingRecord | null;
    try {
      to = await repo.get(toSailingId, actor.companyID);
    } catch (err) {
      outcome.notes.push("The shipments were moved, but the new sailing could not be read: nothing else was done - no vessel or dates written, none taken off the old Master Job, nobody told in the chat. Do it yourself.");
      log.warn(err, "Co-Loading roll: the new sailing could not be read after the move", { sailingId, toSailingId });
      return outcome;
    }
    if (!from || !to) return outcome;

    // Off the Master Job of the old sailing, read as it stood first: what it gave the house is compared with it -
    // and, rolled off a sailing that has left, the day it left (Review R1-M1).
    // The stage as it is now, after the move: one set to Departed meanwhile may have written its ATD already (COL-2803).
    const old = stageHasLeft(from.stage) ? from : await readAgain(from, actor.companyID, before, outcome.notes);
    const hasLeft = stageHasLeft(old.stage);
    const oldMj = from.masterJobId && (leaving.length > 0 || hasLeft) ? await masterJobToCompare(from, leaving.length > 0 ? leaving : before, actor, outcome.notes) : null;
    const left = leaving.length > 0 ? await takeOff(from, leaving, actor, outcome.notes) : new Map<string, string[]>();
    outcome.leftMasterJob = left.size;
    const stillOn = new Set(onOld.filter((s) => !left.has(s.id)).map((s) => s.id));
    if (!options.leaveMasterJob && onOld.length > 0) outcome.notes.push(`${shipmentsWords(onOld.length)} ${onOld.length === 1 ? "is" : "are"} still on the Master Job of ${nameOf(from)}: its Master B/L and dates keep being written to ${onOld.length === 1 ? "it" : "them"}.`);

    // The new sailing's facts, and what the old box gave them taken off, through each shipment's own rules.
    // A failed read is said as such, not as a service with no transit days: the ETA is then kept and named, never cleared.
    const transit = await coLoadingServiceService.get(from.serviceId, actor.companyID).catch((err: unknown) => {
      log.warn(err, "Co-Loading roll: the service's transit days could not be read", { sailingId: from.id, serviceId: from.serviceId });
      return "unread" as const;
    });
    const next = options.copyFacts ? factsOf(to, transit === "unread" ? null : transit, transit === "unread") : null;
    const departed: SailingDeparted | null = hasLeft ? { departureDate: old.departureDate, masterJobAtd: oldMj?.actualDeparture ?? null } : null;
    const done = new Map<string, { written: string[]; cleared: string[]; stale: string[] }>();
    const keptEtaWarehouse: string[] = [];
    for (const s of before) {
      const off = left.has(s.id);
      // In no Master Job now - never on one, or just taken off it: rolled off a sailing that has left, it gives back the day it left.
      const inNone = off || !s.masterJobId;
      const write = next || off || (departed && inNone) ? await writeOnto(s.id, s.jobNumber, { sailing: factsOf(from, transit === "unread" ? null : transit), masterJob: off ? oldMj : null, departed: inNone ? departed : null }, next, actor, outcome.notes) : null;
      // Copied is what was really written from the new sailing, not "neither skipped nor refused".
      if (write && write.written.length > 0) outcome.copied += 1;
      if (write && write.departure.length > 0) outcome.notes.push(`${s.jobNumber}: its ${listWords(write.departure)} ${write.departure.length === 1 ? "was" : "were"} taken off - it did not sail in ${nameOf(from)}.`);
      if (next && write?.skipped && !write.failed && !inBoxAgain.has(s.id)) outcome.notes.push(`${s.jobNumber}: its vessel and dates were left as they are - ${write.skipped}`);
      if (write?.keptEtaWarehouse && !write.failed) keptEtaWarehouse.push(`${s.jobNumber} (${dayWords(write.keptEtaWarehouse)})`);
      const kept = write?.departureKept ?? [];
      const stale = [
        // The old box's vessel may have been taken off (Review R1-m7): what was not done is that the new one was written.
        // Back in its Master Job's box, it has them from there.
        ...((!next || !write || write.failed || write.skipped) && !inBoxAgain.has(s.id) ? [`the vessel and dates of ${nameOf(to)} were not written to it`] : []),
        ...(kept.length > 0 ? [`its ${listWords(kept)} of ${nameOf(from)} ${kept.length === 1 ? "is" : "are"} still on it`] : []),
        // An ATD left on it as it is neither of the old box's days: one to check (second review, Minor 1).
        ...(write?.toCheck ? [`its ATD ${dayWords(write.toCheck)} is still on it`] : []),
        ...(stillOn.has(s.id) ? [`it is still on the Master Job of ${nameOf(from)}`] : []),
        ...(write && !write.failed ? write.stale : []),
      ];
      done.set(s.id, { written: write?.written ?? [], cleared: [...(left.get(s.id) ?? []), ...(write?.cleared ?? [])], stale });
    }

    // The ETA Warehouse/HUB is not written by a move: the old one is said, for all in one line.
    if (keptEtaWarehouse.length > 0) outcome.notes.push(`The old ETA Warehouse/HUB was kept on ${listWords(keptEtaWarehouse)}: a move writes none. Check it yourself.`);

    // The ETA is the service's transit days: not read, the person who rolled is told too, not only the chat (COL-2744).
    if (next && transit === "unread") {
      const noEta = before.filter((s) => (done.get(s.id)?.written.length ?? 0) > 0);
      if (noEta.length > 0) outcome.notes.push(`No ETA of ${nameOf(to)} was written to ${jobsOf(noEta)}: its service's transit days could not be read. Set it yourself.`);
    }

    // Each shipment's people are told in its chat: where it went, why, what was done and what still shows the old sailing.
    const untold: string[] = [];
    const users = await readAs(actor.role, actor.companyID).then(companyUsers).catch((err: unknown) => {
      log.warn(err, "Co-Loading roll: the company's users could not be read", { sailingId: from.id });
      return null;
    });
    for (const s of before) {
      try {
        const people = await repo.peopleOf(s.id, actor.companyID);
        if (!people) continue;
        if (!users) throw new Error("the company's users could not be read");
        const notice = rolledNotice(people, { from: nameOf(from), to: nameOf(to), reason: reason.trim() }, done.get(s.id) ?? { written: [], cleared: [], stale: [] }, users, actor.userID);
        await shipmentCommentRepository.createForCompany(actor.companyID, { shipmentId: s.id, authorId: actor.userID, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      } catch (err) {
        untold.push(s.jobNumber);
        log.warn(err, "Co-Loading roll: a moved shipment's people could not be told", { shipmentId: s.id });
      }
    }
    // Only the ones not told are named: the others were (Test Council S1-12).
    if (untold.length > 0 && !users) outcome.notes.push(`The people of ${untold.join(", ")} could not be told in ${untold.length === 1 ? "its chat" : "their chats"} - the company's users could not be read: tell them yourself.`);
    else if (untold.length > 0)
      outcome.notes.push(untold.length === before.length ? "The shipments' people could not be told in their chats: tell them yourself." : `The people of ${untold.join(", ")} could not be told in ${untold.length === 1 ? "its chat" : "their chats"}: tell them yourself.`);
    return outcome;
  }

  /**
   * "Remove from sailing", and - when asked (`leaveMasterJob`, the dialog's tick, on by default) -
   * off the sailing's Master Job too, with what the box gave them (Test Council S1-01, S2-06): a house
   * that does not sail in the box would get its ATD through the Master Job and keep its share of the
   * box's costs. Leaving the Master Job is held to each house's own rule before anything is taken off.
   * Removed from a sailing that has left, a shipment in no Master Job then gives back the day it left
   * as its ATD (Review R1-M1).
   */
  async remove(sailingId: string, asked: string[], reason: string | undefined, leaveMasterJob: boolean, actor: Actor, single = false): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> {
    return this.kept(sailingId, await this.removeNow(sailingId, asked, reason, leaveMasterJob, actor, single), actor);
  }

  private async removeNow(sailingId: string, asked: string[], reason: string | undefined, leaveMasterJob: boolean, actor: Actor, single: boolean): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> {
    const shipmentIds = asStored(asked);
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    // Read before they leave the sailing: once off it, they are not its shipments. Always - it may be set to Departed meanwhile.
    const facts = from ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onMj = leaveMasterJob && from?.masterJobId ? facts.filter((s) => s.masterJobId === from.masterJobId) : [];
    const refused = await notYours(onMj, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(`${RULE} can take ${jobsOf(refused)} off the Master Job of ${nameOf(from!)}. Nothing was removed: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to remove ${one ? "it" : "them"} all the same.`);
    }
    // As a roll (Test Council S5-05): a house stuffed in a box at the hub is not taken off its sailing - it would leave
    // in the box all the same; one only planned into a box is, with a note. Asked only where the warehouse knows any of them.
    const hub = from ? await warehouseFactsOf(shipmentIds) : new Map<string, WarehouseFact>();
    const inBox = hub.size > 0 ? facts : [];
    const stuffed = stuffedRefusal(inBox, hub, "removed");
    if (stuffed) throw APIError.failedPrecondition(stuffed);
    const removed = single ? (await coLoadingSailingService.unlinkShipment(sailingId, shipmentIds[0] ?? "", actor, reason), 1) : (await coLoadingSailingService.unlinkShipments(sailingId, shipmentIds, actor, reason)).removed;
    await coLoadingAgentRecordService.weDid(sailingId, "out", shipmentIds, (jobs) => ({ text: sentences(`Taken out of the box: ${jobs}`, reason?.trim() ? `Reason: ${reason.trim()}` : ""), agentText: `Taken out of the box: ${jobs}` }), actor);
    const answer = { removed, leftMasterJob: 0, notes: [] as string[] };
    const planned = plannedNote(inBox, hub);
    if (planned) answer.notes.push(planned);
    // The stage as it is now, after the removal: one set to Departed meanwhile may have written its ATD already (COL-2803).
    const now = from && !stageHasLeft(from.stage) ? await readAgain(from, actor.companyID, facts, answer.notes) : from;
    const afterLeaving = !!now && stageHasLeft(now.stage);
    if (now && (onMj.length > 0 || afterLeaving)) await takeBack(now, facts, onMj, afterLeaving, actor, answer);
    return answer;
  }

  /**
   * Marks where shipments stand in the box (the sailing service's rules), and with it what belongs
   * to the mark: a house marked Short-shipped is taken off the sailing's Master Job when asked
   * (`leaveMasterJob`, on by default) - held to its own rule first - so the box's ATD never reaches
   * it (Test Council S1-01), and gives back what the box gave it, its departure too; on a sailing that
   * has left, one in no Master Job then gives back the day it left as its ATD (Review R1-M1). A
   * shipment marked Loaded on a sailing that has left takes the day it left (S1-07). One whose Short-shipped mark is
   * taken back while it is on its Master Job takes that one's vessel and actual days (backInBox).
   *
   * `leaveMasterJob` left out: the page did not ask. A shipment to be marked Short-shipped that is on
   * the Master Job is then refused, never silently left on it: the page reads the Master Job again and asks.
   *
   * `said`: Short-shipped takes its reason, always (Council Outlay 18, T6); Loaded may take how many colli went in.
   */
  async mark(sailingId: string, ids: string[], state: string, leaveMasterJob: boolean | undefined, actor: Actor, within?: WithinBox, said?: LoadMarkSaid): Promise<{ marked: number; leftMasterJob: number; notes: string[] }> {
    return this.kept(sailingId, await this.markNow(sailingId, ids, state, leaveMasterJob, actor, within, said), actor);
  }

  private async markNow(sailingId: string, ids: string[], state: string, leaveMasterJob: boolean | undefined, actor: Actor, within?: WithinBox, said?: LoadMarkSaid): Promise<{ marked: number; leftMasterJob: number; notes: string[] }> {
    const shipmentIds = asStored(ids);
    const saying = await saidOf(state, shipmentIds, said, actor.companyID);
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    const asked = from && (state === "short_shipped" || state === "loaded") ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onMj = state === "short_shipped" && leaveMasterJob && from?.masterJobId ? asked.filter((s) => s.masterJobId === from.masterJobId) : [];
    const refused = await notYours(onMj, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(`${RULE} can take ${jobsOf(refused)} off the Master Job of ${nameOf(from!)}. Nothing was marked: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to mark ${one ? "it" : "them"} all the same.`);
    }
    // A Loaded mark given by hand asks the warehouse too (Review 5, M2: ticking every house and marking it Loaded,
    // then Departed, went round the check on "the rest was loaded"). Cargo the warehouse still has at the hub is
    // not marked Loaded. Nothing is known - and nothing changes - when the warehouse does not answer.
    if (state === "loaded" && asked.length > 0) {
      const behind = keptBehindRefusal(asked, await warehouseFactsOf(asked.map((s) => s.id)), "marked");
      if (behind) throw APIError.failedPrecondition(behind);
    }
    // As a roll and a removal: a house stuffed in a box at the hub leaves in it all the same, so it is not left behind.
    if (state === "short_shipped" && asked.length > 0) {
      const stuffed = stuffedRefusal(asked, await warehouseFactsOf(asked.map((s) => s.id)), "marked");
      if (stuffed) throw APIError.failedPrecondition(stuffed);
    }
    const unasked = state === "short_shipped" && leaveMasterJob === undefined && from?.masterJobId ? asked.filter((s) => s.masterJobId === from.masterJobId && s.status !== CANCELLED_STATUS) : [];
    if (unasked.length > 0) {
      const one = unasked.length === 1;
      throw APIError.failedPrecondition(`${jobsOf(unasked)} ${one ? "is" : "are"} on the Master Job of ${nameOf(from!)}. Nothing was marked: read the page again, then say whether to take ${one ? "it" : "them"} off the Master Job too.`);
    }
    const behind = state === "short_shipped" ? [] : await repo.leftBehindAmong(shipmentIds.filter(isUuid), actor.companyID);
    const already = state === "short_shipped" ? await leftBehindBefore(shipmentIds.filter(isUuid), actor) : null;
    const { marked } = await coLoadingSailingService.setLoadStates(sailingId, shipmentIds, state, actor, within, saying);
    // In hub is our own hub's word: nothing of the agent's.
    if (state !== "in_hub") await coLoadingAgentRecordService.weDid(sailingId, "marked", shipmentIds, (jobs) => ({ text: markWords(state, jobs, saying?.words) }), actor);
    const answer = { marked, leftMasterJob: 0, notes: [] as string[] };
    await backInBox(behind, actor, answer.notes);
    // The stage as it is now, after the mark: one set to Departed while this mark was on its way has
    // written its ATD on the shipment already, and Short-shipped takes it back as after any departure (COL-2803);
    // marked Loaded, a shipment Departed took for left behind has none yet, and gets it below.
    // Departed looks again too, once its dates are written (takeBackLate): whichever of the two ends last finds it.
    const now = from && (state === "short_shipped" || state === "loaded") && !stageHasLeft(from.stage) ? await readAgain(from, actor.companyID, asked, answer.notes) : from;
    const afterLeaving = !!now && state === "short_shipped" && stageHasLeft(now.stage);
    const left = now && (onMj.length > 0 || afterLeaving) ? await takeBack(now, asked, onMj, afterLeaving, actor, answer) : new Map<string, string[]>();
    if (state === "short_shipped") await leftOutOfBox(shipmentIds.filter(isUuid), already, actor);
    // Marked before the box leaves and kept on the Master Job, it follows that one's vessel and dates no more: what it has
    // of them stays on it, and is said (after the departure they are taken back).
    const kept = now && marked > 0 && state === "short_shipped" && !afterLeaving && now.masterJobId ? asked.filter((s) => s.masterJobId === now.masterJobId && !left.has(s.id) && s.status !== CANCELLED_STATUS) : [];
    if (kept.length > 0) {
      const one = kept.length === 1;
      answer.notes.push(`${jobsOf(kept)} ${one ? "stays" : "stay"} on the Master Job with the vessel and dates ${one ? "it has" : "they have"} now, and ${one ? "follows" : "follow"} the Master Job's no more: correct them on the ${one ? "shipment" : "shipments"} yourself.`);
    }
    if (now && state === "loaded" && stageHasLeft(now.stage)) {
      // Left meanwhile: read again too, so an ATD Departed has written since is not written over.
      const sailed = now === from ? asked : await this.asTheyAre(now, asked, actor, answer.notes);
      await lateDeparture(now, sailed, actor, answer.notes);
    }
    return answer;
  }

  /** These shipments of the sailing as they stand now; none when they cannot be read, and that is said: the mark stands. */
  private async asTheyAre(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string }[], actor: Actor, notes: string[]) {
    try {
      return (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipments.some((x) => x.id === s.id));
    } catch (err) {
      notes.push(`The sailing ${nameOf(sailing)} left meanwhile, and ${jobsOf(shipments)} could not be read again: no actual departure was written - check it yourself.`);
      log.warn(err, "Co-Loading: shipments marked Loaded could not be read again for their departure", { sailingId: sailing.id });
      return [];
    }
  }

  /**
   * Links shipments to the sailing (the sailing service's rules): one linked Loaded to a sailing that has left takes the day it
   * left (Test Council S1-07). The link is saved first: a read after it that fails is said, never a raw error (second review, Minor 8).
   * What a shipment has empty of the sailing's vessel and dates is filled in (Council Outlay 19, K1): `filled` of them;
   * `differs`, those that hold another value, which the page asks about. Not one linked as left behind, and nothing of
   * what an agent's account links: it may change no shipment - our people see the difference on Linked shipments.
   */
  async link(sailingId: string, asked: string[], actor: Actor, reason?: string, loadState?: string, within?: WithinBox, said?: LoadMarkSaid): Promise<{ linked: number; notes: string[]; filled: number; differs: string[] }> {
    return this.kept(sailingId, await this.linkNow(sailingId, asked, actor, reason, loadState, within, said), actor);
  }

  private async linkNow(sailingId: string, asked: string[], actor: Actor, reason?: string, loadState?: string, within?: WithinBox, said?: LoadMarkSaid): Promise<{ linked: number; notes: string[]; filled: number; differs: string[] }> {
    const shipmentIds = asStored(asked);
    const saying = loadState === "short_shipped" ? await saidOf(loadState, shipmentIds, said, actor.companyID) : undefined;
    // A Loaded link to a sailing that has left asks the warehouse first, as a Loaded mark given by hand does: it would
    // give the house the box's departure (Test Council S5-06). Only a sailing that has left keeps the mark on the link;
    // the job numbers are read only where the warehouse knows any of them. Linked Short-shipped, a house stuffed in a
    // box at the hub is refused as a mark is: it leaves in that box all the same.
    if ((loadState === "loaded" || loadState === "short_shipped") && isUuid(sailingId)) {
      const sailing = await repo.get(sailingId, actor.companyID);
      const hub = sailing && stageHasLeft(sailing.stage) ? await warehouseFactsOf(shipmentIds) : new Map<string, WarehouseFact>();
      if (hub.size > 0) {
        const houses = await repo.shipmentsToLink(shipmentIds.filter(isUuid), actor.companyID);
        const refused = loadState === "loaded" ? keptBehindRefusal(houses, hub, "linked") : stuffedRefusal(houses, hub, "linked");
        if (refused) throw APIError.failedPrecondition(refused);
      }
    }
    // One left behind of its Master Job, taken off that sailing and linked to it anew, is in the box again.
    const behind = loadState === "short_shipped" ? [] : await repo.leftBehindAmong(shipmentIds.filter(isUuid), actor.companyID);
    const already = loadState === "short_shipped" ? await leftBehindBefore(shipmentIds.filter(isUuid), actor) : null;
    const { linked } = await coLoadingSailingService.linkShipments(sailingId, shipmentIds, actor, reason, loadState, within, saying);
    await coLoadingAgentRecordService.weDid(sailingId, "put", shipmentIds, (jobs) => ({ text: sentences(`Put in the box: ${jobs}`, saying ? `Short-shipped: ${saying.words}` : "") }), actor);
    const notes: string[] = [];
    await backInBox(behind, actor, notes);
    if (loadState === "short_shipped") await leftOutOfBox(shipmentIds.filter(isUuid), already, actor);
    // Before the day it left is written: a shipment that has departed takes nothing more.
    const { filled, differs } = loadState === "short_shipped" || actor.role === AGENT_ROLE ? { filled: 0, differs: [] } : await coLoadingCopyService.fillEmpty(sailingId, shipmentIds, actor, notes);
    if (loadState === "loaded") {
      try {
        const sailing = await repo.get(sailingId, actor.companyID);
        if (sailing && stageHasLeft(sailing.stage)) await lateDeparture(sailing, (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)), actor, notes);
      } catch (err) {
        notes.push("The shipments were linked, but they could not be read again: their actual departure was not written - set it on them yourself.");
        log.warn(err, "Co-Loading: a late link's shipments could not be read for their departure", { sailingId });
      }
    }
    // On its Master Job already, one linked as left behind may hold the departure it gave: as after a mark (takeBack).
    if (loadState === "short_shipped") {
      try {
        const sailing = await repo.get(sailingId, actor.companyID);
        if (sailing && stageHasLeft(sailing.stage)) await notInBoxAnyMore(sailing, (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)), actor, notes);
      } catch (err) {
        notes.push("The shipments were linked, but they could not be read again: check their vessel and dates yourself.");
        log.warn(err, "Co-Loading: shipments linked as Short-shipped could not be read for what the box gave them", { sailingId });
      }
    }
    return { linked, notes, filled, differs };
  }
}

/** What "Departed" (or a set-back) is asked to do with the stage. */
export interface DepartureInput {
  markLoaded: boolean;
  /** How many unmarked shipments the dialog showed (Test Council S1-12). */
  unmarkedSeen?: number;
  /** The day it left, YYYY-MM-DD: its departure date becomes it (S1-Q2 (b)). */
  actualDeparture?: string;
  /** Write that day as the ATD to the Master Job and the loaded shipments; left out, it is written (as before). */
  writeAtd?: boolean;
  /** Write it over an ATD already recorded that differs (S1-02); left out, theirs stays. */
  replaceAtd?: boolean;
  /**
   * The houses of the Master Job that did not sail which the person agreed to take off it first, as
   * the dialog showed them (S1-01, Review R1-M2): only those still not-sailed houses of it are taken
   * off; any other stays, and while one does - but for a Short-shipped one, which keeps its own dates -
   * the Master Job's ATD is left unwritten.
   */
  leaveMasterJobIds?: string[];
  /** The houses of the Master Job on no sailing that the person says sailed in this box: counted as sailed, they get the ATD through the Master Job (Review R1-M2). */
  sailedInBoxIds?: string[];
  /** On a manager's set-back of a sailing that has left: clear the ATD where it is still its departure date (S1-08). */
  clearAtd?: boolean;
  /** A manager's reason to go ahead with a screening match aboard (S2-Q2 (b)). */
  screeningReason?: string;
  /** As the sailing leaves: the status to set its loaded shipments to (Council Outlay 19, D3); left out, none is changed. */
  shipmentStatus?: string;
}

/** What the dialog asks the departure preview for: the day typed and its ticks and answers, as the stage change would send them (Review R1-m10). */
export type DepartureAsked = Pick<DepartureInput, "actualDeparture" | "replaceAtd" | "leaveMasterJobIds" | "sailedInBoxIds"> & { markLoaded?: boolean };

/** What the plan takes of a stage change's ticks and answers. */
type DepartureOptions = { leaveMasterJobIds: string[]; sailedInBoxIds: string[]; replace: boolean };

/** The houses a request names, each once, at most what one call takes: only ids, the rest is no house. */
const idsOf = (ids: readonly string[] | undefined): string[] => [...new Set(asStored((ids ?? []).filter(isUuid)))].slice(0, LINK_AT_ONCE_MAX);

const optionsOf = (asked: { replaceAtd?: boolean; leaveMasterJobIds?: string[]; sailedInBoxIds?: string[] }): DepartureOptions => ({
  leaveMasterJobIds: idsOf(asked.leaveMasterJobIds),
  sailedInBoxIds: idsOf(asked.sailedInBoxIds),
  replace: asked.replaceAtd === true,
});

/**
 * The houses that stay on the Master Job and did not sail, in words for the note that its ATD was not written (Review
 * R1-M2), and the step that puts it right once the sailing has left and Departed's dialog opens no more (second review,
 * Minor 5): the Master Job's own page.
 */
function stillOnWords(houses: readonly NotSailedHouse[]): string {
  const said = houses.filter((h) => h.place !== "off_sailing");
  const unsaid = houses.filter((h) => h.place === "off_sailing");
  const is = (n: number) => (n === 1 ? "is" : "are");
  const pronoun = (n: number) => (n === 1 ? "it is" : "they are");
  const why = [
    ...(said.length > 0 ? [`${said.map((h) => `${h.jobNumber} (${notSailedWords(h)})`).join(", ")} ${is(said.length)} on it and did not sail in this box`] : []),
    ...(unsaid.length > 0 ? [`${jobsOf(unsaid)} ${is(unsaid.length)} on it and on no sailing, not said to have sailed in this box`] : []),
  ].join("; ");
  const once =
    said.length > 0 && unsaid.length > 0
      ? `${jobsOf(said)} ${is(said.length)} taken off it, and ${jobsOf(unsaid)} taken off it or known to have sailed in this box`
      : said.length > 0
        ? `${pronoun(said.length)} taken off it`
        : `${pronoun(unsaid.length)} taken off it, or known to have sailed in this box`;
  return `${why}. Write the ATD on the Master Job's page once ${once}.`;
}

/**
 * How an ATD left as it is because it differs is put right once the sailing has left and Departed's dialog opens no
 * more (second review, Minor 5): on the Master Job's own page, or a manager sets the sailing back and Departed again.
 */
const replaceLater = (day: string, over: string) => `To put ${dayWords(day)} over ${over}, write it on the Master Job's page, or a manager sets the sailing back and sets Departed again with "Replace" ticked.`;

/** A shipment of the Master Job as "Departed" weighs it. */
const houseOf = (s: { id: string; jobNumber: string; status: string; actualDeparture: string | null; personInCharge: string; holidayCover: string; masterJobId: string | null }): DepartureHouse => ({
  id: s.id,
  jobNumber: s.jobNumber,
  status: s.status,
  actualDeparture: s.actualDeparture,
  personInCharge: s.personInCharge,
  holidayCover: s.holidayCover,
  masterJobId: s.masterJobId,
});

/**
 * "Departed" in one step (Owl Council 2, L13): the stage is set by the sailing's own rules, the day
 * it left becomes its departure date (Test Council S1-Q2 (b)), and - unless unticked - that day is
 * written as the Actual Departure where it belongs: to the sailing's Master Job, which carries it to
 * its houses, and to each loaded shipment that is in no Master Job, through the shipment's own rules.
 * What it writes is worked out first (lib/coLoadingRoll departurePlan): never through the Master Job
 * onto a house that did not sail (S1-01), never over an ATD already recorded unasked (S1-02), and
 * only where the one who sets it may change the house - checked before the stage is touched (S1-04).
 * A shipment's status is not changed: its own page offers it.
 */
class CoLoadingDepartureService {
  /**
   * The sailing's box as "Departed" weighs it: its shipments with their marks, its Master Job and
   * that Master Job's houses - for each house not on this sailing, the other live sailing it is on,
   * by name (Review R1-M2).
   */
  private async boxOf(sailing: CoLoadingSailingRecord, companyId: string) {
    const links = await repo.linksForDeparture(sailing.id, companyId);
    const masterJob = sailing.masterJobId ? await masterJobRepository.getByIdForCompany(sailing.masterJobId, companyId) : null;
    const houses = masterJob ? (await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).map(houseOf) : [];
    const onThis = new Set(links.map((l) => l.id));
    const away = houses.filter((h) => !onThis.has(h.id)).map((h) => h.id);
    const elsewhere = new Map((away.length > 0 ? await repo.sailingsOf(away, companyId) : []).map((l) => [l.shipmentId, nameOf(l)]));
    const leftBehind = masterJob && away.length > 0 ? await repo.leftBehindOf(masterJob.id, companyId) : new Set<string>();
    return { links, masterJob, houses, elsewhere, leftBehind };
  }

  private planFrom(box: Awaited<ReturnType<CoLoadingDepartureService["boxOf"]>>, day: string, markLoaded: boolean, options: DepartureOptions): DeparturePlan & { mczNumber: string; masterJobAtd: string | null } {
    const { links, masterJob, houses, elsewhere, leftBehind } = box;
    const plan = departurePlan({ day, masterJob: masterJob && { id: masterJob.id, mczNumber: masterJob.mczNumber, actualDeparture: masterJob.actualDeparture }, houses, links, elsewhere, leftBehind, markLoaded, ...options, cancelledStatus: CANCELLED_STATUS });
    return { ...plan, mczNumber: masterJob?.mczNumber ?? "", masterJobAtd: masterJob?.actualDeparture ?? null };
  }

  private async planOf(sailing: CoLoadingSailingRecord, day: string, markLoaded: boolean, options: DepartureOptions, companyId: string): Promise<DeparturePlan & { mczNumber: string; masterJobAtd: string | null }> {
    return this.planFrom(await this.boxOf(sailing, companyId), day, markLoaded, options);
  }

  /** What a box we send ourselves has no record of as it leaves (Council Outlay 19, C3); "" where it could not be read: the stage change judges again. */
  private async boxLackingOf(sailing: CoLoadingSailingRecord, companyId: string): Promise<string> {
    try {
      return await ownBoxLackingOf(sailing, await coLoadingServiceService.get(sailing.serviceId, companyId), companyId);
    } catch (err) {
      log.warn(err, "Co-Loading: what the box lacks could not be read for the Departed dialog", { sailingId: sailing.id });
      return "";
    }
  }

  /**
   * What "Departed" would write, for its dialog: no write, for everyone. Its houses that did not sail
   * are listed whatever was answered for them; what differs and what the person may not change follow
   * the day, the ticks and the answers the dialog holds (`asked`), as the step would weigh them - the
   * shipments it would really change (Review R1-m10).
   */
  async preview(id: string, actor: Actor, asked: DepartureAsked = {}): Promise<SailingDeparture> {
    // The list's length is not checked on a query by its type, as it is on the stage change's body.
    for (const ids of [asked.leaveMasterJobIds, asked.sailedInBoxIds])
      if (ids && ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    const sailing = isUuid(id) ? await repo.get(id, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const box = await this.boxOf(sailing, actor.companyID);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked.actualDeparture ?? "") ? asked.actualDeparture! : "";
    const plan = this.planFrom(box, day, asked.markLoaded === true, optionsOf(asked));
    const counted = box.links.filter((l) => l.status !== CANCELLED_STATUS);
    return {
      masterJob: box.masterJob ? { mczNumber: box.masterJob.mczNumber, actualDeparture: box.masterJob.actualDeparture } : null,
      notSailed: plan.notSailed.map((h) => ({ shipmentId: h.id, jobNumber: h.jobNumber, place: h.place, ...(h.sailing !== undefined ? { sailing: h.sailing } : {}) })),
      recorded: counted.flatMap((l) => (l.actualDeparture ? [{ shipmentId: l.id, jobNumber: l.jobNumber, actualDeparture: l.actualDeparture }] : [])),
      differing: plan.differing,
      notYours: (await notYours(once(plan.touched), actor)).map((h) => h.jobNumber).sort(),
      // Counted nowhere but still on the Master Job, so its save writes them: the dialog names them as cancelled (second review, Minor 4).
      cancelledOnMasterJob: box.houses.filter((h) => h.status === CANCELLED_STATUS).map((h) => h.jobNumber).sort(),
      boxLacking: stageHasLeft(sailing.stage) ? "" : await this.boxLackingOf(sailing, actor.companyID),
    };
  }

  async setStage(id: string, stage: string, input: DepartureInput, actor: Actor): Promise<CoLoadingSailingItem> {
    // Checked before anything is set: a stage is not set over a status that cannot be.
    const status = input.shipmentStatus?.trim() ? coLoadingStatusService.check(input.shipmentStatus) : null;
    if (status && !stageHasLeft(stage)) throw APIError.invalidArgument("The loaded shipments' status is set as the sailing leaves.");
    const sailing = await this.stageNow(id, stage, input, actor);
    if (status) sailing.statuses = await coLoadingStatusService.setLoaded(sailing.id, status, actor);
    await coLoadingTodoService.keep(sailing.id, [...(sailing.atd?.notes ?? []), ...(sailing.statuses?.refused ?? []).map((r) => `${r.jobNumber}: the status "${status}" was not set - ${r.reason}`)], actor);
    return sailing;
  }

  private async stageNow(id: string, stage: string, input: DepartureInput, actor: Actor): Promise<CoLoadingSailingItem> {
    const day = (input.actualDeparture ?? "").trim();
    // No stage at all is said first, not that its day does not go with it.
    const picked = stageChange("", stage);
    if ("error" in picked) throw APIError.invalidArgument(picked.error);
    if (day) {
      const refusal = actualDepartureRefusal(stage, day, businessDay(new Date()));
      if (refusal) throw APIError.invalidArgument(refusal);
      if (input.clearAtd) throw APIError.invalidArgument("Either write the actual departure or clear it, not both.");
    }
    const writeAtd = !!day && input.writeAtd !== false;
    const options = optionsOf(input);
    const before = isUuid(id) && (writeAtd || input.clearAtd || input.markLoaded) ? await repo.get(id, actor.companyID) : null;
    const box = writeAtd && before ? await this.boxOf(before, actor.companyID) : null;
    const plan = box ? this.planFrom(box, day, input.markLoaded, options) : null;
    if (plan) {
      // Who may write it is judged before the stage is touched: a refusal leaves everything as it was.
      const refused = await notYours(plan.touched, actor);
      if (refused.length > 0) {
        // A cancelled house still on the Master Job is named as such, with how it comes off (second review, Minor 4).
        const cancelled = refused.filter((h) => h.status === CANCELLED_STATUS);
        const named = refused.map((h) => (h.status === CANCELLED_STATUS ? `${h.jobNumber} (cancelled, still on the Master Job)` : h.jobNumber)).join(", ");
        const offIt = cancelled.length === 0 ? "" : ` ${cancelled.length === 1 ? "A cancelled one is" : "Cancelled ones are"} taken off on the Master Job's page, or by ${cancelled.length === 1 ? "its" : "their"} Person in Charge.`;
        throw APIError.permissionDenied(`${RULE} can change ${named}, which the actual departure would be written to or taken off the Master Job for. Nothing was set: untick writing the actual departure to set the stage alone, or ask their Person in Charge or a manager.${offIt}`);
      }
    }
    // "The rest was loaded" is not said over cargo the warehouse still has at the hub (Test Council S5-06), and neither
    // is "sailed in this box" of a Master Job's house on no sailing, which then takes the ATD through the Master Job:
    // asked before the stage is touched, only for the shipments the step would count as sailed that nobody marked.
    // Marked Short-shipped, the step then offers to take such a house
    // off the Master Job (leaveMasterJobIds), so the box's departure never reaches it.
    if (before && isSailingStage(stage) && isLeaving(before.stage, stage)) {
      const links = input.markLoaded ? (box?.links ?? (await repo.linksForDeparture(before.id, actor.companyID))) : [];
      const unmarked = links.filter((l) => l.status !== CANCELLED_STATUS && notMarked(l.loadState));
      const said = plan?.saidSailed ?? [];
      if (unmarked.length + said.length > 0) {
        const hub = await warehouseFactsOf([...unmarked, ...said].map((h) => h.id));
        const behind = keptBehindRefusal(unmarked, hub) ?? keptBehindRefusal(said, hub, "said");
        if (behind) throw APIError.failedPrecondition(behind);
      }
    }
    const sailing = await coLoadingSailingService.setStage(id, stage, actor, {
      markLoaded: input.markLoaded,
      unmarkedSeen: input.unmarkedSeen,
      departureDate: day || undefined,
      screeningReason: input.screeningReason,
      // Left out stays left out: a set-back of a sailing that has left is refused without the answer (stale page).
      clearAtd: input.clearAtd,
    });
    if (input.clearAtd) return { ...sailing, atd: await this.clear(sailing.id, before?.departureDate ?? null, actor) };
    if (!writeAtd) return sailing;
    return { ...sailing, atd: await this.write(sailing.id, day, options, actor) };
  }

  /** The writes, after the stage is set, on the box as it is now - its marks set with the stage. Best effort: what is not written is named. */
  private async write(sailingId: string, day: string, options: DepartureOptions, actor: Actor): Promise<AtdOutcome> {
    const atd: AtdOutcome = { written: 0, notes: [] };
    try {
      const row = await repo.get(sailingId, actor.companyID);
      if (!row) return atd;
      const plan = await this.planOf(row, day, false, options, actor.companyID);
      const refused = new Set((await notYours(plan.touched, actor)).map((h) => h.id));
      // 1. Off the Master Job first: the houses the person agreed to take off that are still its houses that did not sail -
      //    with what the box gave them, their departure too (Review R1-M1, R1-M2). Any other stays on it.
      let stillOn: NotSailedHouse[] = plan.staying;
      if (plan.leaving.length > 0 && row.masterJobId) {
        for (const h of plan.leaving.filter((x) => refused.has(x.id))) atd.notes.push(`${RULE} can take ${h.jobNumber} off the Master Job ${plan.mczNumber}: it stays on it.`);
        const allowed = plan.leaving.filter((h) => !refused.has(h.id));
        const left = await takeBack(row, allowed, allowed, false, actor, { leftMasterJob: 0, notes: atd.notes });
        stillOn = [...plan.staying, ...plan.leaving.filter((h) => !left.has(h.id) && !keepsOwnDays(h))];
      }
      // 2. The Master Job, which carries it to its houses: only once no house that did not sail and would get it is on it.
      const step = plan.masterJob === "write" && stillOn.length > 0 ? "blocked" : plan.masterJob;
      if (step === "write") {
        // Its save writes every house on it: each is held to its rule, cancelled ones too (Review R1-M2).
        const notMine = plan.staysOn.filter((h) => refused.has(h.id));
        if (notMine.length > 0) atd.notes.push(`The actual departure was not written to the Master Job ${plan.mczNumber}: ${RULE} can change ${jobsOf(notMine)}.`);
        else
          try {
            await masterJobService.update(row.masterJobId!, actor.companyID, { actualDeparture: day }, actor.userID, { userID: actor.userID, role: actor.role });
            atd.written += plan.throughMasterJob.length;
          } catch (err) {
            atd.notes.push(`The actual departure was not written to the sailing's Master Job: ${whyNot(err)}`);
            if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: the Master Job did not take the ATD", { sailingId: row.id });
          }
      } else if (step === "same") {
        atd.written += plan.throughMasterJob.length;
      } else if (step === "differs" && plan.masterJobAtd) {
        atd.notes.push(`The Master Job ${plan.mczNumber} carries the actual departure ${dayWords(plan.masterJobAtd)}: left as it is. ${replaceLater(day, "it")}`);
      } else if (step === "differs") {
        // Its own ATD is empty, but a house on it carries another: a save of the Master Job would write over it (Review R1-m1).
        const one = plan.otherDays.length === 1;
        atd.notes.push(
          `The actual departure was not written to the Master Job ${plan.mczNumber}: ${plan.otherDays.map((h) => `${h.jobNumber} ${dayWords(h.actualDeparture ?? "")}`).join(", ")} on it ${one ? "carries" : "carry"} another actual departure, left as it is. ${replaceLater(day, one ? "it" : "them")}`,
        );
      } else if (step === "blocked") {
        atd.notes.push(`The actual departure was not written to the Master Job ${plan.mczNumber}: ${stillOnWords(stillOn)}`);
      }
      // 3. The loaded shipments in no Master Job: an empty ATD is filled, one that differs is left unless replaced.
      for (const o of plan.own) {
        if (o.step === "same") {
          atd.written += 1;
          continue;
        }
        if (o.step === "differs") {
          atd.notes.push(`${o.link.jobNumber} carries the actual departure ${dayWords(o.link.actualDeparture ?? "")}: left as it is.`);
          continue;
        }
        if (refused.has(o.link.id)) {
          atd.notes.push(`${o.link.jobNumber}: the actual departure was not written - ${RULE} can change it.`);
          continue;
        }
        try {
          await shipmentService.update(o.link.id, actor.companyID, { actualDeparture: day }, actor.userID, actor.role);
          atd.written += 1;
        } catch (err) {
          atd.notes.push(`${o.link.jobNumber}: the actual departure was not written - ${whyNot(err)}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: a shipment did not take the ATD", { shipmentId: o.link.id });
        }
      }
      for (const l of plan.otherMasterJob) atd.notes.push(`${l.jobNumber} is in another Master Job: its actual departure comes from there.`);
      // Said to have sailed in this box, but marked Short-shipped: it keeps its own dates on the Master Job, so it is not counted.
      for (const h of plan.notSailed.filter((x) => keepsOwnDays(x) && options.sailedInBoxIds.includes(x.id)))
        atd.notes.push(`${h.jobNumber} was marked Short-shipped, so it keeps its own dates on the Master Job ${plan.mczNumber}: the actual departure was not written to it. If it did sail in this box, put it on the sailing as Loaded.`);
      await this.takeBackLate(row, day, [...plan.own.map((o) => o.link), ...plan.throughMasterJob], actor, atd);
    } catch (err) {
      atd.notes.push("The actual departure could not be written to the shipments: set it on them yourself.");
      log.warn(err, "Co-Loading departure: the ATD could not be written", { sailingId });
    }
    return atd;
  }

  /**
   * The box read again once the ATD is written (COL-2803): a shipment marked Short-shipped, removed or moved to
   * another sailing while it was being written may have had nothing to give back yet when that was done, and got
   * the day after it. It is taken off here then. What is saved after this read finds the day written, and takes it
   * off itself. Of one that left the sailing only the ATD is taken: the rest may be its new sailing's by now.
   */
  private async takeBackLate(row: CoLoadingSailingRecord, day: string, sailed: readonly { id: string; jobNumber: string }[], actor: Actor, atd: AtdOutcome): Promise<void> {
    try {
      const links = new Map((await repo.linksForDeparture(row.id, actor.companyID)).map((l) => [l.id, l]));
      const late = sailed.flatMap((s) => links.get(s.id) ?? []).filter((l) => l.loadState === "short_shipped" && !l.masterJobId && l.actualDeparture === day);
      if (late.length > 0) {
        await takeBack(row, late, [], true, actor, { leftMasterJob: 0, notes: atd.notes });
        atd.written = Math.max(0, atd.written - late.length);
      }
      for (const s of sailed.filter((x) => !links.has(x.id))) {
        const gone = await shipmentRepository.getByIdForCompany(s.id, actor.companyID);
        if (!gone || gone.masterJobId || gone.status === CANCELLED_STATUS || gone.actualDeparture !== day) continue;
        try {
          await shipmentService.update(s.id, actor.companyID, { actualDeparture: null }, actor.userID, actor.role);
          atd.written = Math.max(0, atd.written - 1);
          atd.notes.push(`${s.jobNumber} was taken off this sailing meanwhile: the actual departure ${dayWords(day)} was not left on it.`);
        } catch (err) {
          atd.notes.push(`${s.jobNumber} was taken off this sailing meanwhile, but the actual departure ${dayWords(day)} is still on it - ${whyNot(err)}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: a shipment taken off meanwhile did not give back the ATD", { shipmentId: s.id });
        }
      }
    } catch (err) {
      // The dates are written: only whether something changed in between is not known - and that is said (review of system-29).
      log.warn(err, "Co-Loading departure: the box could not be read again after the ATD was written", { sailingId: row.id });
      if (sailed.length > 0) {
        atd.notes.push(
          `The sailing could not be read again after the actual departure ${dayWords(day)} was written: a shipment marked Short-shipped, removed or moved meanwhile may still carry it - check the actual departure of ${jobsOf(sailed)} yourself.`,
        );
      }
    }
  }

  /**
   * A manager set a sailing that had left back (Test Council S1-08): the ATD it wrote is cleared
   * where it is still its departure date - on the Master Job, which clears it on its houses, and on
   * the shipments in no Master Job. Best effort: what is not cleared is named.
   */
  private async clear(sailingId: string, day: string | null, actor: Actor): Promise<AtdOutcome> {
    const atd: AtdOutcome = { written: 0, cleared: 0, notes: [] };
    if (!day) {
      atd.notes.push("The sailing has no departure date: no actual departure was cleared.");
      return atd;
    }
    try {
      const row = await repo.get(sailingId, actor.companyID);
      if (!row) return atd;
      const { links, masterJob, houses, leftBehind } = await this.boxOf(row, actor.companyID);
      // One left behind keeps its own dates on the Master Job: its save clears nothing there.
      const behind = new Set([...leftBehind, ...links.filter((l) => l.loadState === "short_shipped").map((l) => l.id)]);
      if (masterJob?.actualDeparture === day) {
        try {
          await masterJobService.update(masterJob.id, actor.companyID, { actualDeparture: null }, actor.userID, { userID: actor.userID, role: actor.role });
          atd.cleared! += houses.filter((h) => h.actualDeparture === day && !behind.has(h.id)).length;
        } catch (err) {
          atd.notes.push(`The actual departure was not cleared on the Master Job ${masterJob.mczNumber}: ${whyNot(err)}`);
        }
      } else if (masterJob?.actualDeparture) {
        atd.notes.push(`The Master Job ${masterJob.mczNumber} carries the actual departure ${dayWords(masterJob.actualDeparture)}, not ${dayWords(day)}: left as it is.`);
      }
      const kept = houses.filter((h) => behind.has(h.id) && h.status !== CANCELLED_STATUS && h.actualDeparture === day);
      if (masterJob && kept.length > 0) {
        const one = kept.length === 1;
        atd.notes.push(`${jobsOf(kept)} ${one ? "is" : "are"} Short-shipped and ${one ? "keeps its" : "keep their"} own dates on the Master Job ${masterJob.mczNumber}: the actual departure ${dayWords(day)} is still on ${one ? "it" : "them"} - clear it on the shipment${one ? "" : "s"} yourself.`);
      }
      for (const l of links) {
        if (l.status === CANCELLED_STATUS || l.masterJobId || l.actualDeparture !== day) continue;
        try {
          await shipmentService.update(l.id, actor.companyID, { actualDeparture: null }, actor.userID, actor.role);
          atd.cleared! += 1;
        } catch (err) {
          atd.notes.push(`${l.jobNumber}: the actual departure was not cleared - ${whyNot(err)}`);
        }
      }
    } catch (err) {
      atd.notes.push("The actual departure could not be cleared on the shipments: clear it on them yourself.");
      log.warn(err, "Co-Loading set-back: the ATD could not be cleared", { sailingId });
    }
    return atd;
  }
}

export const coLoadingRollService = new CoLoadingRollService();
export const coLoadingDepartureService = new CoLoadingDepartureService();
