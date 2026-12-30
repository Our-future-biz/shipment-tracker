import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { constraintOf, isUniqueViolation } from "../../../lib/db/errors";
import type { SailingMasterJob } from "../interfaces/interfaces";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { containerPart, factsForMasterJob, masterJobFactsDiff, masterJobKindRefusal, masterJobRows, oddOnMasterJobRefusal, putOnRefusal, sameChanges } from "../lib/coLoadingMasterJob";
import { hubDayOf } from "../lib/coLoadingSettings";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { linkKindProblem, linkModeProblem } from "../lib/masterJobKind";
import { userNameOf } from "../lib/userName";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { coLoadingServiceService } from "./coLoadingService.service";
import { masterJobService } from "./masterJob.service";
import { shipmentService } from "./shipment.service";
import { warehouseVgmOf } from "./coLoadingWarehouseFacts";

type Actor = { userID: string; companyID: string; role: string };

/** The database's one live sailing per Master Job (schemas/coLoadingSailing.schema). */
const ONE_SAILING_PER_MASTER_JOB = "co_loading_sailing_one_master_job";

const HAS_ONE = "This sailing has a Master Job already: unlink it first.";

type SailingShipment = Awaited<ReturnType<typeof repo.boxShipments>>[number];

// A Co-Loading sailing's Master Job (Council Outlay 14, C2): one per sailing, made from the sailing
// with its shipments or linked by its MCZ number. Everything a Master Job does to its shipments -
// the fields it copies, the tracking, its containers - is the Master Job's own code; this only
// joins the two. Whoever may change a shipment's details may put it on the Master Job, as on the
// Master Jobs page; not while the service is closed.
class CoLoadingMasterJobService {
  private async sailing(id: string, companyId: string) {
    const row = await repo.get(id, companyId);
    if (!row) throw APIError.notFound("Sailing not found");
    return row;
  }

  /** The sailing's shipments that count (cancelled ones left out), with the Master Job each is in. */
  private async shipmentsOf(sailingId: string, companyId: string): Promise<SailingShipment[]> {
    return (await repo.boxShipments(sailingId, companyId)).filter((s) => s.status !== CANCELLED_STATUS);
  }

  private rowsOf(shipments: readonly SailingShipment[], masterJobId: string | null) {
    return masterJobRows(shipments.map((s) => ({ shipmentId: s.id, jobNumber: s.jobNumber, customer: s.customer, masterJobId: s.masterJobId, loadState: s.loadState })), masterJobId);
  }

  /**
   * The shipments on more than one of the Master Job's containers, with what of each is in which (lib containerPart): the
   * manifest counts such a shipment with that container's figures only. By container number; one with no number yet, or
   * that the shipment does not carry, gives none.
   */
  private async partsOf(containers: readonly { containerNumber: string; shipmentIds: readonly string[] }[], companyId: string) {
    const all = containers.flatMap((c) => [...new Set(c.shipmentIds)]);
    const split = [...new Set(all.filter((id, i) => all.indexOf(id) !== i))];
    if (split.length === 0) return containers.map(() => []);
    const [boxes, items, dimensions] = await Promise.all([
      containerRepository.listByShipmentIds(split, companyId),
      cargoItemRepository.listByShipmentIds(split, companyId),
      cargoDimensionRepository.listByShipmentIds(split, companyId),
    ]);
    return containers.map((c) => {
      const number = normalizeContainerNumber(c.containerNumber);
      return split.flatMap((shipmentId) => {
        if (!number || !c.shipmentIds.includes(shipmentId)) return [];
        const box = boxes.find((b) => b.shipmentId === shipmentId && normalizeContainerNumber(b.containerNumber) === number);
        if (!box) return [];
        const inBox = <T extends { containerId: string | null }>(lines: readonly T[]) => lines.filter((l) => l.containerId === box.id);
        return [{ shipmentId, ...containerPart(box, inBox(items), inBox(dimensions)) }];
      });
    });
  }

