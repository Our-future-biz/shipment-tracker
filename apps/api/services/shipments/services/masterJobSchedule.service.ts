import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { businessDay } from "../../../lib/businessDate";
import { seaPortText } from "../../../lib/geo/carrierPorts";
import { assertMaxChars } from "../../../lib/textLength";
import { isUuid } from "../../../lib/uuid";
import type { MasterJobOnVessel, MasterJobScheduleSaved } from "../interfaces/interfaces";
import { sailingWeek } from "../lib/coLoadingSailing";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { TRACKING_KINDS } from "../lib/trackingEvents";
import { changedRefusal } from "../lib/writtenValues";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import { commentService } from "./comment.service";
import { masterJobService } from "./masterJob.service";
import { countedHouses } from "./masterJobBoxFollow";

/** What a new schedule may set, each as "YYYY-MM-DD" (a time "HH:MM"), "" to clear it. */
export const SCHEDULE_FIELDS = [
  "vessel",
  "voyage",
  "estimatedDeparture",
  "estimatedArrival",
  "etaWarehouse",
  "closingDate",
  "closingTime",
  "vgmClosing",
  "vgmClosingTime",
  "siClosing",
  "siClosingTime",
  "amsDeadline",
  "amsDeadlineTime",
  "isfDeadline",
  "isfDeadlineTime",
] as const;
export type ScheduleFields = Partial<Record<(typeof SCHEDULE_FIELDS)[number], string>>;

export const SCHEDULE_REASON_MAX = 500;

export interface NewSchedule {
  fields: ScheduleFields;
  /** The values the page showed of the fields sent: another one by now refuses the save. */
  expected?: Record<string, string>;
  reason?: string;
  /** The cargo goes with a later sailing: kept as "Rolled" on every shipment that is to sail (countedHouses). */
  rolled?: boolean;
}

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

// A carrier's new schedule of a master job (Council Outlay 17, B5): vessel, voyage, dates and closings with one reason in
// one save, "Rolled" on every shipment, and the other master jobs that sail on the same vessel.
class MasterJobScheduleService {
  async save(id: string, actor: Actor, { fields, expected, reason = "", rolled = false }: NewSchedule, now = new Date()): Promise<MasterJobScheduleSaved> {
    const companyId = actor.companyID;
    const masterJob = await this.require(id, companyId);
    const sent = Object.fromEntries(SCHEDULE_FIELDS.flatMap((key) => (fields[key] === undefined ? [] : [[key, fields[key]]]))) as ScheduleFields;
    if (Object.keys(sent).length === 0) throw APIError.invalidArgument("Change the vessel, a date or a closing first");
    const why = reason.trim();
    assertMaxChars(why, SCHEDULE_REASON_MAX, "The reason");
    if (rolled && !why) throw APIError.invalidArgument("Rolled needs a reason");
    if (rolled && masterJob.actualDeparture) throw APIError.failedPrecondition(`${masterJob.mczNumber} has an ATD already, so it can't be rolled`);
    // The dates alone are held to the shipments they are written on. Rolled is said of the whole master job, so it is for
    // who may change all of its shipments (D21), also one it is not kept on (cancelled, short-shipped, a Trucking job).
    if (rolled) await masterJobService.assertMayChangeEveryHouse(masterJob.id, companyId, actor);
    const occurredOn = businessDay(now);
    let told: Awaited<ReturnType<typeof countedHouses>> = [];
    let changed = false;
    await masterJobService.update(masterJob.id, companyId, sent, actor.userID, actor, {
      expected,
      alsoWrite: async (tx) => {
        changed = true;
        if (why) {
          const line = { field: MASTER_JOB_EVENTS.schedule, oldValue: null, newValue: rolled ? `${TRACKING_KINDS.rolled.label}: ${why}` : why };
          await masterJobHistoryRepository.add(tx, { companyId, masterJobId: masterJob.id, userId: actor.userID }, [line]);
        }
        if (!rolled) return;
        const houses = await countedHouses(masterJob.id, companyId, tx);
        // It left meanwhile: the save itself is worked out anew then, and this is asked under the lock.
        const live = await masterJobRepository.lockLive(tx, masterJob.id, companyId);
        if (live?.actualDeparture) throw APIError.aborted(changedRefusal(masterJob.mczNumber));
        for (const house of houses) {
          await shipmentTrackingEventRepository.add({ companyId, shipmentId: house.id, kind: "rolled", occurredOn, note: why, source: "user", recordedById: actor.userID }, tx);
        }
        told = houses;
      },
    });
    // In each shipment's chat, as one recorded there is. A chat that can't be written must not lose the save.
    for (const house of told) {
      await commentService
        .postExceptionNotice(house, companyId, actor.userID, { label: TRACKING_KINDS.rolled.label, day: occurredOn, note: why })
        .catch((err: unknown) => log.warn(err, "master job: the chat line of a rolled shipment was not posted", { shipmentId: house.id }));
    }
    return { changed, rolled: told.length };
  }

  /** The other master jobs that sail with it and have not left yet, with their own schedule. */
  async onSameVessel(id: string, companyId: string): Promise<MasterJobOnVessel[]> {
    const masterJob = await this.require(id, companyId);
    // "WEEK 44" stands for a vessel not known yet: others of that week may go on another one.
    if (sailingWeek(masterJob.vessel) !== null) return [];
    const others = await masterJobRepository.onSameVessel(masterJob, companyId);
    const counts = await masterJobRepository.shipmentCounts(others.map((m) => m.id), companyId);
    const port = (m: MasterJobRecord, value: string) => seaPortText(value, m.freightMode);
    return others.map((m) => ({
      id: m.id,
      mczNumber: m.mczNumber,
      shipments: counts.get(m.id) ?? 0,
      pol: port(m, m.pol),
      pod: port(m, m.pod),
      schedule: Object.fromEntries(SCHEDULE_FIELDS.map((key) => [key, m[key] ?? ""])),
    }));
  }

  private async require(id: string, companyId: string): Promise<MasterJobRecord> {
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    return masterJob;
  }
}

export const masterJobScheduleService = new MasterJobScheduleService();
