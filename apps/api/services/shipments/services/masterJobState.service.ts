import { businessDay } from "../../../lib/businessDate";
import type { MasterJobStanding } from "../interfaces/interfaces";
import { opsDay, type OpsDay, type OpsMasterJob } from "../lib/managersCockpit";
import { nextDeadline, type FilingHouse, type SentFiling } from "../lib/masterJobFilings";
import { housesDirection, masterJobMode } from "../lib/masterJobKind";
import { housesAwaitingPapers, masterJobMarks, masterJobState, type MarkFacts, type StateHouse } from "../lib/masterJobState";
import { FULL_LOAD } from "../lib/masterJobSync";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { groupedBy } from "../lib/groupedBy";
import { unlimited, type Limit } from "../lib/readLimiter";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { handOverJobsRepository } from "../repositories/handOverJobs.repository";
import { masterJobFilingRepository } from "../repositories/masterJobFiling.repository";
import { masterJobStateRepository } from "../repositories/masterJobState.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import { companyHolidays } from "./companyHolidays";

// Where master jobs stand and what on them needs a look (lib/masterJobState), with the reads it takes: a fixed number
// of them however many master jobs there are.

type HouseOfMasterJob = StateHouse & FilingHouse;

/** The master job as it goes by its mode and direction: its own, else the one its shipments share. */
export const asItGoes = (row: MasterJobRecord, houses: readonly { freightMode: string | null; tradeDirection?: string | null; status?: string | null }[]): MasterJobRecord => ({
  ...row,
  freightMode: masterJobMode(row.freightMode, houses),
  tradeDirection: row.tradeDirection.trim() || housesDirection(houses),
});

/** What its next deadline needs besides itself and its shipments: what was sent, and who did not go in the box. */
interface DeadlineFacts {
  day: OpsDay;
  sent: readonly SentFiling[];
  leftBehind: ReadonlySet<string>;
}

const standing = (row: MasterJobRecord, houses: readonly HouseOfMasterJob[], facts: MarkFacts, { day, sent, leftBehind }: DeadlineFacts): Pick<MasterJobStanding, "state" | "marks" | "nextDeadline"> => {
  const mj = asItGoes(row, houses);
  const state = masterJobState(mj, houses);
  return {
    state,
    marks: masterJobMarks(mj, houses, facts),
    nextDeadline: state.stage === "booked" ? nextDeadline(mj, houses.filter((h) => !isCancelledStatus(h.status) && !leftBehind.has(h.id)), sent, day) : null,
  };
};

/** The standing of a master job just made, with no shipment, container or sailing yet: nothing is read. */
export const standingOfNew = (row: MasterJobRecord, now = new Date()): MasterJobStanding => ({
  ...standing(row, [], { containerNumbers: [], documentsOf: new Map(), today: businessDay(now), holidays: [] }, { day: opsDay(now), sent: [], leftBehind: new Set() }),
  containerNumbers: [],
  houseNumbers: [],
  sailing: null,
});

/**
 * The standing of each of these master jobs, by id. `everyOne`: they are all the company has, so they are not named one
 * by one. `run`: what each statement goes through (lib/readLimiter).
 */
export async function masterJobStandings(
  rows: readonly MasterJobRecord[],
  companyId: string,
  { everyOne = false, run = unlimited }: { everyOne?: boolean; run?: Limit } = {},
): Promise<Map<string, MasterJobStanding>> {
  return new Map([...(await standingsOf(rows, companyId, everyOne, run))].map(([id, { standing: its }]) => [id, its]));
}

/** Shipments → Managers: the company's master jobs that are not Done, each as it goes by its mode and direction, with how many marks it has. */
export async function masterJobsForManagers(companyId: string, run: Limit): Promise<OpsMasterJob[]> {
  const rows = await run(() => handOverJobsRepository.openMasterJobs(companyId));
  const standings = await standingsOf(rows, companyId, false, run);
  return [...standings.values()]
    .filter(({ standing: its }) => its.state.stage !== "done")
    .map(({ goes, standing: its }) => ({
      id: goes.id,
      number: goes.mczNumber,
      vessel: goes.vessel,
      voyage: goes.voyage,
      freightMode: goes.freightMode,
      tradeDirection: goes.tradeDirection,
      handledBy: goes.personInCharge,
      holidayCover: goes.holidayCover,
      marks: its.marks.length,
    }));
}

async function standingsOf(rows: readonly MasterJobRecord[], companyId: string, everyOne: boolean, run: Limit): Promise<Map<string, { goes: MasterJobRecord; standing: MasterJobStanding }>> {
  if (rows.length === 0) return new Map();
  const ids = everyOne ? undefined : rows.map((r) => r.id);
  const now = new Date();
  const today = businessDay(now);
  // Only one that has not left has a deadline still to meet.
  const booked = rows.filter((r) => !r.actualDeparture && !r.actualArrival).map((r) => r.id);
  const [houseRows, own, onHouses, sailingRows, holidays, filings, leftBehindOf] = await Promise.all([
    run(() => masterJobStateRepository.houses(companyId, ids)),
    run(() => masterJobStateRepository.ownContainers(companyId, ids)),
    run(() => masterJobStateRepository.houseContainers(companyId, ids)),
    run(() => masterJobStateRepository.sailings(companyId, ids)),
    companyHolidays(companyId, today).then((days) => days ?? []),
    run(() => masterJobFilingRepository.list(companyId, everyOne ? undefined : booked)),
    run(() => coLoadingSailingRepository.leftBehindOfEach(booked, companyId)),
  ]);
  const day = opsDay(now, holidays);
  const filingsOf = groupedBy(filings, (f) => f.masterJobId);
  const housesOf = groupedBy(houseRows, (h) => h.masterJobId);
  const ownOf = groupedBy(own, (c) => c.masterJobId);
  const onHousesOf = groupedBy(onHouses, (c) => c.masterJobId);
  const sailingOf = new Map(sailingRows.map(({ masterJobId, ...sailing }) => [masterJobId, sailing]));

  // The files are read only of the shipments the rule asks about.
  const asked = rows.flatMap((r) => housesAwaitingPapers(housesOf.get(r.id) ?? [], today, holidays).map((h) => h.id));
  const documentsOf = groupedBy(await run(() => shipmentAttachmentRepository.reviewFactsByShipmentIds(asked, companyId)), (d) => d.shipmentId);

  return new Map(
    rows.map((row) => {
      const houses = housesOf.get(row.id) ?? [];
      const cancelled = new Set(houses.filter((h) => isCancelledStatus(h.status)).map((h) => h.id));
      const ownNumbers = (ownOf.get(row.id) ?? []).map((c) => c.containerNumber);
      const houseLines = onHousesOf.get(row.id) ?? [];
      // A Full Load's containers are its shipments' own (lib/masterJobSync containersFromHouses).
      const containerNumbers = row.loadType === FULL_LOAD ? houseLines.filter((c) => !cancelled.has(c.shipmentId)).map((c) => c.containerNumber) : ownNumbers;
      return [
        row.id,
        {
          goes: asItGoes(row, houses),
          standing: {
            ...standing(row, houses, { containerNumbers, documentsOf, today, holidays }, { day, sent: filingsOf.get(row.id) ?? [], leftBehind: leftBehindOf.get(row.id) ?? new Set() }),
            containerNumbers: [...new Set([...ownNumbers, ...houseLines.map((c) => c.containerNumber)].map((n) => n.trim()).filter(Boolean))],
            houseNumbers: houses.map((h) => h.jobNumber),
            sailing: sailingOf.get(row.id) ?? null,
          },
        },
      ];
    }),
  );
}
