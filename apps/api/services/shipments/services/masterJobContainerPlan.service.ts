import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import type { Tx } from "../db/db";
import type { MasterJobContainerPlan, PlannedContainer, PlannedContainerInput } from "../interfaces/interfaces";
import { isValidContainerNumber, normalizeContainerNumber } from "../lib/cargoProjection";
import { fillFromPlan, planChanges, planProblem, samePlan } from "../lib/containerPlan";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { changedRefusal } from "../lib/writtenValues";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { masterJobPlannedContainerRepository as planRepository } from "../repositories/masterJobPlannedContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { MasterJobPlannedContainerRecord } from "../schemas/masterJobPlannedContainer.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { masterJobService } from "./masterJob.service";
import { masterJobEditRefusal } from "./masterJobEditRefusal";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

/** A planned container as it is shown: one that left the master job is no shipment of it any more. */
const rowOf = (r: MasterJobPlannedContainerRecord, on: ReadonlySet<string>): PlannedContainer => ({
  id: r.id,
  containerNumber: r.containerNumber,
  type: r.type,
  shipmentIds: r.shipmentIds.filter((id) => on.has(id)),
  emptyPickup: r.emptyPickup,
  loadingDay: r.loadingDay,
  gateIn: r.gateIn,
  tareKg: r.tareKg,
  vgmKg: r.vgmKg,
});

const idsOf = (houses: readonly ShipmentRecord[]) => new Set(houses.map((h) => h.id));

