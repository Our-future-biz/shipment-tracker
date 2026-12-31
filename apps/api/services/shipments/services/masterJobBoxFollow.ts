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

/** The numbers of the containers each shipment of a write had before it. */
export type HadContainers = ReadonlyMap<string, readonly string[]>;

/** What was recorded of the containers of a write's shipments, as it stood before the write. */
export interface RecordedOfBoxes {
  /** The number each event named: the write corrects it with the container's. */
  numbers: ReadonlyMap<string, string>;
  rows: readonly ContainerRecord[];
  /** The numbers its master job listed; null on a Full Load, whose containers are its shipments' own. */
  listed: ReadonlySet<string> | null;
}

const NOTHING_RECORDED: RecordedOfBoxes = { numbers: new Map(), rows: [], listed: null };

/** `list`: the master job's own list of containers before the write; null on a Full Load. */
export async function recordedOfBoxes(tx: Tx, shipmentIds: readonly string[], companyId: string, list: readonly { containerNumber: string }[] | null): Promise<RecordedOfBoxes> {
  const events = await shipmentTrackingEventRepository.ofKinds(shipmentIds, companyId, BOX_KINDS, tx);
  return {
    numbers: new Map(events.map((e) => [e.id, e.containerNumber])),
    rows: await containerRepository.listByShipmentIds([...shipmentIds], companyId, tx),
    listed: list && new Set(list.map((c) => normalizeContainerNumber(c.containerNumber))),
  };
}

/**
 * In the turn that changed which containers these shipments (`hadNumbers`, held by the turn) are in. One newly in a container
 * gets what the master job recorded of it and has not itself, and its free time; what somebody struck or cleared on one
 * that was in it already stays off. What the master job recorded of a container goes off a shipment no longer in it, or
 * that did not sail in it: it was never that shipment's. `joining`: they are new in all of theirs - put on the master job,
 * or counted in it again. `corrected`: the numbers the write corrected on them, old to new: the same container still, unless
 * there was one of the new number already - then it is that one, and what was recorded under the old number goes. `was`:
 * what was recorded before the write, for one that changes containers.
 */
