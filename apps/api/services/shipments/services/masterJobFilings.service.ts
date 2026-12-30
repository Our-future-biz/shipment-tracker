import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { Tx } from "../db/db";
import type { MasterJobFilings } from "../interfaces/interfaces";
import { opsDay } from "../lib/managersCockpit";
import { FILING_NAMES, isFilingKey, masterJobFilings, taskOfFiling } from "../lib/masterJobFilings";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { czDay } from "../lib/trackingEvents";
import { userNameOf } from "../lib/userName";
import { changedRefusal } from "../lib/writtenValues";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobFilingRepository } from "../repositories/masterJobFiling.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { warehouseVgmOf } from "./coLoadingWarehouseFacts";
import { companyHolidays } from "./companyHolidays";
import { masterJobEditRefusal } from "./masterJobEditRefusal";
import { asItGoes } from "./masterJobState.service";
import { countedHouses } from "./masterJobBoxFollow";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

const dayAt = async (companyId: string, now: Date) => opsDay(now, (await companyHolidays(companyId, businessDay(now))) ?? []);

/** Whether a tick set at `at` can be the mark's own: one a person set after it is theirs. */
const isTickOf = (mark: { createdAt: Date }, at: Date | null | undefined): boolean => !!at && at <= mark.createdAt;

// The filings of a master job marked as sent, once for every shipment in its box (Council Outlay 17, E1). The app files
// nothing: it keeps somebody's word, ticks the shipments' checklists and quiets their alerts. A shipment's own statuses
// stay as they are: Shipping Instructions "Confirmed" is the customer's word to us, not ours to the carrier (D20).
class MasterJobFilingsService {
  async get(id: string, actor: Actor, now = new Date()): Promise<MasterJobFilings> {
    const masterJob = await this.require(id, actor.companyID);
    const [all, houses, sent, day, refusal] = await Promise.all([
      shipmentRepository.findByMasterJobId(masterJob.id, actor.companyID),
      countedHouses(masterJob.id, actor.companyID),
      masterJobFilingRepository.list(actor.companyID, [masterJob.id]),
      dayAt(actor.companyID, now),
      masterJobEditRefusal(masterJob.id, actor.companyID, actor),
    ]);
    const numbers = new Map(all.map((h) => [h.id, h.jobNumber]));
    const filings = masterJobFilings(asItGoes(masterJob, houses), houses, sent, day, (houseId) => numbers.get(houseId) ?? "");
    const { boxes } = filings.some((f) => f.filing === "vgmClosing") ? await warehouseVgmOf(masterJob.id) : { boxes: [] };
    return { filings, refusal, warehouseVgm: boxes.length > 0 ? { sent: boxes.filter((b) => b.vgmSent && !b.sentDiffers).length, of: boxes.length } : null };
  }

  /** Marks a filing as sent for the shipments in the box now. One that stands already stays as it was marked. */
  async markSent(id: string, actor: Actor, filing: string, now = new Date()): Promise<void> {
    if (!isFilingKey(filing)) throw APIError.invalidArgument(`"${filing}" is no filing of a master job`);
    const name = FILING_NAMES[filing];
    const day = await dayAt(actor.companyID, now);
    const sentByName = await userNameOf(actor.userID);
    await this.write(id, actor, async (tx, masterJob, houses) => {
      const { companyId } = masterJob;
      const before = (await masterJobFilingRepository.list(companyId, [masterJob.id], tx)).filter((f) => f.filing === filing);
      const row = masterJobFilings(asItGoes(masterJob, houses), houses, before, day).find((f) => f.filing === filing);
      if (!row) throw APIError.failedPrecondition(`${masterJob.mczNumber} has no ${name} to send: give it the deadline first`);
      if (row.state === "sent") return;
      const tasks = houses.flatMap((h) => {
        const taskKey = taskOfFiling(filing, h);
        return taskKey ? [{ house: h, taskKey }] : [];
      });
      const ticked = tasks.length > 0 ? await shipmentTaskRepository.tickedAmong(tasks.map((t) => t.house.id), companyId, tasks[0]!.taskKey, tx) : new Map<string, Date | null>();
      const toTick = tasks.filter((t) => !ticked.has(t.house.id));
      for (const { house, taskKey } of toTick) {
        await shipmentTaskRepository.upsert(house.id, companyId, taskKey, true, actor.userID, tx, now);
        await shipmentAuditRepository.create({ companyId, shipmentId: house.id, userId: actor.userID, field: `task:${taskKey}`, oldValue: null, newValue: `ticked: ${name} marked as sent on ${masterJob.mczNumber}` }, tx);
      }
      await masterJobFilingRepository.put(tx, {
        companyId,
        masterJobId: masterJob.id,
        filing,
        dueDate: row.date,
        dueTime: row.time,
        vessel: masterJob.vessel,
        voyage: masterJob.voyage,
        shipmentIds: houses.map((h) => h.id),
        // Sent again, it answers for the ticks of the time before too, but for one a person took back and set again.
        tickedIds: [...new Set([...before.flatMap((f) => f.tickedIds.filter((h) => !ticked.has(h) || isTickOf(f, ticked.get(h)))), ...toTick.map((t) => t.house.id)])],
        sentById: actor.userID,
        sentByName,
        createdAt: now,
      });
      const newValue = [row.state === "again" ? "Marked as sent again" : "Marked as sent", row.date && `deadline ${czDay(row.date)}${row.time ? ` ${row.time}` : ""}`, `${houses.length} ${houses.length === 1 ? "shipment" : "shipments"}`].filter(Boolean).join(" · ");
      await masterJobHistoryRepository.add(tx, { companyId, masterJobId: masterJob.id, userId: actor.userID }, [{ field: MASTER_JOB_EVENTS.filing, subject: name, oldValue: null, newValue }]);
    });
  }