  /** The sailing's Master Job for its card and its manifest. */
  async get(id: string, companyId: string): Promise<SailingMasterJob> {
    const sailing = await this.sailing(id, companyId);
    const shipments = await this.shipmentsOf(sailing.id, companyId);
    // A Master Job deleted since leaves the sailing with none; any other failure is the request's.
    const detail = sailing.masterJobId
      ? await masterJobService.get(sailing.masterJobId, companyId).catch((err: unknown) => {
          if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
          throw err;
        })
      : null;
    // The service, once there is a Master Job: its days to the hub and whether the box is an export one. A service gone
    // since, or one that cannot be read just now, gives no hub day and no VGM line: the Master Job card and the manifest
    // never fail for want of it (Review 2, minor 9).
    const service = detail
      ? await coLoadingServiceService.get(sailing.serviceId, companyId).catch((err: unknown) => {
          if (!(err instanceof APIError && err.code === ErrCode.NotFound)) log.warn(err, "Co-Loading: the sailing's service could not be read for its Master Job card: no hub day, no VGM line", { sailingId: sailing.id });
          return null;
        })
      : null;
    // Once the carrier's ETA or the ATA is on the Master Job, the sailing shows it, the hub day worked out
    // from it as from a planned ETA (Test Council S2-12).
    const arrival = detail ? (detail.masterJob.actualArrival ?? detail.masterJob.estimatedArrival ?? null) : null;
    const hubDays = arrival ? (service?.hubDays ?? null) : null;
    // "VGM sent" as the warehouse marked it on the boxes it made from the Master Job (Test Council S5-Q4 (b)), read with
    // the card: only an export box has one.
    const parts = detail ? await this.partsOf(detail.containers, companyId) : [];
    const vgm = detail && service?.direction === "export" ? await warehouseVgmOf(detail.masterJob.id) : null;
    return {
      masterJob: detail && {
        id: detail.masterJob.id,
        mczNumber: detail.masterJob.mczNumber,
        masterBolNumber: detail.masterJob.masterBolNumber,
        // The box's facts the sailing shows once its Master Job is linked (Owl Council 2, L7): the booking and its closings.
        bookingNumber: detail.masterJob.bookingNumber ?? "",
        closingDate: detail.masterJob.closingDate ?? null,
        closingTime: detail.masterJob.closingTime ?? "",
        vgmClosing: detail.masterJob.vgmClosing ?? null,
        vgmClosingTime: detail.masterJob.vgmClosingTime ?? "",
        vessel: detail.masterJob.vessel,
        voyage: detail.masterJob.voyage,
        // With the houses on each: the manifest is one list per container (Owl Council 2, L12 / C8).
        containers: detail.containers.map((c, i) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, shipmentIds: [...c.shipmentIds], ...(parts[i]!.length > 0 ? { parts: parts[i]! } : {}) })),
        shipmentCount: detail.shipments.filter((h) => h.status !== CANCELLED_STATUS).length,
        // Its houses by job number: the manifest names those not linked to the sailing (Test Council S2-06).
        houses: detail.shipments.filter((h) => h.status !== CANCELLED_STATUS).map((h) => ({ shipmentId: h.id, jobNumber: h.jobNumber })),
        estimatedArrival: detail.masterJob.estimatedArrival ?? null,
        actualArrival: detail.masterJob.actualArrival ?? null,
        availableAtHub: arrival && typeof hubDays === "number" ? hubDayOf(arrival, hubDays) : null,
        ...masterJobFactsDiff(sailing, detail.masterJob),
        ...(vgm?.shown ? { vgm: { boxes: vgm.boxes } } : {}),
      },
      shipments: this.rowsOf(shipments, detail ? detail.masterJob.id : null),
    };
  }

  private async open(id: string, actor: Actor) {
    const sailing = await this.sailing(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    return sailing;
  }

  /** Refuses a sailing whose Master Job is still there; one deleted since leaves it with none. */
  private async hasNone(sailing: { masterJobId: string | null }, companyId: string): Promise<void> {
    if (sailing.masterJobId && (await masterJobRepository.getByIdForCompany(sailing.masterJobId, companyId))) throw APIError.failedPrecondition(HAS_ONE);
  }

  /** The sailing's shipments picked, each once, once all of them may be put on its Master Job: a refusal puts none on it and names those in the way. */
  private async checked(sailing: { id: string; serviceId: string }, shipmentIds: string[], masterJobId: string | null, actor: Actor, shortShippedConfirmed: boolean): Promise<SailingShipment[]> {
    const ids = [...new Set(shipmentIds)];
    const shipments = await this.shipmentsOf(sailing.id, actor.companyID);
    const refusal = putOnRefusal(ids, this.rowsOf(shipments, masterJobId), shortShippedConfirmed);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const picked = ids.map((id) => shipments.find((s) => s.id === id)!);
    const odd = oddOnMasterJobRefusal(await coLoadingServiceService.get(sailing.serviceId, actor.companyID), picked);
    if (odd) throw APIError.failedPrecondition(odd);
    const refused: string[] = [];
    for (const s of picked) {
      try {
        await shipmentService.requireDetailsEditor(s.id, actor);
      } catch (err) {
        if (!(err instanceof APIError && err.code === ErrCode.PermissionDenied)) throw err;
        refused.push(s.jobNumber);
      }
    }
    if (refused.length > 0)
      throw APIError.permissionDenied(`Only the user in Handled By or Holiday Cover, or a manager, can change ${refused.join(", ")}. Nothing was put on the Master Job: untick ${refused.length === 1 ? "it" : "them"} to go on with the others.`);
    return picked;
  }

  /**
   * Takes back a Master Job just made for the sailing whose shipments could not be put on it: those already on it come
   * off, and it is deleted, which takes it off the sailing. It is seconds old, so it has no costs to ask about. Whether
   * it is gone.
   */
  private async takeBack(masterJobId: string, actor: Actor, by: { id: string; name: string }): Promise<boolean> {
    try {
      for (const s of await shipmentRepository.findByMasterJobId(masterJobId, actor.companyID)) {
        // It is off the Master Job before its cost shares are asked about: that Invoicing does not answer keeps nothing on it.
        await masterJobService.detachShipment(s.id, actor.companyID, actor.userID).catch((err: unknown) => log.warn(err, "Co-Loading: a shipment was not cleanly taken off a Master Job being taken back", { shipmentId: s.id }));
      }
      const gone = await masterJobRepository.deleteEmpty(masterJobId, actor.companyID, by);
      return gone === null || gone.deleted;
    } catch (err) {
      log.warn(err, "Co-Loading: a Master Job whose shipments could not be linked was not taken back", { masterJobId });
      return false;
    }
  }

  /**
   * "Create master job" from the sailing: a new Master Job that starts with what the ticked
   * shipments agree on (as the Master Jobs page makes one) and with the sailing's vessel, voyage,
   * departure and cut-off where it has none; the shipments are then linked to it by the Master
   * Job's own rules. It is made and becomes the sailing's Master Job in one transaction, under the
   * sailing's lock (repository setMasterJobJudged): of two creates at one moment the second finds the first one's
   * and makes none, so no Master Job is left orphaned. Shipments that cannot be on one Master Job are
   * refused before it is made; when linking fails after, it is taken back, so the next try starts anew.
   */
  async create(id: string, shipmentIds: string[], actor: Actor, shortShippedConfirmed = false): Promise<SailingMasterJob> {
    const sailing = await this.open(id, actor);
    await this.hasNone(sailing, actor.companyID);
    const picked = await this.checked(sailing, shipmentIds, null, actor, shortShippedConfirmed);
    const blank = { mczNumber: "the new Master Job", loadType: null, freightMode: null };
    const problem = linkKindProblem(blank, [], picked) ?? linkModeProblem(blank, [], picked);
    if (problem) throw APIError.failedPrecondition(problem);
    const ids = picked.map((s) => s.id);
    // It starts with what the box's own cargo agrees on; one left behind has no say in it, unless there is no other.
    const inBox = picked.filter((s) => s.loadState !== "short_shipped").map((s) => s.id);
    const from = inBox.length > 0 ? inBox : ids;
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const made = await repo.setMasterJobJudged(sailing.id, actor.companyID, by, (now) => this.hasNone(now, actor.companyID), (tx) => masterJobService.create(actor.companyID, actor.userID, from, {}, {}, tx));
    if (!made) throw APIError.notFound("Sailing not found");
    try {
      const facts = factsForMasterJob(sailing, made);
      if (Object.keys(facts).length > 0) await masterJobService.update(made.id, actor.companyID, facts, actor.userID);
      await masterJobService.linkShipments(made.id, actor.companyID, ids, actor.userID);
    } catch (err) {
      if (await this.takeBack(made.id, actor, by)) throw err;
      const why = err instanceof APIError ? err.message.replace(/\.$/, "") : "The shipments could not be put on it";
      throw APIError.failedPrecondition(`${why}. The Master Job ${made.mczNumber} was made and is on the sailing now: put the shipments on it there, or unlink it and delete it.`);
    }
    return this.get(sailing.id, actor.companyID);
  }

  /**
   * Links an existing Master Job to the sailing by its MCZ number. Its shipments are not touched: the
   * sailing's are put on it by hand. Under the sailing's lock; a Master Job another sailing took at
   * the same moment is refused by the database's one sailing per Master Job. One of another kind
   * than the sailing's box (masterJobKindRefusal) is refused.
   */
  async link(id: string, mczNumber: string, actor: Actor): Promise<SailingMasterJob> {
    const sailing = await this.open(id, actor);
    await this.hasNone(sailing, actor.companyID);
    const number = mczNumber.trim();
    if (!number) throw APIError.invalidArgument("Give the MCZ number of the Master Job to link.");
    const found = await masterJobRepository.findByMczNumber(number.toUpperCase(), actor.companyID);
    if (!found) throw APIError.notFound(`No Master Job with the number "${number}" was found.`);
    const taken = await repo.sailingOfMasterJob(found.id, actor.companyID);
    if (taken && taken.id !== sailing.id) throw APIError.failedPrecondition(`${found.mczNumber} is the Master Job of sailing ${[taken.vessel, taken.voyage].filter(Boolean).join(" ")} already.`);
    const service = await coLoadingServiceService.get(sailing.serviceId, actor.companyID);
    const wrongKind = masterJobKindRefusal(service, found, await shipmentRepository.findByMasterJobId(found.id, actor.companyID));
    if (wrongKind) throw APIError.failedPrecondition(wrongKind);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    try {
      const set = await repo.setMasterJobJudged(sailing.id, actor.companyID, by, (now) => this.hasNone(now, actor.companyID), async () => found);
      if (!set) throw APIError.notFound("Sailing not found");
    } catch (err) {
      if (isUniqueViolation(err) && constraintOf(err) === ONE_SAILING_PER_MASTER_JOB) throw APIError.failedPrecondition(`${found.mczNumber} was made the Master Job of another sailing meanwhile: nothing was linked.`);
      throw err;
    }
    return this.get(sailing.id, actor.companyID);
  }

  /** Refuses what was asked of the Master Job the card showed (`seen`) when a colleague gave the sailing another one since. */
  private refuseOther(now: { id: string; mczNumber: string }, seen: string | undefined): void {
    if (seen && seen.toLowerCase() !== now.id) throw APIError.aborted(`The Master Job of this sailing is ${now.mczNumber || "another one"} now, no longer the one shown here. Nothing was changed: look at it again.`);
  }

  /** Takes the Master Job off the sailing - the one shown (`seen`), not another one by now. The Master Job and its shipments stay as they are. */
  async unlink(id: string, actor: Actor, seen?: string): Promise<SailingMasterJob> {
    const sailing = await this.open(id, actor);
    if (!sailing.masterJobId) return this.get(sailing.id, actor.companyID);
    const was = (await masterJobRepository.mczNumbersByIds([sailing.masterJobId], actor.companyID)).get(sailing.masterJobId) ?? "";
    this.refuseOther({ id: sailing.masterJobId, mczNumber: was }, seen);
    if (!(await repo.clearMasterJob(sailing.id, actor.companyID, was, { id: actor.userID, name: await userNameOf(actor.userID) }, sailing.masterJobId)))
      throw APIError.aborted("The Master Job of this sailing was changed meanwhile. Nothing was unlinked: look at it again.");
    return this.get(sailing.id, actor.companyID);
  }

  /** The open sailing with its Master Job. */
  private async withMasterJob(id: string, actor: Actor) {
    const sailing = await this.open(id, actor);
    const masterJob = sailing.masterJobId ? await masterJobRepository.getByIdForCompany(sailing.masterJobId, actor.companyID) : null;
    if (!masterJob) throw APIError.failedPrecondition("This sailing has no Master Job yet.");
    return { sailing, masterJob };
  }

  /**
   * Puts more of the sailing's shipments on its Master Job, by the Master Job's own rules, all or none checked first. One
   * marked Short-shipped only once confirmed, and it keeps its own vessel and dates (lib/masterJobSync withoutBoxFacts).
   * `seen`: the Master Job the card showed - they are not put on another one.
   */
  async putOn(id: string, shipmentIds: string[], actor: Actor, shortShippedConfirmed = false, seen?: string): Promise<SailingMasterJob> {
    const { sailing, masterJob } = await this.withMasterJob(id, actor);
    this.refuseOther(masterJob, seen);
    const picked = await this.checked(sailing, shipmentIds, masterJob.id, actor, shortShippedConfirmed);
    await masterJobService.linkShipments(masterJob.id, actor.companyID, picked.map((s) => s.id), actor.userID);
    return this.get(sailing.id, actor.companyID);
  }

  /**
   * Changes the sailing's Master Job - and through its own save its shipments - to the sailing's vessel, voyage, ETD and
   * Closing Date, once a person confirmed the differences (`seen`): others by now, on the sailing or on the Master Job,
   * are refused and nothing is saved. Held to the Master Job's rules, its shipments' people too.
   */
  async copyFacts(id: string, seen: { field: string; old: string; next: string }[], actor: Actor): Promise<SailingMasterJob> {
    const { sailing, masterJob } = await this.withMasterJob(id, actor);
    const { changes } = masterJobFactsDiff(sailing, masterJob);
    if (!sameChanges(seen, changes)) throw APIError.aborted(`The sailing or ${masterJob.mczNumber} was changed meanwhile, so nothing was saved: look at the differences again and save again`);
    if (changes.length === 0) return this.get(sailing.id, actor.companyID);
    await masterJobService.update(masterJob.id, actor.companyID, Object.fromEntries(changes.map((c) => [c.field, c.next])), actor.userID, { userID: actor.userID, role: actor.role }, { expected: Object.fromEntries(changes.map((c) => [c.field, c.old])) });
    return this.get(sailing.id, actor.companyID);
  }
}

export const coLoadingMasterJobService = new CoLoadingMasterJobService();
