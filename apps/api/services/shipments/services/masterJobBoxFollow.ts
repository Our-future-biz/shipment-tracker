import type { Tx } from "../db/db";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { clockApplies } from "../lib/detentionClock";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { BOX_KINDS, boxFreeTime, everyBoxHas, freeTimeText, hasFreeTime, isBoxKind, type BoxHouse } from "../lib/masterJobBoxes";
import { containersFromHouses } from "../lib/masterJobSync";
import { isTruckingJob, ticksOfEvent } from "../lib/trackingEvents";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { containerRepository } from "../repositories/container.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { ContainerRecord } from "../schemas/container.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import type { ShipmentTrackingEventRecord } from "../schemas/shipmentTrackingEvent.schema";

// What the master job recorded of a container - its milestones, free time and the ticks that come with them - follows the
// container: onto a shipment put in it, off one taken out of it (Council Outlay 17, B1-B3).

export type House = ShipmentRecord & BoxHouse;
export interface Box {
  containerNumber: string;
  type: string;
  houses: House[];
  rows: (ContainerRecord & { jobNumber: string })[];
}
/** The shipments a container's milestones are kept on: not a cancelled one, one that did not sail in it (Short-shipped) or a Trucking job. */
export async function countedHouses(masterJobId: string, companyId: string, tx?: Tx): Promise<ShipmentRecord[]> {
  const [houses, behind] = [await shipmentRepository.findByMasterJobId(masterJobId, companyId, tx), await coLoadingSailingRepository.leftBehindOf(masterJobId, companyId, tx)];
  return houses.filter((h) => !isCancelledStatus(h.status) && !behind.has(h.id) && !isTruckingJob(h)).sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

export function boxesOf(lines: readonly { containerNumber: string; type: string }[], houses: readonly ShipmentRecord[], rows: readonly ContainerRecord[]): Box[] {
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

export const numbersByHouse = (rows: readonly ContainerRecord[]): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const r of rows) if (r.containerNumber) out.set(r.shipmentId, [...(out.get(r.shipmentId) ?? []), r.containerNumber]);
  return out;
};

/** The numbers of the containers each shipment of a write had before it, a corrected number as it is now. */
export type HadContainers = ReadonlyMap<string, readonly string[]>;

/**
 * In the turn that changed which containers these shipments (`had`, held by the turn) are in. One newly in a container
 * gets what the master job recorded of it and has not itself, and its free time; what somebody struck or cleared on one
 * that was in it already stays off. What the master job recorded of a container goes off a shipment no longer in it, or
 * that did not sail in it: it was never that shipment's. `joining`: they are new in all of theirs - put on the master job,
 * or counted in it again.
 */