  /** Takes a mark back (`markId`: the one the page showed), with the ticks it made on the shipments that are still on the master job. */
  async takeBack(id: string, actor: Actor, filing: string, markId: string): Promise<void> {
    if (!isFilingKey(filing)) throw APIError.invalidArgument(`"${filing}" is no filing of a master job`);
    const name = FILING_NAMES[filing];
    await this.write(id, actor, async (tx, masterJob) => {
      const { companyId } = masterJob;
      const [mark] = (await masterJobFilingRepository.list(companyId, [masterJob.id], tx)).filter((f) => f.filing === filing);
      if (mark?.id !== markId) throw APIError.aborted(changedRefusal(masterJob.mczNumber));
      for (const house of await shipmentRepository.findByMasterJobId(masterJob.id, companyId, tx)) {
        const taskKey = mark.tickedIds.includes(house.id) ? taskOfFiling(filing, { ...house, vgm: "", ams: "pending" }) : null;
        if (!taskKey || !isTickOf(mark, (await shipmentTaskRepository.tickedAmong([house.id], companyId, taskKey, tx)).get(house.id)) || !(await shipmentTaskRepository.reopen(house.id, companyId, taskKey, tx))) continue;
        await shipmentAuditRepository.create({ companyId, shipmentId: house.id, userId: actor.userID, field: `task:${taskKey}`, oldValue: "ticked", newValue: `taken back: ${name} not sent on ${masterJob.mczNumber}` }, tx);
      }
      await masterJobFilingRepository.takeOff(tx, companyId, masterJob.id, filing);
      await masterJobHistoryRepository.add(tx, { companyId, masterJobId: masterJob.id, userId: actor.userID }, [
        { field: MASTER_JOB_EVENTS.filing, subject: name, oldValue: `Marked as sent ${czDay(businessDay(mark.createdAt))}${mark.sentByName ? ` by ${mark.sentByName}` : ""}`, newValue: "Taken back" },
      ]);
    });
  }

  /** Runs `work` on the master job and the shipments in its box, held as they are. Whoever may change all of its shipments may mark them (D21). */
  private async write(id: string, actor: Actor, work: (tx: Tx, masterJob: MasterJobRecord, houses: ShipmentRecord[]) => Promise<void>): Promise<void> {
    const { id: masterJobId, companyId, mczNumber } = await this.require(id, actor.companyID);
    const refusal = await masterJobEditRefusal(masterJobId, companyId, actor);
    if (refusal) throw APIError.permissionDenied(refusal);
    const held = new Set((await shipmentRepository.findByMasterJobId(masterJobId, companyId)).map((h) => h.id));
    await masterJobRepository.turn(masterJobId, companyId, [...held], async (tx, now) => {
      if (!now) throw APIError.notFound("Master job not found");
      const houses = await countedHouses(masterJobId, companyId, tx);
      if (houses.some((h) => !held.has(h.id))) throw APIError.aborted(changedRefusal(mczNumber));
      await work(tx, now, houses);
    });
  }

  private async require(id: string, companyId: string): Promise<MasterJobRecord> {
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    return masterJob;
  }
}

export const masterJobFilingsService = new MasterJobFilingsService();
