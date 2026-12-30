import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { warehouse } from "~encore/clients";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { assertMaxChars } from "../../../lib/textLength";
import { userNames } from "../../../lib/userNames";
import { isUuid } from "../../../lib/uuid";
import type { Tx } from "../db/db";
import type { MasterJobBoxFreeTime, MasterJobTrackedBoxes, MasterJobWarehouseBox } from "../interfaces/interfaces";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { FREE_TIME_FROM, clockApplies, detentionClock } from "../lib/detentionClock";
import { isCancelledStatus } from "../lib/fieldDefaults";
import {
  BOX_KINDS,
  boxFreeTime,
  boxMilestone,
  eventsOfBox,
  everyBoxHas,
  freeTimeText,
  hasFreeTime,
  isBoxKind,
  orderRefusal,
  sameFreeTime,
  type BoxHouse,
} from "../lib/masterJobBoxes";
import { housesDirection, masterJobMode } from "../lib/masterJobKind";
import { MASTER_JOB_EVENTS, type MasterJobChange } from "../lib/masterJobHistory";
import { FULL_LOAD, containersFromHouses } from "../lib/masterJobSync";
import { isDetailsManager, isOpenToPerson } from "../lib/shipmentEditRule";
import { czDay, isTruckingJob, recordRefusal, ticksOfEvent } from "../lib/trackingEvents";
import { changedRefusal } from "../lib/writtenValues";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { ContainerRecord } from "../schemas/container.schema";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import type { ShipmentTrackingEventRecord } from "../schemas/shipmentTrackingEvent.schema";
import { shipmentService } from "./shipment.service";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

export interface BoxMilestoneInput {
  kind: string;
  /** YYYY-MM-DD; "" takes it back. */
  day: string;
  /** Why it is taken back. */
  reason?: string;
  /** The containers, each with the day the page showed ("" for none): another one by now refuses the save. */
  boxes: { containerNumber: string; seen: string }[];
}

export interface BoxFreeTimeInput {
  freeTimeDays: number | null;
  freeTimeFrom: string;
  /** YYYY-MM-DD; "" when the carrier stated none. */
  lastFreeDayStated: string;
  /** The containers, each with the free time the page showed: another one by now refuses the save. */
  boxes: { containerNumber: string; seen: MasterJobBoxFreeTime }[];
}

type House = ShipmentRecord & BoxHouse;
interface Box {
  containerNumber: string;
  type: string;
  houses: House[];
  rows: (ContainerRecord & { jobNumber: string })[];
}
interface Facts {
  masterJob: MasterJobRecord;
  mode: { tradeDirection: string; freightMode: string };
  import: boolean;
  boxes: Box[];
  events: ShipmentTrackingEventRecord[];
  numbersOf: Map<string, string[]>;
}

const nobody = () => "";

const refusalOf = (refused: readonly string[]): string =>
  refused.length === 0
    ? ""
    : `Only the user in this master job's Handled By or Holiday Cover, or a manager, can record on a container with ${refused.join(", ")}: you can't change ${refused.length === 1 ? "that shipment" : "those shipments"}`;

/** The shipments a container's milestones are kept on: not a cancelled one, one that did not sail in it (Short-shipped) or a Trucking job. */
export async function countedHouses(masterJobId: string, companyId: string, tx?: Tx): Promise<ShipmentRecord[]> {
  const [houses, behind] = [await shipmentRepository.findByMasterJobId(masterJobId, companyId, tx), await coLoadingSailingRepository.leftBehindOf(masterJobId, companyId, tx)];
  return houses.filter((h) => !isCancelledStatus(h.status) && !behind.has(h.id) && !isTruckingJob(h)).sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

function boxesOf(lines: readonly { containerNumber: string; type: string }[], houses: readonly ShipmentRecord[], rows: readonly ContainerRecord[]): Box[] {
  const numbered = rows.filter((r) => r.containerNumber);
  const whole = houses.map((h): House => ({ ...h, containerCount: numbered.filter((r) => r.shipmentId === h.id).length }));
  return lines
    .map((l) => ({ containerNumber: normalizeContainerNumber(l.containerNumber), type: l.type }))
    .filter((l) => l.containerNumber)
    .map((l) => {
      const own = numbered.filter((r) => normalizeContainerNumber(r.containerNumber) === l.containerNumber);
      const inIt = whole.filter((h) => own.some((r) => r.shipmentId === h.id));
      return { ...l, houses: inIt, rows: own.flatMap((r) => inIt.filter((h) => h.id === r.shipmentId).map((h) => ({ ...r, jobNumber: h.jobNumber }))) };
    });
}

const numbersByHouse = (rows: readonly ContainerRecord[]): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const r of rows) if (r.containerNumber) out.set(r.shipmentId, [...(out.get(r.shipmentId) ?? []), r.containerNumber]);
  return out;
};