export async function followBoxesInTurn(tx: Tx, masterJobId: string | null, companyId: string, had: HadContainers, userId: string, joining = false): Promise<void> {
  if (had.size === 0) return;
  const counted = masterJobId ? await countedHouses(masterJobId, companyId, tx) : [];
  const houses = [...counted];
  for (const id of had.keys()) {
    const other = counted.some((h) => h.id === id) ? null : await shipmentRepository.getInTurn(tx, id, companyId);
    if (other) houses.push(other);
  }
  const ids = houses.map((h) => h.id);
  const rows = await containerRepository.listByShipmentIds(ids, companyId, tx);
  const stored = await shipmentTrackingEventRepository.ofKinds(ids, companyId, BOX_KINDS, tx);
  const numbersOf = numbersByHouse(rows);
  const byId = new Map(houses.map((h) => [h.id, h]));
  // Still on the master job and not counted there, though neither cancelled nor Trucking's: left behind (Short-shipped).
  const behind = new Set(houses.filter((h) => masterJobId && h.masterJobId === masterJobId && !counted.includes(h) && !isCancelledStatus(h.status) && !isTruckingJob(h)).map((h) => h.id));
  const gone = stored.filter(
    (e) => had.has(e.shipmentId) && e.source === "master_job" && e.containerNumber && (behind.has(e.shipmentId) || !numbersOf.get(e.shipmentId)?.includes(e.containerNumber)),
  );
  await shipmentTrackingEventRepository.takeOff(gone.map((e) => e.id), companyId, tx);
  for (const e of gone) {
    const why = behind.has(e.shipmentId) ? `it did not sail in ${e.containerNumber}` : `the shipment is not in ${e.containerNumber}`;
    await shipmentAuditRepository.create({ companyId, shipmentId: e.shipmentId, userId, field: `trackingEvent:${e.kind}`, oldValue: e.occurredOn, newValue: `struck: ${why}` }, tx);
  }
  const changed = new Map(BOX_KINDS.map((kind) => [kind as string, new Set(gone.filter((e) => e.kind === kind).map((e) => e.shipmentId))]));
  const events = stored.filter((e) => !gone.includes(e));
  const isNew = (shipmentId: string, number: string) => had.has(shipmentId) && (joining || !had.get(shipmentId)!.includes(number));
  for (const box of boxesOf(containersFromHouses(rows), counted, rows)) {
    const { containerNumber } = box;
    for (const kind of BOX_KINDS) {
      // Also as one that left it in this very write had it: two shipments swapped keep each container's days.
      const [recorded] = stored
        .filter((e) => e.kind === kind && e.source === "master_job" && e.containerNumber === containerNumber)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      if (!recorded) continue;
      for (const house of box.houses) {
        if (!isNew(house.id, containerNumber) || events.some((e) => e.shipmentId === house.id && e.kind === kind && (!e.containerNumber || e.containerNumber === containerNumber))) continue;
        await shipmentTrackingEventRepository.add(
          { companyId, shipmentId: house.id, kind, containerNumber, occurredOn: recorded.occurredOn, source: "master_job", recordedById: recorded.recordedById },
          tx,
        );
        changed.get(kind)!.add(house.id);
      }
    }
    const [given, missing] = [box.rows.filter(hasFreeTime), box.rows.filter((r) => !hasFreeTime(r) && isNew(r.shipmentId, containerNumber) && clockApplies(byId.get(r.shipmentId)!))];
    if (given.length === 0 || missing.length === 0) continue;
    const { freeTime } = boxFreeTime(given);
    await giveFreeTime(tx, companyId, userId, missing, { freeTimeDays: freeTime.freeTimeDays, freeTimeFrom: freeTime.freeTimeFrom, lastFreeDay: freeTime.lastFreeDayStated || null });
  }
  for (const [kind, of] of changed) await settleTicks(tx, { events: stored, numbersOf: had }, numbersOf, [...of].map((id) => byId.get(id)!), kind, { companyID: companyId, userID: userId });
}

/** Writes the free time on the rows that have another, with a line in each shipment's log. Whether any had. */
export async function giveFreeTime(tx: Tx, companyId: string, userId: string, rows: readonly ContainerRecord[], values: Pick<ContainerRecord, "freeTimeDays" | "freeTimeFrom" | "lastFreeDay">): Promise<boolean> {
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

/** What a shipment's ticks were true by: its containers and what was recorded of them. */
interface TickFacts {
  events: readonly ShipmentTrackingEventRecord[];
  numbersOf: HadContainers;
}

/** A shipment's checklist tick of the milestone is true once each of its containers has it, and goes when that is no longer so. */
export async function settleTicks(tx: Tx, before: TickFacts, numbersNow: HadContainers, houses: readonly ShipmentRecord[], kind: string, actor: { companyID: string; userID: string }): Promise<void> {
  if (houses.length === 0 || !isBoxKind(kind)) return;
  const after = await shipmentTrackingEventRepository.ofKinds(houses.map((h) => h.id), actor.companyID, [kind], tx);
  for (const house of houses) {
    const [had, has] = [everyBoxHas(before.numbersOf.get(house.id) ?? [], before.events, house.id, kind), everyBoxHas(numbersNow.get(house.id) ?? [], after, house.id, kind)];
    for (const taskKey of ticksOfEvent(kind, house)) {
      if (has) await shipmentTaskRepository.upsert(house.id, actor.companyID, taskKey, true, actor.userID, tx);
      else if (had) await shipmentTaskRepository.reopen(house.id, actor.companyID, taskKey, tx);
    }
  }
}
