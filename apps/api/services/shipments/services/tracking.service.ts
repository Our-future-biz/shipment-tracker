import { createHash } from "node:crypto";
import type { Tx } from "../db/db";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { asCompany } from "../../../lib/internalCall";
import type { MasterJobTrackingHouse, ShipmentTracking, TrackingReadingPreview, TrackingVesselChange } from "../interfaces/interfaces";
import { businessDay, businessInstant, isRealYmd } from "../../../lib/businessDate";
import { assertMaxChars } from "../../../lib/textLength";
import { MASTER_JOB_SYNCED_FIELDS, isBoxFact } from "../lib/masterJobSync";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import {
  CUSTOMS_CLEARED,
  EXCEPTIONS_CLOSED_BY,
  TICK_EVENTS,
  ticksOfEvent,
  TRACKING_KINDS,
  TRUCKING_STAMP_KINDS,
  customsAfterStrike,
  customsSetFrom,
  czDay,
  effectChanges,
  effectOf,
  isDepartmentKind,
  isExceptionKind,
  isTrackingKind,
  isTruckingJob,
  lastEventOf,
  mayStrike,
  recordRefusal,
  replacedBy,
  setsWord,
  type TrackingKind,
  type TrackingSource,
} from "../lib/trackingEvents";
import { buildTracking, TRACKING_AUDIT_FIELDS } from "../lib/trackingTimeline";
import { CLOCK_EVENT_KINDS, FREE_TIME_FROM, clockApplies, clockOf } from "../lib/detentionClock";
import { everyBoxHas, freeTimeText } from "../lib/masterJobBoxes";
import { documentEffect, heldBy, lastFreeDayChangesOf, readingExternalId, readingPreview } from "../lib/trackingReading";
import type { ContainerRecord } from "../schemas/container.schema";
import { DETAILS_REFUSAL } from "../lib/shipmentEditRule";
import { changedRefusal } from "../lib/writtenValues";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import type { ShipmentTrackingEventRecord } from "../schemas/shipmentTrackingEvent.schema";
import { attachmentService } from "./attachment.service";
import { commentService } from "./comment.service";
import { masterJobService, type MasterJobEditor } from "./masterJob.service";
import { shipmentService, type ShipmentUpdateData } from "./shipment.service";

/** How many logged changes the tab reads, newest first. */
export const TRACKING_CHANGES_LIMIT = 500;
/** How many stored events the tab reads, the latest first. */
export const TRACKING_EVENTS_LIMIT = 500;
/** How many notices to the customer the tab reads, the latest first. */
export const TRACKING_NOTICES_LIMIT = 200;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const SYNCED_WITH_MASTER = new Set<string>(MASTER_JOB_SYNCED_FIELDS);

export interface TrackingActor {
  userID: string;
  companyID: string;
  role: string;
}

/** A fact of a read document a person chose to keep. */
export interface KeptFact {
  kind: string;
  occurredOn: string;
  place?: string;
  vessel?: string;
  note?: string;
  /** The box it is about; "" or left out for the shipment as a whole. */
  containerNumber?: string;
  /** The day on the shipment it takes the place of, as the person was shown it ("" for none): another one by now refuses the keeping. */
  replaces?: string;
}

/** The document itself, to file on the shipment. */
export interface KeptFile {
  fileName: string;
  fileType: string;
  contentBase64: string;
}

export interface KeptReading {
  facts: KeptFact[];
  file?: KeptFile;
  vesselChange?: TrackingVesselChange;
  /** The last free days a notice states, each for the boxes chosen; `replaces`: the day they had, as the person was shown it. */
  lastFreeDays?: { day: string; containerIds: string[]; replaces?: string }[];
}

export interface FreeTimeInput {
  containerIds: string[];
  /** null: not known. */
  freeTimeDays: number | null;
  freeTimeFrom: string;
  /** The day the carrier stated; null: only counted. */
  lastFreeDay: string | null;
  /** The free time these boxes had, as the person was shown it: another one by now refuses the save. */
  replaces?: FreeTimeSeen[];
}

/** One box's free time as a person was shown it. */
export interface FreeTimeSeen {
  containerId: string;
  freeTimeDays: number | null;
  freeTimeFrom: string;
  lastFreeDay: string | null;
}

type FreeTimeValues = Partial<Pick<ContainerRecord, "freeTimeDays" | "freeTimeFrom" | "lastFreeDay">>;

export interface RecordEventInput {
  kind: string;
  occurredOn: string;
  occurredTime?: string;
  place?: string;
  containerNumber?: string;
  note?: string;
  /** The checklist tick this event comes with. */
  taskKey?: string;
  /** The day the shipment has now in the date this sets, as the person was shown it ("" for none): another one by now refuses the recording. */
  replaces?: string;
}

/** An event the app stored from a date alone, with nothing added by anyone yet: no source's own. */
const isBareFact = (e: ShipmentTrackingEventRecord) => !e.note && !e.place && !e.containerNumber && !e.occurredAt && !e.externalId;

