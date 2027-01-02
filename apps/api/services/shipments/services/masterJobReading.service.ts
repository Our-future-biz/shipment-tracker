import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { MasterJobReadingKept, MasterJobReadingPreview } from "../interfaces/interfaces";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { housesDirection, masterJobMode } from "../lib/masterJobKind";
import { masterJobReading, readOrderRefusal, writeOrder, type ReadItem } from "../lib/masterJobReading";
import { TRACKING_KINDS, isExceptionKind } from "../lib/trackingEvents";
import { readingExternalId } from "../lib/trackingReading";
import { changedRefusal } from "../lib/writtenValues";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { commentService } from "./comment.service";
import { masterJobService, type MasterJobUpdate } from "./masterJob.service";
import { masterJobDocumentService } from "./masterJobDocument.service";
import { countedHouses } from "./masterJobBoxFollow";
import { masterJobEditRefusal } from "./masterJobEditRefusal";
import { masterJobTrackedBoxesService } from "./masterJobTrackedBoxes.service";
import type { KeptFile } from "./tracking.service";

const CARRIER_NOTICE = "Carrier notice";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

/** Far more than any notice says (characters of all it holds): beyond it the reading is no notice. */
const EXTRACTED_MAX = 200_000;

/** The kinds of events a notice keeps on the shipments themselves (lib/masterJobReading). */
const EVENT_KINDS = ["loaded", "ts_arrived", "ts_departed", "discharged", "terminal_out", "empty_returned", "hold", "note"];

// A carrier's notice read for a whole master job (Council Outlay 17, B4): what it says, ticked by a person, is written
// where it belongs - the master job's dates on all its shipments, a container's on those in it - and the file kept once.
class MasterJobReadingService {
  async preview(id: string, actor: Actor, extracted: Record<string, string>, now = new Date()): Promise<MasterJobReadingPreview> {
    const { items, ...rest } = (await this.read(id, actor, extracted, now)).reading;
    return { ...rest, items: items.map(({ events: _events, ...item }) => item) };
  }

  /**
   * Keeps the ticked items. They are read out of the notice again: one that is no longer there as it was shown - a
   * colleague changed the date, or kept the same notice - refuses it all before anything is written. The writes go
   * through the normal saves, one after another; a try after a failed one offers only what is still left.
   */
  async keep(id: string, actor: Actor, { extracted, keys, file }: { extracted: Record<string, string>; keys: readonly string[]; file?: KeptFile }, now = new Date()): Promise<MasterJobReadingKept> {
    const companyId = actor.companyID;
    const { masterJob, houses, tracked, reading, mode } = await this.read(id, actor, extracted, now);
    const chosen = [...new Set(keys)].map((key) => reading.items.find((i) => i.key === key));
    if (chosen.some((i) => !i)) throw APIError.aborted(changedRefusal(masterJob.mczNumber));
    const items = chosen as ReadItem[];
    // The file alone may be kept: nothing in it is new, or a person will type it.
    if (items.length === 0 && !file) throw APIError.invalidArgument("Tick what to keep");
    const refused = items.find((i) => i.refusal);
    if (refused) throw APIError.invalidArgument(refused.refusal);
    // The ticked ones alone may be out of order, with what the containers have in place of the others.
    const milestones = items.filter((i) => i.group === "milestone");
    const wrong = readOrderRefusal(milestones, tracked.boxes, mode);
    if (wrong) throw APIError.invalidArgument(wrong);
    const of = (...groups: ReadItem["group"][]) => items.filter((i) => groups.includes(i.group));
    if (of("vessel", "date", "actual", "event").length > 0) await masterJobService.assertMayChangeEveryHouse(masterJob.id, companyId, actor);

    if (file) await this.fileOnce(masterJob.id, companyId, file, actor.userID);
    try {
      await this.write(items, milestones, { masterJob, houses, tracked }, actor, now);
    } catch (err) {
      // The file stays: it is the carrier's word, whatever became of its dates.
      if (!file || !(err instanceof APIError)) throw err;
      throw new APIError(err.code, `${file.fileName} is in Documents, but not everything you ticked was saved: ${err.message}`, err, err.details);
    }
    return { kept: items.length, datesMoved: of("vessel", "date", "actual").length > 0 };
  }

