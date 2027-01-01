// What moving cargo between boxes (coLoadingRoll.service) and a sailing's departure (coLoadingDeparture.service) share: what
// either writes onto the shipments and their Master Jobs, and takes back.

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { userEmailOf } from "../../../lib/companyUsers";
import type { ContainerLine } from "../interfaces/interfaces";
import { atdToCheckWords, dayWords, departureTakenBack, listWords, rollWrite, type OldMasterJob, type RollSailing, type RollWrite, type SailingDeparted } from "../lib/coLoadingRoll";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { arrivalOf } from "../lib/coLoadingSettings";
import { CONTAINERS_CHANGED } from "../lib/cargoLinesGuard";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { isDetailsManager, isOpenToPerson } from "../lib/shipmentEditRule";
import { shipmentService, type ShipmentUpdateData } from "./shipment.service";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { masterJobService } from "./masterJob.service";
import { keptCargo } from "../lib/masterJobSync";

export type Actor = { userID: string; companyID: string; role: string };

export const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");
export const jobsOf = (houses: readonly { jobNumber: string }[]) => houses.map((h) => h.jobNumber).join(", ");
export const whyNot = (err: unknown) => (err instanceof APIError ? err.message : "it could not be saved.");
export const RULE = "Only the user in Handled By or Holiday Cover, or a manager,";
/** The dialogs' tick, as it is named there: by how many shipments the dialog is for, not by how many are refused. */
export const tickedOff = (shipmentIds: readonly string[]) => (shipmentIds.length > 1 ? "them" : "it");

/**
 * The houses among these whose details this person may not change (lib/shipmentEditRule): at user
 * level, those that name another Person in Charge or Holiday Cover. A roll, a removal with "off the
 * Master Job" and "Departed" with its ATD change houses, so they are held to each house's own rule,
 * as the Master Jobs page is (Test Council S1-04, S1-Q1 (a)). An e-mail that cannot be read is no one's.
 */
export async function notYours<T extends { personInCharge: string; holidayCover: string }>(houses: readonly T[], actor: { userID: string; role: string }): Promise<T[]> {
  if (houses.length === 0 || isDetailsManager(actor.role)) return [];
  const email = await userEmailOf(actor.userID).catch(() => "");
  return houses.filter((h) => !isOpenToPerson(h, "") && !isOpenToPerson(h, email));
}

/** The closings as the notes name them. */
const CLOSING_NAMES = [
  ["closingDate", "Closing Date"],
  ["vgmClosing", "VGM closing"],
  ["siClosing", "SI closing"],
  ["amsDeadline", "AMS deadline"],
  ["isfDeadline", "ISF deadline"],
] as const;

/** The ids a request names, in the lower case the database stores them in: it finds them in any case, a comparison here does not. */
export const asStored = (ids: readonly string[]): string[] => ids.map((id) => id.toLowerCase());

/** Each one once, by id. */
export const once = <T extends { id: string }>(list: readonly T[]): T[] => [...new Map(list.map((x) => [x.id, x])).values()];

/**
 * A sailing's facts as a roll writes them, with its ETA from its service's transit days (null without them).
 * `transitUnread`: those days could not be read, so the ETA is not known rather than none (lib/coLoadingRoll rollWrite).
 */
export const factsOf = (s: CoLoadingSailingRecord, transit: { transitDays: number | null; hubDays: number | null } | null, transitUnread = false): RollSailing => ({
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
export async function masterJobToCompare(sailing: CoLoadingSailingRecord, shipments: readonly { jobNumber: string }[], actor: Actor, notes: string[]): Promise<OldMasterJob | null> {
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
export async function writeOnto(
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
export async function takeOff(sailing: CoLoadingSailingRecord, houses: readonly { id: string; jobNumber: string }[], actor: Actor, notes: string[]): Promise<Map<string, string[]>> {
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
export async function readAgain(sailing: CoLoadingSailingRecord, companyId: string, houses: readonly { jobNumber: string }[], notes: string[]): Promise<CoLoadingSailingRecord> {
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
export async function takeBack(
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
export async function notInBoxAnyMore(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string; masterJobId: string | null }[], actor: Actor, notes: string[]): Promise<void> {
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
      const { why, was, ownVessel } = await masterJobService.takeBoxFactsBack(s.id, actor.companyID, { userID: actor.userID, role: actor.role });
      const taken = [
        ...(was.vessel ? [`Vessel ${was.vessel}`] : []),
        ...(was.voyage ? [`Voyage ${was.voyage}`] : []),
        ...(was.estimatedDeparture ? [`ETD ${dayWords(was.estimatedDeparture)}`] : []),
        ...(was.estimatedArrival ? [`ETA ${dayWords(was.estimatedArrival)}`] : []),
        ...(was.actualDeparture ? [`ATD ${dayWords(was.actualDeparture)}`] : []),
        ...(was.actualArrival ? [`ATA ${dayWords(was.actualArrival)}`] : []),
        ...CLOSING_NAMES.flatMap(([field, label]) => (was[field] ? [`${label} ${dayWords(was[field])}`] : [])),
      ];
      if (why) notTaken(s.jobNumber, why);
      else if (taken.length > 0) {
        notes.push(`${s.jobNumber}: taken off it as the box's - ${listWords(taken)}. It stays on the Master Job.`);
        // The Master Job's vessel was changed in the same moment: the old one can't be told from one of its own (MJ32-6579).
        if (ownVessel) notes.push(`${s.jobNumber}: its vessel ${ownVessel} was left on it, as the Master Job has another one: check whether it is its own.`);
      }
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
export async function lateDeparture(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string; status: string; masterJobId: string | null; actualDeparture: string | null }[], actor: Actor, notes: string[]): Promise<void> {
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
export async function leftBehindBefore(shipmentIds: string[], actor: Actor): Promise<{ id: string }[] | null> {
  try {
    return await repo.leftBehindAmong(shipmentIds, actor.companyID);
  } catch (err) {
    log.warn(err, "Co-Loading: the shipments left behind could not be read before a Short-shipped mark", {});
    return null;
  }
}

/**
 * Of these shipments, those that are left behind of the Master Job they are on now and were not `before`: what was recorded
 * of its containers goes off them, also before the box leaves (MJ32-6463). Only what sailed carries the box's costs, so its
 * people are asked to process the split. Best effort: the mark or link stands.
 */
export async function leftOutOfBox(shipmentIds: string[], before: readonly { id: string }[] | null, actor: Actor): Promise<void> {
  if (!before) return;
  try {
    const now = await repo.leftBehindAmong(shipmentIds, actor.companyID);
    for (const s of now.filter((n) => !before.some((b) => b.id === n.id))) {
      await masterJobService.leaveItsBoxes(s.id, actor.companyID, actor.userID);
      await masterJobService.splitFollowsBox(s.masterJobId, actor.companyID, [s], "left_behind", actor.userID, actor.role);
    }
  } catch (err) {
    log.warn(err, "Co-Loading: the shipments left behind could not be read to ask for their Master Job's split", {});
  }
}