// The containers of a master job before they have a number: the pick-up of the empty, the loading day, tare, VGM and
// gate-in of each (Council Outlay 17, E5). The days are the person's own: the app guesses none and sets nothing by them.
class MasterJobContainerPlanService {
  async get(id: string, actor: Actor): Promise<MasterJobContainerPlan> {
    const { masterJob, containers } = await masterJobService.get(id, actor.companyID);
    const [rows, houses, refusal] = await Promise.all([
      planRepository.list(masterJob.id, actor.companyID),
      shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID),
      masterJobEditRefusal(masterJob.id, actor.companyID, actor),
    ]);
    const known = new Set(containers.map((c) => normalizeContainerNumber(c.containerNumber)));
    const on = idsOf(houses);
    return { rows: rows.map((r) => rowOf(r, on)), missing: rows.flatMap((r) => (r.containerNumber && !known.has(r.containerNumber) ? [r.containerNumber] : [])), refusal };
  }

  /** Saves the whole plan, `expected` being the one the page started from. A container's number is given by giveNumber only. */
  async save(id: string, actor: Actor, sent: readonly PlannedContainerInput[], expected: readonly PlannedContainer[]): Promise<void> {
    const problem = planProblem(sent);
    if (problem) throw APIError.invalidArgument(problem);
    await this.write(id, actor, async (tx, now, houses, masterJobId) => {
      const on = idsOf(houses);
      const was = now.map((r) => rowOf(r, on));
      if (!samePlan(expected.map((r) => ({ ...r, shipmentIds: r.shipmentIds.filter((s) => on.has(s)) })), was) || sent.some((r) => r.id && !was.some((w) => w.id === r.id))) {
        throw APIError.aborted("The container plan was changed meanwhile, so nothing was saved: look at it again and save again");
      }
      const rows = sent.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        type: r.type.trim(),
        shipmentIds: [...new Set(r.shipmentIds)].filter((s) => on.has(s)),
        emptyPickup: r.emptyPickup,
        loadingDay: r.loadingDay,
        gateIn: r.gateIn,
        tareKg: r.tareKg,
        vgmKg: r.vgmKg,
      }));
      await planRepository.replace(tx, masterJobId, actor.companyID, rows);
      const after = (await planRepository.list(masterJobId, actor.companyID, tx)).map((r) => rowOf(r, on));
      const jobNumbers = new Map(houses.map((h) => [h.id, h.jobNumber]));
      await masterJobHistoryRepository.add(tx, { companyId: actor.companyID, masterJobId, userId: actor.userID }, planChanges(was, after, jobNumbers));
    });
  }

  /**
   * A planned container gets its number: it becomes one of the master job's containers with its type and shipments, as if
   * typed in Container Details, and keeps its days and weights here. One that is there already gets only what it has blank;
   * answers what was not written there (fillFromPlan). In two writes, the containers' first: sent again after the second
   * failed, it finds the container there and only writes the number.
   */
  async giveNumber(id: string, actor: Actor, rowId: string, number: string, seal: string): Promise<string[]> {
    const containerNumber = normalizeContainerNumber(number);
    if (!containerNumber || !isValidContainerNumber(number)) throw APIError.invalidArgument(`Container number "${number}" must be 4 letters followed by 7 digits (e.g. MSKU1234565)`);
    const { masterJob, containers } = await masterJobService.get(id, actor.companyID);
    const plan = await planRepository.list(masterJob.id, actor.companyID);
    const row = this.judged(plan, rowId, containerNumber, new Set(containers.map((c) => normalizeContainerNumber(c.containerNumber))));
    const refusal = await masterJobEditRefusal(masterJob.id, actor.companyID, actor);
    if (refusal) throw APIError.permissionDenied(refusal);
    const jobNumbers = new Map((await shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID)).map((h) => [h.id, h.jobNumber]));
    const typed = { containerNumber, sealNumber: seal.trim(), type: row.type, shipmentIds: row.shipmentIds.filter((s) => jobNumbers.has(s)) };
    const there = containers.find((c) => normalizeContainerNumber(c.containerNumber) === containerNumber);
    const { line, notWritten } = there ? fillFromPlan(there, typed, jobNumbers) : { line: typed, notWritten: [] };
    if (line) await masterJobService.setContainers(masterJob.id, actor.companyID, there ? containers.map((c) => (c === there ? line : c)) : [...containers, line], actor.userID, actor, containers);
    await this.write(id, actor, async (tx, now, _houses, masterJobId) => {
      // Another number than the one judged above was given to it meanwhile.
      const current = this.judged(now, rowId, containerNumber, new Set(now.flatMap((r) => (r.containerNumber !== row.containerNumber ? [r.containerNumber] : []))));
      if (current.containerNumber === containerNumber) return;
      await planRepository.setNumber(tx, rowId, masterJobId, actor.companyID, containerNumber);
      const place = now.findIndex((r) => r.id === rowId) + 1;
      await masterJobHistoryRepository.add(tx, { companyId: actor.companyID, masterJobId, userId: actor.userID }, [
        { field: MASTER_JOB_EVENTS.containerPlan, subject: `no. ${place}`, oldValue: current.containerNumber || "no number yet", newValue: `number ${containerNumber}` },
      ]);
    });
    return notWritten;
  }

  /**
   * Tare, VGM and loading day of containers the master job has already, as a handling agent gave them (coLoadingAgentBox.service
   * copy). `rowId`: the planned container this is, which gets the number where it has none; null adds the container to the plan.
   */
  async takeBoxes(id: string, actor: Actor, boxes: readonly { rowId: string | null; containerNumber: string; type: string; loadingDay?: string; tareKg?: number; vgmKg?: number }[]): Promise<void> {
    await this.write(id, actor, async (tx, now, houses, masterJobId) => {
      const on = idsOf(houses);
      const was = now.map((r) => rowOf(r, on));
      const rows = now.map((r) => ({ ...rowOf(r, on) }));
      const added: PlannedContainerInput[] = [];
      const numbers = new Map<string, string>();
      for (const box of boxes) {
        const values = { ...(box.loadingDay !== undefined && { loadingDay: box.loadingDay }), ...(box.tareKg !== undefined && { tareKg: box.tareKg }), ...(box.vgmKg !== undefined && { vgmKg: box.vgmKg }) };
        const row = rows.find((r) => r.containerNumber === box.containerNumber) ?? rows.find((r) => r.id === box.rowId && !r.containerNumber);
        if (!row) {
          added.push({ type: box.type, shipmentIds: [], emptyPickup: null, loadingDay: null, gateIn: null, tareKg: null, vgmKg: null, ...values });
          numbers.set(`new ${added.length - 1}`, box.containerNumber);
          continue;
        }
        Object.assign(row, values);
        if (!row.containerNumber) numbers.set(row.id, box.containerNumber);
      }
      const problem = planProblem([...rows, ...added]);
      if (problem) throw APIError.invalidArgument(problem);
      await planRepository.replace(tx, masterJobId, actor.companyID, [...rows.map(({ containerNumber: _number, ...r }) => r), ...added]);
      const written = await planRepository.list(masterJobId, actor.companyID, tx);
      for (const [key, number] of numbers) {
        const row = key.startsWith("new ") ? written[rows.length + Number(key.slice(4))] : written.find((r) => r.id === key);
        if (row) await planRepository.setNumber(tx, row.id, masterJobId, actor.companyID, number);
      }
      const after = (await planRepository.list(masterJobId, actor.companyID, tx)).map((r) => rowOf(r, on));
      await masterJobHistoryRepository.add(tx, { companyId: actor.companyID, masterJobId, userId: actor.userID }, planChanges(was, after, new Map(houses.map((h) => [h.id, h.jobNumber]))));
    });
  }

  /** The row the number is for; refused when it is gone, has another number of a container still there, or the number is another row's. */
  private judged(plan: readonly MasterJobPlannedContainerRecord[], rowId: string, containerNumber: string, there: ReadonlySet<string>): MasterJobPlannedContainerRecord {
    const row = plan.find((r) => r.id === rowId);
    if (!row) throw APIError.notFound("This container is not in the plan any more");
    if (plan.some((r) => r.id !== rowId && r.containerNumber === containerNumber)) throw APIError.failedPrecondition(`${containerNumber} is another container of the plan already`);
    if (row.containerNumber && row.containerNumber !== containerNumber && there.has(row.containerNumber)) {
      throw APIError.failedPrecondition(`This container has the number ${row.containerNumber} already: correct it in Container Details`);
    }
    return row;
  }

  /** Runs `work` on the plan as it is, the master job held. Whoever may change all of its shipments may change it (D21). */
  private async write(id: string, actor: Actor, work: (tx: Tx, now: MasterJobPlannedContainerRecord[], houses: ShipmentRecord[], masterJobId: string) => Promise<void>): Promise<void> {
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, actor.companyID) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    const refusal = await masterJobEditRefusal(masterJob.id, actor.companyID, actor);
    if (refusal) throw APIError.permissionDenied(refusal);
    const held = idsOf(await shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID));
    await masterJobRepository.turn(masterJob.id, actor.companyID, [...held], async (tx, now) => {
      if (!now) throw APIError.notFound("Master job not found");
      const houses = await shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID, tx);
      if (houses.some((h) => !held.has(h.id))) throw APIError.aborted(changedRefusal(masterJob.mczNumber));
      await work(tx, await planRepository.list(masterJob.id, actor.companyID, tx), houses, masterJob.id);
    });
  }
}

export const masterJobContainerPlanService = new MasterJobContainerPlanService();