/** What a person records of a fact, as record() stores it. */
type RecordedFact = Pick<
  ShipmentTrackingEventRecord,
  "occurredOn" | "place" | "containerNumber" | "note" | "source" | "recordedById" | "effect" | "effectField" | "effectValue"
> & { occurredAt: Date | null };

/**
 * The same record of the same person once more - a double submit: everything it gives is already stored. An
 * exception closed since is over: the same one again is a new one.
 */
const isRepeat = (e: ShipmentTrackingEventRecord, r: RecordedFact) =>
  !e.resolvedAt &&
  e.occurredOn === r.occurredOn &&
  (e.occurredAt?.getTime() ?? null) === (r.occurredAt?.getTime() ?? null) &&
  e.place === r.place &&
  e.containerNumber === r.containerNumber &&
  e.note === r.note &&
  e.source === r.source &&
  e.recordedById === r.recordedById &&
  e.effect === r.effect &&
  e.effectField === r.effectField &&
  e.effectValue === r.effectValue;

const PROPOSAL_DECIDED = "This date has already been decided: it was confirmed or turned down meanwhile";

class TrackingService {
  /** The shipment's Tracking tab: read from what it already holds. */
  async get(shipmentId: string, actor: TrackingActor, now = new Date()): Promise<ShipmentTracking> {
    const companyId = actor.companyID;
    const shipment = await this.requireShipment(shipmentId, companyId);
    const [audit, events, notices, tasks, customsStatus, names, invoiced, mayChangeDetails, containers, leftBehind] = await Promise.all([
      shipmentAuditRepository.listByShipmentId(shipmentId, companyId, TRACKING_AUDIT_FIELDS, TRACKING_CHANGES_LIMIT + 1),
      shipmentTrackingEventRepository.listByShipmentId(shipmentId, companyId, TRACKING_EVENTS_LIMIT),
      shipmentCustomerNoticeRepository.listByShipmentId(shipmentId, companyId, TRACKING_NOTICES_LIMIT),
      shipmentTaskRepository.listByShipmentId(shipmentId, companyId),
      shipmentService.customsStatusOf(shipment, companyId),
      // Who recorded or changed something reads by name (the e-mail when a user has none), as the
      // job page shows people (user council x4, mock test of 21 Nov).
      userNames(),
      this.invoiced(shipmentId),
      shipmentService.mayChangeDetails(shipment, actor.userID, actor.role),
      containerRepository.listByShipmentId(shipmentId, companyId),
      this.wasLeftBehind(shipment),
    ]);
    const everybody = await withSuperadminNames(names, [
      ...audit.map((a) => a.userId),
      ...events.map((e) => e.recordedById),
      ...notices.map((n) => n.toldById),
      ...tasks.map((t) => t.completedById),
    ]);
    const notInTrucking = mayChangeDetails && (await this.notInTrucking(shipment, companyId, events));
    return buildTracking({
      containers,
      shipment,
      customsStatus,
      audit: audit.slice(0, TRACKING_CHANGES_LIMIT),
      changesCapped: audit.length > TRACKING_CHANGES_LIMIT,
      events,
      notices,
      mayChangeDetails,
      leftBehind,
      notInTrucking,
      tasks,
      names: everybody,
      invoiced,
      now,
    });
  }