  /** Writes what was ticked where it belongs, through the normal saves. */
  private async write(
    items: readonly ReadItem[],
    milestones: readonly ReadItem[],
    { masterJob, houses, tracked }: Pick<Awaited<ReturnType<MasterJobReadingService["read"]>>, "masterJob" | "houses" | "tracked">,
    actor: Actor,
    now: Date,
  ): Promise<void> {
    const companyId = actor.companyID;
    const of = (...groups: ReadItem["group"][]) => items.filter((i) => groups.includes(i.group));
    const fields: Record<string, string> = Object.fromEntries(of("date", "actual").map((i) => [i.kind, i.day]));
    for (const { text } of of("vessel")) [fields.vessel, fields.voyage] = JSON.parse(text) as [string, string];
    if (Object.keys(fields).length > 0) {
      const expected = Object.fromEntries(Object.keys(fields).map((key) => [key, String(masterJob[key as keyof MasterJobRecord] ?? "")]));
      await masterJobService.update(masterJob.id, companyId, fields as MasterJobUpdate, actor.userID, actor, { expected });
    }
    for (const { kind, day, replaces, containers } of writeOrder(milestones)) {
      await masterJobTrackedBoxesService.setMilestone(masterJob.id, actor, { kind, day, boxes: containers.map((containerNumber) => ({ containerNumber, seen: replaces })) }, now);
    }
    for (const { day, containers } of of("lastFreeDay")) {
      // The days a booking gives stay as they are: only the carrier's date is the notice's.
      for (const { containerNumber, freeTime } of tracked.boxes.filter((b) => containers.includes(b.containerNumber))) {
        await masterJobTrackedBoxesService.setFreeTime(masterJob.id, actor, { ...freeTime, lastFreeDayStated: day, boxes: [{ containerNumber, seen: freeTime }] });
      }
    }
    await this.keepEvents(of("event"), new Map(houses.map((h) => [h.id, h])), actor);
  }

  private async keepEvents(items: readonly ReadItem[], houses: ReadonlyMap<string, ShipmentRecord>, { companyID: companyId, userID }: Actor): Promise<void> {
    for (const { shipmentIds, ...event } of items.flatMap((i) => i.events)) {
      for (const shipmentId of shipmentIds) {
        const added = await shipmentTrackingEventRepository.addOnce({ ...event, companyId, shipmentId, source: "document", recordedById: userID, externalId: readingExternalId(event) });
        if (!added || !isExceptionKind(event.kind)) continue;
        // In the chat as on one shipment's own notice; the event is kept either way.
        await commentService
          .postExceptionNotice(houses.get(shipmentId)!, companyId, userID, { label: TRACKING_KINDS[event.kind].label, day: event.occurredOn, note: event.note })
          .catch((err: unknown) => log.warn(err, "master job: the chat line of a read notice was not posted", { shipmentId }));
      }
    }
  }

  /** The notice on the master job's Documents, once: the same file read again is not filed again. */
  private async fileOnce(masterJobId: string, companyId: string, file: KeptFile, userId: string): Promise<void> {
    const size = Buffer.from(file.contentBase64, "base64").length;
    const filed = await masterJobDocumentService.list(masterJobId, companyId);
    if (filed.some((d) => d.documentType === CARRIER_NOTICE && d.fileName === file.fileName && d.fileSize === size)) return;
    await masterJobDocumentService.create(masterJobId, companyId, { ...file, documentType: CARRIER_NOTICE }, userId);
  }

  private async read(id: string, actor: Actor, extracted: Record<string, string>, now: Date) {
    if (Object.entries(extracted).reduce((n, [key, value]) => n + key.length + value.length, 0) > EXTRACTED_MAX) throw APIError.invalidArgument("The notice holds too much to be read for a master job");
    const companyId = actor.companyID;
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    const houses = await countedHouses(masterJob.id, companyId);
    const ids = houses.map((h) => h.id);
    const [tracked, rows, events, refusalForAll] = await Promise.all([
      masterJobTrackedBoxesService.get(masterJob.id, actor, now),
      containerRepository.listByShipmentIds(ids, companyId),
      shipmentTrackingEventRepository.ofKinds(ids, companyId, EVENT_KINDS),
      masterJobEditRefusal(masterJob.id, companyId, actor),
    ]);
    const mode = { ...masterJob, freightMode: masterJobMode(masterJob.freightMode, houses), tradeDirection: masterJob.tradeDirection.trim() || housesDirection(houses) };
    const reading = masterJobReading(
      extracted,
      mode,
      {
        import: tracked.import,
        refusal: tracked.refusal,
        refusalForAll,
        boxes: tracked.boxes,
        houses: houses.map((h) => ({
          id: h.id,
          kept: new Set(events.filter((e) => e.shipmentId === h.id && e.source === "document").map((e) => e.externalId)),
          containers: rows.filter((r) => r.shipmentId === h.id && r.containerNumber).map((r) => normalizeContainerNumber(r.containerNumber)),
        })),
      },
      businessDay(now),
    );
    return { masterJob, houses, tracked, reading, mode };
  }
}

export const masterJobReadingService = new MasterJobReadingService();