// A master job's containers on its Tracking tab (Council Outlay 17, B1-B3): each milestone and the free time recorded
// once and written on every shipment in the container.
class MasterJobTrackedBoxesService {
  async get(id: string, actor: Actor, now = new Date()): Promise<MasterJobTrackedBoxes> {
    const facts = await this.facts(await this.require(id, actor.companyID));
    const [atWarehouse, names, refused] = await Promise.all([this.warehouseBoxes(facts.masterJob.id), userNames(), this.refusedHouses(facts.masterJob, facts.boxes, actor)]);
    const everybody = await withSuperadminNames(names, facts.events.map((e) => e.recordedById));
    const nameOf = (userId: string) => everybody.get(userId) ?? "";
    const today = businessDay(now);
    const left = [...(atWarehouse ?? [])];
    const boxes = facts.boxes.map((box) => {
      const milestones = facts.import ? BOX_KINDS.map((kind) => boxMilestone(kind, box.containerNumber, box.houses, facts.events, nameOf, facts.mode)) : [];
      const dayOf = (kind: string) => milestones.find((m) => m.kind === kind)?.day || null;
      const { freeTime, differs } = boxFreeTime(box.rows);
      const clock = detentionClock({
        freeTimeDays: freeTime.freeTimeDays,
        freeTimeFrom: freeTime.freeTimeFrom,
        lastFreeDayStated: freeTime.lastFreeDayStated || null,
        discharged: dayOf("discharged"),
        gateOut: dayOf("terminal_out"),
        emptyReturned: dayOf("empty_returned"),
        today,
      });
      // A number used again has a container for each time: the one still there, else the last.
      const same = left.filter((w) => normalizeContainerNumber(w.number) === box.containerNumber);
      const mine = same.find((w) => !w.gateOutAt) ?? same.at(-1) ?? null;
      if (mine) left.splice(left.indexOf(mine), 1);
      return {
        containerNumber: box.containerNumber,
        type: box.type,
        shipments: box.houses.map((h) => ({ id: h.id, jobNumber: h.jobNumber })),
        mayRecord: box.houses.length > 0 && !box.houses.some((h) => refused.includes(h.jobNumber)),
        milestones,
        freeTime,
        freeTimeDiffers: facts.import ? differs : [],
        clock: { state: clock.state, lastFreeDay: clock.lastFreeDay ?? "", daysLeft: clock.daysLeft, chargeableDays: clock.chargeableDays },
        warehouse: mine,
      };
    });
    return { import: facts.import, refusal: refusalOf(refused), boxes, otherWarehouseBoxes: left, warehouseRead: atWarehouse !== null };
  }