  /**
   * A person records a dated fact. One that sets a shipment field goes through the normal update
   * first, so the edit rule, the invoice lock and the master job all apply, and what they refuse
   * leaves no event behind.
   */
  async record(shipmentId: string, actor: TrackingActor, input: RecordEventInput, now = new Date()): Promise<ShipmentTrackingEventRecord> {
    const companyId = actor.companyID;
    const shipment = await this.requireShipment(shipmentId, companyId);
    const note = (input.note ?? "").trim();
    if (!isRealYmd(input.occurredOn)) throw APIError.invalidArgument("The date must be a day as YYYY-MM-DD");
    const time = (input.occurredTime ?? "").trim();
    if (time && !HH_MM.test(time)) throw APIError.invalidArgument("The time must be HH:MM");
    const notInTrucking = input.kind === "delivered" && (await this.notInTrucking(shipment, companyId));
    const refusal = recordRefusal({ kind: input.kind, occurredOn: input.occurredOn, note }, shipment, businessDay(now), notInTrucking);
    if (refusal) throw APIError.invalidArgument(refusal);
    assertMaxChars(input.place, 200, "The place");
    assertMaxChars(input.note, 1000, "The note");
    const kind = input.kind as TrackingKind;
    if (input.taskKey !== undefined && TICK_EVENTS[input.taskKey] !== kind) throw APIError.invalidArgument("That task doesn't go with this event");
    await this.assertMayRecord(shipment, kind, actor);

    const effect = effectOf(kind, "user", shipment, input.occurredOn);
    // A release is held against the status the shipment shows: with its paperwork fallen back the update refuses it
    // and says why, as it does on a shipment never released.
    const shownCustoms = effect.field === "customsStatus" ? await shipmentService.customsStatusOf(shipment, companyId) : undefined;
    let setCustoms = false;
    if (effect.mode === "apply" && effectChanges(effect, shipment, shownCustoms)) {
      if (input.replaces !== undefined && input.replaces !== heldBy(shipment, effect.field)) throw APIError.aborted(changedRefusal(shipment.jobNumber));
      await this.applyField(shipment, effect.field, effect.value, actor, input.replaces);
      setCustoms = shownCustoms !== undefined;
    }

    const details = {
      occurredAt: time ? businessInstant(input.occurredOn, time) : null,
      place: (input.place ?? "").trim(),
      containerNumber: normalizeContainerNumber(input.containerNumber ?? ""),
      note,
      source: "user" as TrackingSource,
      recordedById: actor.userID,
      effect: effect.mode === "apply" ? ("applied" as const) : ("none" as const),
      effectField: effect.field,
      effectValue: effect.value,
      // What a strike puts the customs status back to.
      ...(setCustoms ? { payload: customsSetFrom(shownCustoms!) } : {}),
    };
    // The event is looked for and stored in the shipment's write turn, so of two requests recording
    // it at the same moment (a double submit) the second finds what the first stored. The write
    // above stored the bare fact: this is the same fact with its details. The app dates a customs
    // clearance by the day it was written, so that fact takes the day the person gives.
    const recorded = { ...details, occurredOn: input.occurredOn };
    const { row, added } = await shipmentRepository.writeTurn(shipmentId, companyId, async (tx) => {
      const same =
        effect.mode === "apply" && effect.field === "customsStatus"
          ? await shipmentTrackingEventRepository.latestOfKind(shipmentId, companyId, kind, tx)
          : await shipmentTrackingEventRepository.findSameDay(shipmentId, companyId, kind, input.occurredOn, tx);
      let stored: { row: ShipmentTrackingEventRecord; added: boolean };
      if (same && isRepeat(same, recorded)) stored = { row: same, added: false };
      else {
        const changed = effect.mode === "apply" && same && isBareFact(same) ? await shipmentTrackingEventRepository.change(same.id, companyId, recorded, tx) : null;
        stored = changed
          ? { row: changed, added: false }
          : { row: await shipmentTrackingEventRepository.add({ ...recorded, companyId, shipmentId, kind }, tx), added: true };
      }
      const closes = EXCEPTIONS_CLOSED_BY[kind];
      if (closes) await shipmentTrackingEventRepository.resolveOpen(shipmentId, companyId, closes, actor.userID, tx);
      const ticks = new Set([...(input.taskKey ? [input.taskKey] : []), ...ticksOfEvent(kind, shipment, details.containerNumber)]);
      for (const taskKey of ticks) await shipmentTaskRepository.upsert(shipmentId, companyId, taskKey, true, actor.userID, tx);
      return stored;
    });
    // Told once: the same exception sent again is the one already in the chat.
    if (added && isExceptionKind(kind)) await this.tellChat(shipment, companyId, actor.userID, { label: TRACKING_KINDS[kind].label, day: input.occurredOn, note });
    return row;
  }

  // The exception is recorded either way: a chat that can't be written must not lose it.
  private async tellChat(shipment: ShipmentRecord, companyId: string, authorId: string, exception: { label: string; day: string; note: string }): Promise<void> {
    try {
      await commentService.postExceptionNotice(shipment, companyId, authorId, exception);
    } catch (err) {
      log.warn(err, "tracking: the exception's chat line was not posted", { shipmentId: shipment.id });
    }
  }

  /** What a read document says about this shipment, for a person to look over. Nothing is kept yet. */
  async previewReading(shipmentId: string, companyId: string, extracted: Record<string, string>, now = new Date()): Promise<TrackingReadingPreview> {
    const shipment = await this.requireShipment(shipmentId, companyId);
    const [containers, events] = await Promise.all([containerRepository.listByShipmentId(shipmentId, companyId), shipmentTrackingEventRepository.listByShipmentId(shipmentId, companyId, TRACKING_EVENTS_LIMIT)]);
    const keptIds = new Set(events.filter((e) => e.source === "document").map((e) => e.externalId));
    const preview = readingPreview(extracted, shipment, containers.map((c) => c.containerNumber).filter(Boolean), keptIds, businessDay(now));
    return { ...preview, lastFreeDayChanges: clockApplies(shipment) ? lastFreeDayChangesOf(extracted, containers.filter((c) => c.containerNumber)) : [] };
  }