export async function followBoxesInTurn(
  tx: Tx,
  masterJobId: string | null,
  companyId: string,
  hadNumbers: HadContainers,
  userId: string,
  { joining = false, corrected = new Map(), was = NOTHING_RECORDED }: { joining?: boolean; corrected?: ReadonlyMap<string, string>; was?: RecordedOfBoxes } = {},
): Promise<void> {
  if (hadNumbers.size === 0) return;
  // A container without a number yet has no milestones, and no part in a tick (numbersByHouse).
  const before = new Map([...hadNumbers].map(([id, numbers]) => [id, numbers.filter(Boolean)]));
  const counted = masterJobId ? await countedHouses(masterJobId, companyId, tx) : [];
  const houses = [...counted];
  for (const id of before.keys()) {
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
  // A row the write left as it was, though the master job corrected its number: the shipment's own, not given to it there.
  // Not when another container has that number now: the shipment is in that one.
  const correctedTo = new Set(corrected.values());
  const stays = (id: string, number: string) =>
    !correctedTo.has(number) && was.rows.some((r) => r.shipmentId === id && r.containerNumber === number && rows.some((now) => now.id === r.id && now.containerNumber === number));
  const correctionOf = (id: string, number: string) => (before.has(id) && !stays(id, number) ? corrected.get(number) : undefined);
  const had = new Map([...before].map(([id, numbers]) => [id, numbers.map((n) => correctionOf(id, normalizeContainerNumber(n)) ?? n)]));
  // A shipment of this write whose own number was corrected away is in it no more; one the write does not change was in what it is in.
  const keptIt = (id: string, number: string) => (before.has(id) ? !correctionOf(id, number) && before.get(id)!.includes(number) : !!numbersOf.get(id)?.includes(number));
  // A number the master job did not list was typed on a shipment before it was corrected there: the same container.
  const stands = (number: string) => (!was.listed || was.listed.has(number)) && counted.some((h) => keptIt(h.id, number));
  // Numbers that changed places while a shipment beside is in one of them: each container stands under its own.
  const swapStands = (number: string) => {
    const round = [number];
    for (let next = corrected.get(number); next && !round.includes(next); next = corrected.get(next)) round.push(next);
    return corrected.get(round.at(-1)!) === number && round.some(stands);
  };
  const stoodAlready = (number: string) => stands(number) || swapStands(number);
  const swappedIn = (id: string, number: string) => !!before.get(id)?.includes(number) && swapStands(number);
  const wasInIt = (id: string, number: string) => keptIt(id, number) || swappedIn(id, number);
  const numberBefore = (e: ShipmentTrackingEventRecord) => was.numbers.get(e.id) ?? e.containerNumber;
  // The number its container has now: also one the write took off the shipment and corrected at once, whose events it left as they were.
  const numberNow = (e: ShipmentTrackingEventRecord) => (numberBefore(e) === e.containerNumber && correctionOf(e.shipmentId, e.containerNumber)) || e.containerNumber;
  const ofAnother = (e: ShipmentTrackingEventRecord) => numberBefore(e) !== e.containerNumber && (wasInIt(e.shipmentId, e.containerNumber) || stoodAlready(e.containerNumber));
  const gone = stored.filter(
    (e) => had.has(e.shipmentId) && e.source === "master_job" && e.containerNumber && (behind.has(e.shipmentId) || !numbersOf.get(e.shipmentId)?.includes(numberNow(e)) || ofAnother(e)),
  );
  await shipmentTrackingEventRepository.takeOff(gone.map((e) => e.id), companyId, tx);
  for (const e of gone) {
    const why = behind.has(e.shipmentId)
      ? `it did not sail in ${e.containerNumber}`
      : ofAnother(e)
        ? `it was recorded of ${numberBefore(e)}, and the container is ${e.containerNumber}`
        : `the shipment is not in ${numberNow(e)}`;
    await shipmentAuditRepository.create({ companyId, shipmentId: e.shipmentId, userId, field: `trackingEvent:${e.kind}`, oldValue: e.occurredOn, newValue: `struck: ${why}` }, tx);
  }
  const changed = new Map(BOX_KINDS.map((kind) => [kind as string, new Set(gone.filter((e) => e.kind === kind).map((e) => e.shipmentId))]));
  const events = stored.filter((e) => !gone.includes(e));
  const correctedInto = (shipmentId: string, number: string) => !!before.get(shipmentId)?.some((n) => correctionOf(shipmentId, normalizeContainerNumber(n)) === number);
  const cameInto = (shipmentId: string, number: string) => correctedInto(shipmentId, number) && !wasInIt(shipmentId, number) && stoodAlready(number);
  const isNew = (shipmentId: string, number: string) => had.has(shipmentId) && (joining || !had.get(shipmentId)!.includes(number) || cameInto(shipmentId, number));
  // Its row stayed and is of another container now, so the free time on it is the former one's.
  const formerFreeTime = (shipmentId: string, number: string) =>
    (correctedInto(shipmentId, number) && (wasInIt(shipmentId, number) || stoodAlready(number))) ||
    (!!correctionOf(shipmentId, number) && !!before.get(shipmentId)?.includes(number) && !had.get(shipmentId)!.includes(number));
  for (const box of boxesOf(containersFromHouses(rows), counted, rows)) {
    const { containerNumber } = box;
    for (const kind of BOX_KINDS) {
      // Also as one that left it in this very write had it: two shipments swapped keep each container's days.
      const ofIt = stored
        .filter((e) => e.kind === kind && e.source === "master_job" && (stoodAlready(containerNumber) ? numberBefore(e) : numberNow(e)) === containerNumber)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      for (const house of box.houses) {
        const recorded = isNew(house.id, containerNumber) ? ofIt[0] : swappedIn(house.id, containerNumber) ? ofIt.find((e) => e.shipmentId === house.id) : undefined;
        if (!recorded || events.some((e) => e.shipmentId === house.id && e.kind === kind && (!e.containerNumber || e.containerNumber === containerNumber))) continue;
        await shipmentTrackingEventRepository.add(
          { companyId, shipmentId: house.id, kind, containerNumber, occurredOn: recorded.occurredOn, source: "master_job", recordedById: recorded.recordedById },
          tx,
        );
        changed.get(kind)!.add(house.id);
      }
    }
    // The container's rows as they were, for one whose own went off its shipment in this very write.
    const wereIt = was.rows
      .filter((r) => counted.some((h) => h.id === r.shipmentId))
      .filter((r) => (stoodAlready(containerNumber) || wasInIt(r.shipmentId, containerNumber) ? r.containerNumber : (correctionOf(r.shipmentId, r.containerNumber) ?? r.containerNumber)) === containerNumber)
      .map((r) => ({ ...r, jobNumber: byId.get(r.shipmentId)?.jobNumber ?? "" }));
    const others = box.rows.filter((r) => hasFreeTime(r) && !formerFreeTime(r.shipmentId, containerNumber));
    for (const row of box.rows) {
      const former = formerFreeTime(row.shipmentId, containerNumber);
      if (!clockApplies(byId.get(row.shipmentId)!) || !(former || (!hasFreeTime(row) && isNew(row.shipmentId, containerNumber)))) continue;
      // What it had there itself comes first. With none known of the container, what the row has stays: somebody may have typed it.
      const own = former ? wereIt.filter((r) => r.shipmentId === row.shipmentId) : [];
      const given = [own, others, wereIt].map((of) => of.filter(hasFreeTime)).find((of) => of.length > 0);
      if (!given) continue;
      const { freeTime } = boxFreeTime(given);
      await giveFreeTime(tx, companyId, userId, [row], { freeTimeDays: freeTime.freeTimeDays, freeTimeFrom: freeTime.freeTimeFrom, lastFreeDay: freeTime.lastFreeDayStated || null });
    }
  }
  const eventsBefore = stored.map((e) => ({ ...e, containerNumber: numberBefore(e) }));
  const [factsBefore, actor] = [{ events: eventsBefore, numbersOf: before }, { companyID: companyId, userID: userId }];
  // One newly in a container that has no milestone yet: its tick was of the containers it had before.
  const newlyIn = [...had.keys()].filter((id) => byId.has(id) && numbersOf.get(id)?.some((n) => isNew(id, n)));
  for (const [kind, of] of changed) {
    await settleTicks(tx, factsBefore, numbersOf, [...of].map((id) => byId.get(id)!), kind, actor);
    await settleTicks(tx, factsBefore, numbersOf, newlyIn.filter((id) => !of.has(id)).map((id) => byId.get(id)!), kind, actor, { onlyReopen: true });
  }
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

/**
 * A shipment's checklist tick of the milestone is true once each of its containers has it, and goes when that is no longer
 * so. `onlyReopen`: nothing was recorded of it, so no tick is set - one taken back by hand stays so.
 */
export async function settleTicks(tx: Tx, before: TickFacts, numbersNow: HadContainers, houses: readonly ShipmentRecord[], kind: string, actor: { companyID: string; userID: string }, { onlyReopen = false } = {}): Promise<void> {
  if (houses.length === 0 || !isBoxKind(kind)) return;
  const after = await shipmentTrackingEventRepository.ofKinds(houses.map((h) => h.id), actor.companyID, [kind], tx);
  for (const house of houses) {
    const [had, has] = [everyBoxHas(before.numbersOf.get(house.id) ?? [], before.events, house.id, kind), everyBoxHas(numbersNow.get(house.id) ?? [], after, house.id, kind)];
    for (const taskKey of ticksOfEvent(kind, house)) {
      if (has && !onlyReopen) await shipmentTaskRepository.upsert(house.id, actor.companyID, taskKey, true, actor.userID, tx);
      else if (had && !has) await shipmentTaskRepository.reopen(house.id, actor.companyID, taskKey, tx);
    }
  }
}