  /** Records a milestone of containers on every shipment in them, corrects its day, or takes it back. */
  async setMilestone(id: string, actor: Actor, input: BoxMilestoneInput, now = new Date()): Promise<void> {
    const { kind, day } = input;
    if (!isBoxKind(kind)) throw APIError.invalidArgument(`"${kind}" can't be recorded on a master job`);
    if (day && !isRealYmd(day)) throw APIError.invalidArgument("The date must be a day as YYYY-MM-DD");
    const reason = (input.reason ?? "").trim();
    if (!day && !reason) throw APIError.invalidArgument("Say why it is taken back");
    assertMaxChars(reason, 500, "The reason");
    await this.write(id, actor, input.boxes, async (tx, facts, chosen) => {
      const { mode } = facts;
      const refusal = day && recordRefusal({ kind, occurredOn: day, note: "" }, mode, businessDay(now));
      if (refusal) throw APIError.invalidArgument(refusal);
      const lines: MasterJobChange[] = [];
      const touched = new Map<string, House>();
      const audit = (house: House, oldValue: string, newValue: string) =>
        shipmentAuditRepository.create({ companyId: actor.companyID, shipmentId: house.id, userId: actor.userID, field: `trackingEvent:${kind}`, oldValue, newValue }, tx);
      for (const { box, seen } of chosen) {
        const { containerNumber, houses } = box;
        const days = Object.fromEntries(BOX_KINDS.map((k) => [k, boxMilestone(k, containerNumber, houses, facts.events, nobody, mode).day]));
        const had = boxMilestone(kind, containerNumber, houses, facts.events, nobody, mode);
        if (had.day !== seen) throw APIError.aborted(changedRefusal(containerNumber));
        const wrong = day && orderRefusal(kind, day, days, containerNumber, mode);
        if (wrong) throw APIError.invalidArgument(wrong);
        let changed = false;
        for (const house of houses) {
          const own = eventsOfBox(house, facts.events, kind, containerNumber);
          const off = own.filter((e) => e.occurredOn !== day);
          // What the shipment has already stays as it was recorded there.
          const same = own.length > off.length;
          const corrected = day && !same ? off.shift() : undefined;
          if (corrected) {
            await shipmentTrackingEventRepository.change(corrected.id, actor.companyID, { occurredOn: day, occurredAt: null, containerNumber, source: "master_job", recordedById: actor.userID }, tx);
            await audit(house, corrected.occurredOn, `${day} (${containerNumber}, from the master job)`);
          } else if (day && !same) {
            await shipmentTrackingEventRepository.add({ companyId: actor.companyID, shipmentId: house.id, kind, containerNumber, occurredOn: day, source: "master_job", recordedById: actor.userID }, tx);
          }
          await shipmentTrackingEventRepository.takeOff(off.map((e) => e.id), actor.companyID, tx);
          for (const e of off) await audit(house, e.occurredOn, day ? `replaced by ${day} (${containerNumber}, from the master job)` : `struck: ${reason}`);
          if (off.length === 0 && (same || !day)) continue;
          changed = true;
          touched.set(house.id, house);
        }
        if (!day && !changed) throw APIError.failedPrecondition(`${containerNumber}: this is recorded for a whole shipment (${houses.map((h) => h.jobNumber).join(", ")}), so take it back there`);
        if (!changed) continue;
        const was = [had.day && (had.differs.length ? czDay(had.day) : had.day), ...had.differs.filter(() => had.day).map((d) => `${d.jobNumber}: ${d.day ? czDay(d.day) : "none"}`)].filter(Boolean).join(" · ");
        lines.push({ field: kind, subject: containerNumber, oldValue: was || null, newValue: day || `Taken back: ${reason}` });
      }
      await this.settleTicks(tx, facts, [...touched.values()], kind, actor);
      return lines;
    });
  }

  /** Sets the free time of containers, one for all the shipments in each (D15). */
  async setFreeTime(id: string, actor: Actor, input: BoxFreeTimeInput): Promise<void> {
    const { freeTimeDays, freeTimeFrom, lastFreeDayStated } = input;
    if (freeTimeDays !== null && (!Number.isInteger(freeTimeDays) || freeTimeDays < 0 || freeTimeDays > 365)) throw APIError.invalidArgument("Free days must be a whole number from 0 to 365");
    if (!(FREE_TIME_FROM as readonly string[]).includes(freeTimeFrom)) throw APIError.invalidArgument("Free time counts from discharge or from leaving the terminal");
    if (lastFreeDayStated && !isRealYmd(lastFreeDayStated)) throw APIError.invalidArgument("The last free day must be a day as YYYY-MM-DD");
    const values = { freeTimeDays, freeTimeFrom, lastFreeDay: lastFreeDayStated || null };
    await this.write(id, actor, input.boxes, async (tx, _facts, chosen) => {
      const lines: MasterJobChange[] = [];
      for (const { box, seen } of chosen) {
        const { freeTime, differs } = boxFreeTime(box.rows);
        if (!sameFreeTime(freeTime, seen)) throw APIError.aborted(changedRefusal(box.containerNumber));
        const changed = await this.giveFreeTime(tx, actor.companyID, actor.userID, box.rows, values);
        if (!changed) continue;
        const was = [freeTimeText({ ...freeTime, lastFreeDay: freeTime.lastFreeDayStated || null }), differs.length ? `another on ${differs.join(", ")}` : ""].filter(Boolean).join(" · ");
        lines.push({ field: MASTER_JOB_EVENTS.freeTime, subject: box.containerNumber, oldValue: was || null, newValue: freeTimeText(values) || null });
      }
      return lines;
    });
  }