  /**
   * Keeps what a person chose of a read document: a source like any other, so ATA and ATD wait as
   * proposals and the rest goes by the rule. Reading the same document again adds nothing. All of
   * it is checked before anything is written (the writes go through the normal updates, each in
   * its own turn, so they can't share one transaction). What it would replace is what the person was
   * shown: a value a colleague saved meanwhile refuses it all.
   */
  async keepReading(shipmentId: string, actor: TrackingActor, { facts, file, vesselChange, lastFreeDays = [] }: KeptReading, now = new Date()): Promise<void> {
    const companyId = actor.companyID;
    const shipment = await this.requireShipment(shipmentId, companyId);
    if (!(await shipmentService.mayChangeDetails(shipment, actor.userID, actor.role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
    const today = businessDay(now);
    for (const fact of facts) {
      if (!isRealYmd(fact.occurredOn)) throw APIError.invalidArgument("A fact's date must be a day as YYYY-MM-DD");
      const refusal = recordRefusal({ kind: fact.kind, occurredOn: fact.occurredOn, note: fact.note ?? "" }, shipment, today);
      if (refusal) throw APIError.invalidArgument(refusal);
    }
    if (lastFreeDays.some((l) => !isRealYmd(l.day))) throw APIError.invalidArgument("The last free day must be a day as YYYY-MM-DD");
    if (lastFreeDays.length > 0 && !clockApplies(shipment)) throw APIError.failedPrecondition("Only an import by sea or rail runs a free time clock");
    const freeTimeBoxes: ContainerRecord[][] = [];
    for (const l of lastFreeDays) freeTimeBoxes.push(await this.chosenBoxes(shipmentId, companyId, l.containerIds));
    const effects = facts.map((fact) => documentEffect(fact.kind as TrackingKind, shipment, fact.occurredOn));
    const other = (saw: string | undefined, now: string | null | undefined) => saw !== undefined && saw.trim() !== (now ?? "").trim();
    if (
      facts.some((fact, i) => effects[i]!.mode === "apply" && other(fact.replaces, heldBy(shipment, effects[i]!.field))) ||
      other(vesselChange?.replaces?.vessel, shipment.vessel) ||
      other(vesselChange?.replaces?.voyage, shipment.voyage) ||
      lastFreeDays.some((l, i) => freeTimeBoxes[i]!.some((box) => other(l.replaces, box.lastFreeDay)))
    ) {
      throw APIError.aborted(changedRefusal(shipment.jobNumber));
    }
    // Vessel and voyage are a source's to set only while the actual departure is empty (D3).
    const setsVessel = !!vesselChange && !shipment.actualDeparture;
    // What goes on the master job goes on every house: held to all of their rules before anything is written.
    const behind = await this.wasLeftBehind(shipment);
    const vesselOnMaster = !!shipment.masterJobId && !behind;
    const onMaster = (setsVessel && vesselOnMaster) || effects.some((e) => e.mode === "apply" && effectChanges(e, shipment) && SYNCED_WITH_MASTER.has(e.field) && !(behind && isBoxFact(e.field)));
    if (shipment.masterJobId && onMaster) await masterJobService.assertMayChangeEveryHouse(shipment.masterJobId, companyId, this.editorOf(actor));

    if (setsVessel) {
      const { vessel, voyage } = vesselChange;
      if (shipment.masterJobId && vesselOnMaster) await masterJobService.update(shipment.masterJobId, companyId, { vessel, voyage }, actor.userID, this.editorOf(actor));
      else await shipmentService.update(shipmentId, companyId, { vessel, voyage }, actor.userID, actor.role, undefined, undefined, { expected: { vessel: shipment.vessel, voyage: shipment.voyage } });
    }
    for (const l of lastFreeDays) await this.writeFreeTime(shipment, actor, l.containerIds, { lastFreeDay: l.day }, (box) => other(l.replaces, box.lastFreeDay));
    // The exceptions this keeping adds, each once: a notice may tell the same of several boxes.
    const reported = new Map<string, { label: string; day: string; note: string }>();
    for (const [i, fact] of facts.entries()) {
      const kind = fact.kind as TrackingKind;
      const note = (fact.note ?? "").trim();
      const containerNumber = normalizeContainerNumber(fact.containerNumber ?? "");
      const effect = effects[i]!;
      if (effect.mode === "apply" && effectChanges(effect, shipment)) await this.applyField(shipment, effect.field, effect.value, actor, heldBy(shipment, effect.field));
      const details = {
        place: (fact.place ?? "").trim(),
        vessel: (fact.vessel ?? "").trim(),
        containerNumber,
        note,
        source: "document" as TrackingSource,
        recordedById: actor.userID,
        effect: effect.mode === "apply" ? ("applied" as const) : effect.mode === "propose" ? ("proposed" as const) : ("none" as const),
        effectField: effect.field,
        effectValue: effect.value,
        externalId: readingExternalId({ kind, occurredOn: fact.occurredOn, note, containerNumber }),
      };
      const same = effect.mode === "apply" ? await shipmentTrackingEventRepository.findSameDay(shipmentId, companyId, kind, fact.occurredOn) : null;
      if (same && isBareFact(same)) await shipmentTrackingEventRepository.change(same.id, companyId, details);
      else {
        const added = await shipmentTrackingEventRepository.addOnce({ ...details, companyId, shipmentId, kind, occurredOn: fact.occurredOn });
        if (added && isExceptionKind(kind)) reported.set(`${kind}:${note}`, { label: TRACKING_KINDS[kind].label, day: fact.occurredOn, note });
      }
      // A proposal closes and ticks nothing until somebody accepts it; the rest does as one recorded by hand (record).
      if (effect.mode === "propose") continue;
      const closes = EXCEPTIONS_CLOSED_BY[kind];
      if (closes) await shipmentTrackingEventRepository.resolveOpen(shipmentId, companyId, closes, actor.userID);
      for (const taskKey of ticksOfEvent(kind, shipment, containerNumber)) await shipmentTaskRepository.upsert(shipmentId, companyId, taskKey, true, actor.userID);
    }
    // Told in the chat as one recorded by hand is; the same notice kept again adds none, so it tells nothing more.
    for (const exception of reported.values()) await this.tellChat(shipment, companyId, actor.userID, exception);
    if (file) {
      const sha = createHash("sha256").update(file.contentBase64).digest("hex");
      await attachmentService.addFromModule(shipmentId, companyId, { ...file, documentType: "Carrier notice", sourceRef: `tracking-reading:${sha}` }, actor.userID);
    }
  }

  /** What the booking gives a shipment's boxes, or the last free day the carrier stated. By the details rule. */
  async setFreeTime(shipmentId: string, actor: TrackingActor, input: FreeTimeInput): Promise<void> {
    const shipment = await this.requireShipment(shipmentId, actor.companyID);
    if (!(await shipmentService.mayChangeDetails(shipment, actor.userID, actor.role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
    if (!clockApplies(shipment)) throw APIError.failedPrecondition("Only an import by sea or rail runs a free time clock");
    const { freeTimeDays, freeTimeFrom, lastFreeDay } = input;
    if (freeTimeDays !== null && (!Number.isInteger(freeTimeDays) || freeTimeDays < 0 || freeTimeDays > 365)) throw APIError.invalidArgument("Free days must be a whole number from 0 to 365");
    if (!(FREE_TIME_FROM as readonly string[]).includes(freeTimeFrom)) throw APIError.invalidArgument("Free time counts from discharge or from leaving the terminal");
    if (lastFreeDay !== null && !isRealYmd(lastFreeDay)) throw APIError.invalidArgument("The last free day must be a day as YYYY-MM-DD");
    const otherThan = (seen: FreeTimeSeen, box: ContainerRecord) =>
      seen.freeTimeDays !== (box.freeTimeDays ?? null) || seen.freeTimeFrom !== box.freeTimeFrom || seen.lastFreeDay !== (box.lastFreeDay ?? null);
    const changed = (box: ContainerRecord) => !!input.replaces?.some((seen) => seen.containerId === box.id && otherThan(seen, box));
    await this.writeFreeTime(shipment, actor, input.containerIds, { freeTimeDays, freeTimeFrom, lastFreeDay }, changed);
  }

  /** The shipment's own boxes of these ids; refused when any is not one of them. */
  private async chosenBoxes(shipmentId: string, companyId: string, containerIds: readonly string[], tx?: Tx): Promise<ContainerRecord[]> {
    const boxes = await containerRepository.listByShipmentId(shipmentId, companyId, tx);
    const chosen = containerIds.map((id) => boxes.find((b) => b.id === id));
    if (chosen.length === 0 || chosen.some((b) => !b)) throw APIError.invalidArgument("Choose the shipment's own containers");
    return chosen as ContainerRecord[];
  }

  /**
   * Writes free time on the boxes, with who did it in the shipment's log, as they are in the shipment's write turn: of two
   * saves at once the second sees the first's (`changed`: not as the person was shown it, so nothing is saved).
   */
  private async writeFreeTime(
    { id: shipmentId, jobNumber }: ShipmentRecord,
    actor: TrackingActor,
    containerIds: readonly string[],
    values: FreeTimeValues,
    changed: (box: ContainerRecord) => boolean,
  ): Promise<void> {
    const companyId = actor.companyID;
    await shipmentRepository.writeTurn(shipmentId, companyId, async (tx) => {
      const chosen = await this.chosenBoxes(shipmentId, companyId, containerIds, tx);
      if (chosen.some(changed)) throw APIError.aborted(changedRefusal(jobNumber));
      await containerRepository.setFreeTime(shipmentId, companyId, chosen.map((b) => b.id), values, tx);
      for (const box of chosen) {
        const before = freeTimeText(box);
        const after = freeTimeText({ ...box, ...values });
        if (before !== after) {
          await shipmentAuditRepository.create({ companyId, shipmentId, userId: actor.userID, field: "freeTime", oldValue: `${box.containerNumber}: ${before || "none"}`, newValue: `${box.containerNumber}: ${after || "none"}` }, tx);
        }
      }
    });
  }

  /** The last free day of each number, for the warehouse: the latest job with that box, unless the empty went back. */
  async freeTimeByContainer(companyId: string, numbers: readonly string[], now = new Date()): Promise<{ containerNumber: string; lastFreeDay: string }[]> {
    const seen = new Set<string>();
    const latest = (await containerRepository.byNumbers(numbers, companyId)).filter((row) => {
      if (seen.has(row.container.containerNumber)) return false;
      seen.add(row.container.containerNumber);
      return clockApplies(row);
    });
    const events = await shipmentTrackingEventRepository.ofKinds([...new Set(latest.map((r) => r.container.shipmentId))], companyId, CLOCK_EVENT_KINDS);
    const today = businessDay(now);
    return latest.flatMap(({ container }) => {
      const clock = clockOf(container, events.filter((e) => e.shipmentId === container.shipmentId), today);
      return clock.lastFreeDay && clock.state !== "returned" ? [{ containerNumber: container.containerNumber, lastFreeDay: clock.lastFreeDay }] : [];
    });
  }

  /** A master job's houses, each with where it stands: one look says which is behind. */
  async masterJobHouses(masterJobId: string, companyId: string): Promise<MasterJobTrackingHouse[]> {
    if (!(await masterJobRepository.getByIdForCompany(masterJobId, companyId))) throw APIError.notFound("Master job not found");
    const houses = await shipmentRepository.findByMasterJobId(masterJobId, companyId);
    const [latest, statuses] = await Promise.all([
      shipmentTrackingEventRepository.latestPerShipment(houses.map((h) => h.id), companyId),
      shipmentService.customsStatusesOf(houses, companyId),
    ]);
    return houses
      .map((h) => ({
        shipmentId: h.id,
        jobNumber: h.jobNumber,
        customer: h.customer,
        departed: h.actualDeparture,
        arrived: h.actualArrival,
        customsCleared: statuses.get(h.id) === CUSTOMS_CLEARED,
        customsStatus: statuses.get(h.id) ?? "",
        gateIn: h.warehouseReceivedDate,
        delivered: h.actualDeliveryDate,
        lastEvent: lastEventOf(h, latest.get(h.id) ?? null),
      }))
      .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
  }

  /**
   * A fact another module sends (Trucking's delivery advice, the POD): stored once per `externalId`,
   * so a retried delivery adds nothing, and it touches no date. Trucking's stamps of its truck (the
   * haulier confirmed, picked up) are kept only on a Trucking job: on any other job that truck is
   * the onward delivery, not the pick-up at the shipper's end.
   */
  async addFact(shipmentId: string, companyId: string, userId: string, fact: { kind: TrackingKind; source: TrackingSource; occurredAt: Date; note: string; externalId: string }): Promise<void> {
    const shipment = await this.requireShipment(shipmentId, companyId);
    if (fact.source === "trucking" && TRUCKING_STAMP_KINDS.has(fact.kind) && !isTruckingJob(shipment)) {
      log.info("tracking: a Trucking stamp of a job that isn't a Trucking job is left out", { shipmentId, kind: fact.kind, externalId: fact.externalId });
      return;
    }
    await shipmentTrackingEventRepository.addOnce({
      companyId,
      shipmentId,
      kind: fact.kind,
      occurredOn: businessDay(fact.occurredAt),
      occurredAt: fact.occurredAt,
      source: fact.source,
      externalId: fact.externalId,
      recordedById: userId,
      note: fact.note,
    });
  }

  /** Another module took back a fact it sent: it goes off the timeline, and a later one can take its place. */
  async voidFact(shipmentId: string, companyId: string, source: TrackingSource, externalId: string): Promise<void> {
    await this.requireShipment(shipmentId, companyId);
    await shipmentTrackingEventRepository.softDeleteByExternalId(shipmentId, companyId, source, externalId);
  }

  /**
   * A person confirms the date a source proposed: only now does it reach the shipment. The decision
   * is taken first, only while the date still waits, so of a confirm and a dismiss (or two confirms)
   * at the same moment one wins and the other is told it was already decided; it is given back when
   * the shipment can't take the date (the edit rule, the invoice lock, the master job's houses).
   * A day the shipment has already is never replaced unseen (two notices with different days): it is
   * replaced only when the person was shown it, and `replaces` is that day.
   */
  async confirm(shipmentId: string, eventId: string, actor: TrackingActor, replaces?: string): Promise<void> {
    const { shipment, event } = await this.proposal(shipmentId, eventId, actor);
    const kind = event.kind as TrackingKind;
    const day = event.effectValue ?? event.occurredOn;
    const held = replacedBy(event, shipment);
    if (held && held !== replaces) {
      const what = setsWord(event.effectField);
      throw APIError.failedPrecondition(`The ${what} is already ${czDay(held)}. Confirming would put ${czDay(day)} in its place: look at both days and confirm again`);
    }
    await this.decide(event.id, actor, "applied");
    try {
      if (shipment[event.effectField as keyof ShipmentRecord] !== day) await this.applyField(shipment, event.effectField, day, actor, held ?? "");
    } catch (err) {
      await shipmentTrackingEventRepository
        .reopenProposal(event.id, actor.companyID, actor.userID)
        .catch((reopenErr: unknown) => log.warn(reopenErr, "tracking: a refused confirmation was not given back", { shipmentId, eventId }));
      throw err;
    }
    const closes = EXCEPTIONS_CLOSED_BY[kind];
    if (closes) await shipmentTrackingEventRepository.resolveOpen(shipmentId, actor.companyID, closes, actor.userID);
  }

  /** A person turns a proposed date down: the event stays on record, the shipment doesn't change. */
  async dismiss(shipmentId: string, eventId: string, actor: TrackingActor): Promise<void> {
    const { event } = await this.proposal(shipmentId, eventId, actor);
    await this.decide(event.id, actor, "dismissed");
  }

  // Stores the decision on a proposed date while it is still waiting; refused once somebody else's came first.
  private async decide(eventId: string, actor: TrackingActor, effect: "applied" | "dismissed"): Promise<void> {
    const decided = await shipmentTrackingEventRepository.decideProposal(eventId, actor.companyID, { effect, decidedById: actor.userID, decidedAt: new Date() });
    if (!decided) throw APIError.failedPrecondition(PROPOSAL_DECIDED);
  }

  /** Closes an exception by hand. */
  async resolve(shipmentId: string, eventId: string, actor: TrackingActor): Promise<void> {
    const { shipment, event } = await this.event(shipmentId, eventId, actor.companyID);
    if (!isExceptionKind(event.kind)) throw APIError.failedPrecondition("Only an exception can be closed");
    await this.assertMayRecord(shipment, event.kind as TrackingKind, actor);
    if (event.resolvedAt) return;
    await shipmentTrackingEventRepository.change(event.id, actor.companyID, { resolvedAt: new Date(), resolvedById: actor.userID });
  }

  /**
   * Takes back what somebody recorded by mistake, with a reason kept in the audit log. A date it
   * set is cleared if it is still that date, under the same refusals as any other change of it. A
   * "Customs cleared" puts the customs status back when it set it and nobody changed it since;
   * `customsKept`: the status still says cleared, for a person to look at.
   */
  async strike(shipmentId: string, eventId: string, reason: string, actor: TrackingActor): Promise<{ customsKept: boolean }> {
    const { shipment, event } = await this.event(shipmentId, eventId, actor.companyID);
    const why = reason.trim();
    if (!why) throw APIError.invalidArgument("Say why it is struck");
    assertMaxChars(why, 500, "The reason");
    if (!mayStrike(event)) throw APIError.failedPrecondition("This came from another module: change it there");
    if (!isTrackingKind(event.kind)) throw APIError.failedPrecondition("This event can't be struck");
    await this.assertMayRecord(shipment, event.kind, actor);
    const setActual = event.effect === "applied" && event.effectValue && event.effectField.startsWith("actual");
    if (setActual && shipment[event.effectField as keyof ShipmentRecord] === event.effectValue) {
      await this.applyField(shipment, event.effectField, "", actor);
    }
    const customsKept = event.kind === "customs_released" && (await this.takeCustomsBack(shipment, event, actor));
    await shipmentTrackingEventRepository.softDeleteForCompany(event.id, actor.companyID);
    // Its tick goes with it once no such event is left; one that sets a field is taken back with the field (unticksFromChanges).
    // One of a single container ticked nothing (ticksOfEvent): it takes no tick back, and keeps none up either.
    const ticks = event.effectField ? [] : ticksOfEvent(event.kind, shipment, event.containerNumber);
    // One the master job recorded ticked it once each container of the shipment had it (masterJobTrackedBoxes): so does its strike take it back.
    if (event.source === "master_job") ticks.push(...(await this.ticksOfMasterJob(event, shipment)));
    if (ticks.length > 0 && !(await shipmentTrackingEventRepository.ofKinds([shipmentId], actor.companyID, [event.kind])).some((e) => !e.containerNumber)) {
      for (const taskKey of ticks) await shipmentTaskRepository.reopen(shipmentId, actor.companyID, taskKey);
    }
    await shipmentAuditRepository.create({
      companyId: actor.companyID,
      shipmentId,
      userId: actor.userID,
      field: `trackingEvent:${event.kind}`,
      oldValue: event.occurredOn,
      newValue: `struck: ${why}`,
    });
    return { customsKept };
  }

  private async ticksOfMasterJob(struck: ShipmentTrackingEventRecord, shipment: ShipmentRecord): Promise<string[]> {
    const [containers, left] = await Promise.all([
      containerRepository.listByShipmentId(shipment.id, shipment.companyId),
      shipmentTrackingEventRepository.ofKinds([shipment.id], shipment.companyId, [struck.kind]),
    ]);
    const numbers = containers.map((c) => c.containerNumber).filter(Boolean);
    const had = everyBoxHas(numbers, [...left, struck], shipment.id, struck.kind);
    return had && !everyBoxHas(numbers, left, shipment.id, struck.kind) ? ticksOfEvent(struck.kind as TrackingKind, shipment) : [];
  }

  /** The customs status put back with a "Customs cleared" that is struck (lib/trackingEvents customsAfterStrike). Whether it was left cleared for a person to look at. */
  private async takeCustomsBack(shipment: ShipmentRecord, event: ShipmentTrackingEventRecord, actor: TrackingActor): Promise<boolean> {
    const companyId = actor.companyID;
    if (shipment.customsStatus !== CUSTOMS_CLEARED) return false;
    const [[lastSet], releases, shown] = await Promise.all([
      shipmentAuditRepository.listByShipmentId(shipment.id, companyId, ["customsStatus"], 1),
      shipmentTrackingEventRepository.ofKinds([shipment.id], companyId, ["customs_released"]),
      shipmentService.customsStatusOf(shipment, companyId),
    ]);
    const after = customsAfterStrike(event, releases, lastSet?.changedAt);
    if ("kept" in after) return after.kept;
    // The paperwork fell back meanwhile: until it is approved again no step after it can be written.
    if (shown !== CUSTOMS_CLEARED) return true;
    await shipmentService.update(shipment.id, companyId, { customsStatus: after.back }, actor.userID, actor.role, undefined, undefined, { expected: { customsStatus: CUSTOMS_CLEARED } });
    return false;
  }

  private async requireShipment(shipmentId: string, companyId: string): Promise<ShipmentRecord> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound("Shipment not found");
    return shipment;
  }

  private async event(shipmentId: string, eventId: string, companyId: string) {
    const shipment = await this.requireShipment(shipmentId, companyId);
    const event = await shipmentTrackingEventRepository.getLive(eventId, shipmentId, companyId);
    if (!event) throw APIError.notFound("Tracking event not found");
    return { shipment, event };
  }

  private async proposal(shipmentId: string, eventId: string, actor: TrackingActor) {
    const found = await this.event(shipmentId, eventId, actor.companyID);
    // One decided meanwhile (a page that still shows it waiting) is told as such, not as never proposed (SHP-0745).
    if (found.event.effect === "applied" || found.event.effect === "dismissed") throw APIError.failedPrecondition(PROPOSAL_DECIDED);
    if (found.event.effect !== "proposed") throw APIError.failedPrecondition("This date isn't waiting to be confirmed");
    if (!(await shipmentService.mayChangeDetails(found.shipment, actor.userID, actor.role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
    return found;
  }

  // Customs keeps its own kinds up, as it does its own fields; the rest takes the details rule.
  private async assertMayRecord(shipment: ShipmentRecord, kind: TrackingKind, actor: TrackingActor): Promise<void> {
    if (isDepartmentKind(kind)) return;
    if (!(await shipmentService.mayChangeDetails(shipment, actor.userID, actor.role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
  }

  // A date a master job carries is written on the master job, which writes it onto every house:
  // written on one house, its next save would undo it. The person goes with it, so it is refused,
  // naming the houses, unless they may change every one of them.
  // Never Warehouse Released: gate out is not a fact a person records here (lib/trackingEvents: no group, no field),
  // so the prepayment stop and its manager's reason stay with the shipment's Warehouse Released field and Stock →
  // release to truck, where the reason can be given. A strike only clears a date, which the stop never holds up.
  // `replaces`: the day it takes the place of ("" for none), as the person saw it - another one by now refuses the
  // write on the shipment. On a master job it was compared with the house's day just before.
  private async applyField(shipment: ShipmentRecord, field: string, day: string | null, actor: TrackingActor, replaces?: string): Promise<void> {
    const value = field === "customsStatus" ? CUSTOMS_CLEARED : (day ?? "");
    if (shipment.masterJobId && SYNCED_WITH_MASTER.has(field) && !(isBoxFact(field) && (await this.wasLeftBehind(shipment)))) {
      await masterJobService.update(shipment.masterJobId, actor.companyID, { [field]: value }, actor.userID, this.editorOf(actor));
      return;
    }
    const data = { [field]: value } as ShipmentUpdateData;
    if (replaces !== undefined) await shipmentService.update(shipment.id, actor.companyID, data, actor.userID, actor.role, undefined, undefined, { expected: { [field]: replaces } });
    else await shipmentService.update(shipment.id, actor.companyID, data, actor.userID, actor.role);
  }

  /** Whether it was not in its master job's box (Short-shipped): its vessel, planned and actual days are then its own (lib/masterJobSync withoutBoxFacts). */
  private async wasLeftBehind(shipment: ShipmentRecord): Promise<boolean> {
    return !!shipment.masterJobId && (await coLoadingSailingRepository.leftBehindOf(shipment.masterJobId, shipment.companyId)).has(shipment.id);
  }

  private editorOf(actor: TrackingActor): MasterJobEditor {
    return { userID: actor.userID, role: actor.role };
  }

  /**
   * Whether this is a Trucking job that Trucking does not carry: no live consignment of it, and nothing Trucking ever
   * stamped here (a consignment done with is not named any more). Its delivery - the day it is taxed by - is then
   * recorded by hand. While Trucking can't be asked, it is not offered.
   */
  private async notInTrucking(shipment: ShipmentRecord, companyId: string, events?: readonly ShipmentTrackingEventRecord[]): Promise<boolean> {
    if (!isTruckingJob(shipment)) return false;
    const known = events ?? (await shipmentTrackingEventRepository.listByShipmentId(shipment.id, companyId, TRACKING_EVENTS_LIMIT));
    if (known.some((e) => e.source === "trucking")) return false;
    try {
      const { consignments } = await trucking._internalTruckingJobConsignments({ shipmentId: shipment.id }, asCompany(companyId));
      return consignments.length === 0;
    } catch (err) {
      log.warn(err, "tracking: could not ask Trucking whether it carries the job", { shipmentId: shipment.id });
      return false;
    }
  }

  // Invoicing being away must not take the timeline with it; the tab then just doesn't say.
  private async invoiced(shipmentId: string): Promise<boolean | null> {
    try {
      return await shipmentService.isInvoiced(shipmentId);
    } catch (err) {
      log.warn(err, "tracking: could not ask whether the job is invoiced", { shipmentId });
      return null;
    }
  }
}

export const trackingService = new TrackingService();