  /**
   * In the turn that put containers on shipments: what is recorded of a container on the others in it reaches those
   * that have nothing of it yet (`shipmentIds`, held by the turn). What the master job recorded of a container a
   * shipment is no longer in goes off it: it was never that shipment's.
   */
  async shareInTurn(tx: Tx, masterJobId: string, companyId: string, shipmentIds: readonly string[], userId: string): Promise<void> {
    const houses = await countedHouses(masterJobId, companyId, tx);
    const held = new Set(shipmentIds);
    if (!houses.some((h) => held.has(h.id))) return;
    const ids = houses.map((h) => h.id);
    const rows = await containerRepository.listByShipmentIds(ids, companyId, tx);
    const stored = await shipmentTrackingEventRepository.ofKinds(ids, companyId, BOX_KINDS, tx);
    const numbersOf = numbersByHouse(rows);
    const gone = stored.filter((e) => held.has(e.shipmentId) && e.source === "master_job" && e.containerNumber && !numbersOf.get(e.shipmentId)?.includes(e.containerNumber));
    await shipmentTrackingEventRepository.takeOff(gone.map((e) => e.id), companyId, tx);
    for (const e of gone) {
      await shipmentAuditRepository.create({ companyId, shipmentId: e.shipmentId, userId, field: `trackingEvent:${e.kind}`, oldValue: e.occurredOn, newValue: `struck: the shipment is not in ${e.containerNumber}` }, tx);
    }
    const events = stored.filter((e) => !gone.includes(e));
    for (const box of boxesOf(containersFromHouses(rows), houses, rows)) {
      for (const kind of BOX_KINDS) {
        const [recorded] = events
          .filter((e) => e.kind === kind && e.source === "master_job" && e.containerNumber === box.containerNumber && ids.includes(e.shipmentId))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        if (!recorded) continue;
        const without = box.houses.filter((h) => held.has(h.id) && !events.some((e) => e.shipmentId === h.id && e.kind === kind && (!e.containerNumber || e.containerNumber === box.containerNumber)));
        for (const house of without) {
          await shipmentTrackingEventRepository.add(
            { companyId, shipmentId: house.id, kind, containerNumber: box.containerNumber, occurredOn: recorded.occurredOn, source: "master_job", recordedById: recorded.recordedById },
            tx,
          );
        }
        await this.settleTicks(tx, { events, numbersOf }, without, kind, { companyID: companyId, userID: userId });
      }
      const [given, missing] = [box.rows.filter(hasFreeTime), box.rows.filter((r) => !hasFreeTime(r) && held.has(r.shipmentId) && clockApplies(houses.find((h) => h.id === r.shipmentId)!))];
      if (given.length === 0 || missing.length === 0) continue;
      const { freeTime } = boxFreeTime(given);
      await this.giveFreeTime(tx, companyId, userId, missing, { freeTimeDays: freeTime.freeTimeDays, freeTimeFrom: freeTime.freeTimeFrom, lastFreeDay: freeTime.lastFreeDayStated || null });
    }
  }

  /** Writes the free time on the rows that have another, with a line in each shipment's log. Whether any had. */
  private async giveFreeTime(tx: Tx, companyId: string, userId: string, rows: readonly ContainerRecord[], values: Pick<ContainerRecord, "freeTimeDays" | "freeTimeFrom" | "lastFreeDay">): Promise<boolean> {
    let changed = false;
    for (const row of rows) {
      if (row.freeTimeDays === values.freeTimeDays && row.freeTimeFrom === values.freeTimeFrom && (row.lastFreeDay ?? null) === values.lastFreeDay) continue;
      await containerRepository.setFreeTime(row.shipmentId, companyId, [row.id], values, tx);
      const [before, after] = [freeTimeText(row), freeTimeText(values)];
      if (before === after) continue;
      changed = true;
      await shipmentAuditRepository.create(
        { companyId, shipmentId: row.shipmentId, userId, field: "freeTime", oldValue: `${row.containerNumber}: ${before || "none"}`, newValue: `${row.containerNumber}: ${after || "none"} (from the master job)` },
        tx,
      );
    }
    return changed;
  }

  /** A shipment's checklist tick of the milestone is true once each of its containers has it, and goes when that is no longer so. */
  private async settleTicks(tx: Tx, before: Pick<Facts, "events" | "numbersOf">, houses: readonly House[], kind: string, actor: Pick<Actor, "companyID" | "userID">): Promise<void> {
    if (houses.length === 0 || !isBoxKind(kind)) return;
    const after = await shipmentTrackingEventRepository.ofKinds(houses.map((h) => h.id), actor.companyID, [kind], tx);
    for (const house of houses) {
      const numbers = before.numbersOf.get(house.id) ?? [];
      const [had, has] = [everyBoxHas(numbers, before.events, house.id, kind), everyBoxHas(numbers, after, house.id, kind)];
      for (const taskKey of ticksOfEvent(kind, house)) {
        if (has) await shipmentTaskRepository.upsert(house.id, actor.companyID, taskKey, true, actor.userID, tx);
        else if (had) await shipmentTaskRepository.reopen(house.id, actor.companyID, taskKey, tx);
      }
    }
  }

  /** Runs `work` on the chosen containers as they are under the lock of the master job and its shipments, and keeps the lines it answers in the history. */
  private async write<T extends { containerNumber: string }>(
    id: string,
    actor: Actor,
    asked: readonly T[],
    work: (tx: Tx, facts: Facts, chosen: (T & { box: Box })[]) => Promise<MasterJobChange[]>,
  ): Promise<void> {
    if (asked.length === 0) throw APIError.invalidArgument("Choose a container");
    const masterJob = await this.require(id, actor.companyID);
    const houseIds = (await shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID)).map((h) => h.id);
    await masterJobRepository.turn(masterJob.id, actor.companyID, houseIds, async (tx, now) => {
      if (!now) throw APIError.notFound("Master job not found");
      const facts = await this.facts(now, tx);
      if (!facts.import) throw APIError.failedPrecondition("Milestones and free time are kept for the containers of an import by sea or rail");
      const byNumber = new Map(facts.boxes.map((b) => [b.containerNumber, b]));
      const chosen = [...new Map(asked.map((a) => [normalizeContainerNumber(a.containerNumber), a]))].map(([number, a]) => {
        const box = byNumber.get(number);
        if (!box || box.houses.some((h) => !houseIds.includes(h.id))) throw APIError.aborted(changedRefusal(now.mczNumber));
        if (box.houses.length === 0) throw APIError.failedPrecondition(`${number} has no shipment yet: its milestones and free time are kept on the shipments in it`);
        return { ...a, box };
      });
      const refusal = refusalOf(await this.refusedHouses(now, chosen.map((c) => c.box), actor));
      if (refusal) throw APIError.permissionDenied(refusal);
      const lines = await work(tx, facts, chosen);
      await masterJobHistoryRepository.add(tx, { companyId: actor.companyID, masterJobId: now.id, userId: actor.userID }, lines);
    });
  }

  private async facts(masterJob: MasterJobRecord, tx?: Tx): Promise<Facts> {
    const { id, companyId } = masterJob;
    const houses = await countedHouses(id, companyId, tx);
    const ids = houses.map((h) => h.id);
    const rows = await containerRepository.listByShipmentIds(ids, companyId, tx);
    const events = await shipmentTrackingEventRepository.ofKinds(ids, companyId, BOX_KINDS, tx);
    const lines = masterJob.loadType === FULL_LOAD ? containersFromHouses(rows) : await masterJobContainerRepository.listByMasterJobId(id, companyId, tx);
    const mode = { freightMode: masterJobMode(masterJob.freightMode, houses), tradeDirection: masterJob.tradeDirection.trim() || housesDirection(houses) };
    return { masterJob, mode, import: clockApplies(mode) && !isTruckingJob(mode), boxes: boxesOf(lines, houses, rows), events, numbersOf: numbersByHouse(rows) };
  }

  /** The shipments in these containers that keep this person from recording on them (D14): the master job's own people may, and whoever may change every shipment in a container. */
  private async refusedHouses(masterJob: MasterJobRecord, boxes: readonly Box[], actor: Actor): Promise<string[]> {
    if (isDetailsManager(actor.role)) return [];
    const email = await userEmailOf(actor.userID).catch(() => "");
    // A master job that names nobody is no one's own.
    if (!isOpenToPerson(masterJob, "") && isOpenToPerson(masterJob, email)) return [];
    const houses = new Map(boxes.flatMap((b) => b.houses).map((h) => [h.id, h]));
    const refused: string[] = [];
    for (const house of houses.values()) if (!(await shipmentService.mayChangeDetails(house, actor.userID, actor.role, async () => email))) refused.push(house.jobNumber);
    return refused;
  }

  /** The warehouse's containers made from it; null when the Warehouse could not be asked. */
  private async warehouseBoxes(masterJobId: string): Promise<MasterJobWarehouseBox[] | null> {
    try {
      return (await warehouse._internalMasterJobBoxesStanding({ masterJobId })).boxes;
    } catch (err) {
      log.warn(err, "master job: where its containers stand in the warehouse could not be read", { masterJobId });
      return null;
    }
  }

  private async require(id: string, companyId: string): Promise<MasterJobRecord> {
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    return masterJob;
  }
}

export const masterJobTrackedBoxesService = new MasterJobTrackedBoxesService();
