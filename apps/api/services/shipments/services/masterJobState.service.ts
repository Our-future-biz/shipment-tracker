import { businessDay } from "../../../lib/businessDate";
import type { MasterJobStanding } from "../interfaces/interfaces";
import { COCKPIT_MASTER_JOB_LIMIT } from "../lib/cockpitThresholds";
import { opsDay, type OpsDay, type OpsMasterJob } from "../lib/managersCockpit";
import { nextDeadline, type FilingHouse, type SentFiling } from "../lib/masterJobFilings";
import { housesDirection, masterJobKind, masterJobMode } from "../lib/masterJobKind";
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

type HouseOfMasterJob = StateHouse & FilingHouse & { jobNumber: string; loadType: string };

/** The master job as it goes by its mode and direction: its own, else the one its shipments share. */
export const asItGoes = (row: MasterJobRecord, houses: readonly { freightMode: string | null; tradeDirection?: string | null; status?: string | null }[]): MasterJobRecord => ({
  ...row,
  freightMode: masterJobMode(row.freightMode, houses),
  tradeDirection: row.tradeDirection.trim() || housesDirection(houses),
});

/** What its next deadline needs besides itself and its shipments: what was sent. */
interface DeadlineFacts {
  day: OpsDay;
  sent: readonly SentFiling[];
}

/** `houses`: those that go with it. One left behind (Short-shipped) waits for another box: it holds up neither its state nor its marks. */
const standing = (mj: MasterJobRecord, houses: readonly HouseOfMasterJob[], facts: MarkFacts, { day, sent }: DeadlineFacts): Pick<MasterJobStanding, "state" | "marks" | "nextDeadline"> => {
  const state = masterJobState(mj, houses);
  return {
    state,
    marks: masterJobMarks(mj, houses, facts),
    nextDeadline: state.stage === "booked" ? nextDeadline(mj, houses.filter((h) => !isCancelledStatus(h.status)), sent, day) : null,
  };
};

/** The standing of a master job just made, with no shipment, container or sailing yet: nothing is read. */
export const standingOfNew = (row: MasterJobRecord, now = new Date()): MasterJobStanding => ({
  ...standing(row, [], { containerNumbers: [], documentsOf: new Map(), today: businessDay(now), holidays: [] }, { day: opsDay(now), sent: [] }),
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

/** Shipments → Managers: the company's master jobs that are not Done, each as it goes by its mode and direction, with how many marks it has. `capped`: there are more, older ones, than are read. */
export async function masterJobsForManagers(companyId: string, run: Limit): Promise<{ masterJobs: OpsMasterJob[]; capped: boolean }> {
  const read = await run(() => handOverJobsRepository.openMasterJobs(companyId, COCKPIT_MASTER_JOB_LIMIT + 1));
  const capped = read.length > COCKPIT_MASTER_JOB_LIMIT;
  const rows = capped ? read.slice(1) : read;
  const standings = await standingsOf(rows, companyId, false, run);
  const masterJobs = [...standings.values()]
    .filter(({ standing: its }) => its.state.stage !== "done")
    .map(({ goes, leftBehind, standing: its }) => ({
      id: goes.id,
      number: goes.mczNumber,
      vessel: goes.vessel,
      voyage: goes.voyage,
      freightMode: goes.freightMode,
      tradeDirection: goes.tradeDirection,
      handledBy: goes.personInCharge,
      holidayCover: goes.holidayCover,
      marks: its.marks.length,
      leftBehind,
    }));
  return { masterJobs, capped };
}

async function standingsOf(rows: readonly MasterJobRecord[], companyId: string, everyOne: boolean, run: Limit): Promise<Map<string, { goes: MasterJobRecord; leftBehind: ReadonlySet<string>; standing: MasterJobStanding }>> {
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
    run(() => coLoadingSailingRepository.leftBehindOfEach(ids, companyId)),
  ]);
  const day = opsDay(now, holidays);
  const filingsOf = groupedBy(filings, (f) => f.masterJobId);
  const housesOf = groupedBy(houseRows, (h) => h.masterJobId);
  const behindOf = (id: string): ReadonlySet<string> => leftBehindOf.get(id) ?? new Set();
  const withIt = (id: string) => (housesOf.get(id) ?? []).filter((h) => !behindOf(id).has(h.id));
  const ownOf = groupedBy(own, (c) => c.masterJobId);
  const onHousesOf = groupedBy(onHouses, (c) => c.masterJobId);
  const sailingOf = new Map(sailingRows.map(({ masterJobId, ...sailing }) => [masterJobId, sailing]));

  // The files are read only of the shipments the rule asks about.
  const asked = rows.flatMap((r) => housesAwaitingPapers(withIt(r.id), today, holidays).map((h) => h.id));
  const documentsOf = groupedBy(await run(() => shipmentAttachmentRepository.reviewFactsByShipmentIds(asked, companyId)), (d) => d.shipmentId);

  return new Map(
    rows.map((row) => {
      const houses = housesOf.get(row.id) ?? [];
      const going = new Set(withIt(row.id).filter((h) => !isCancelledStatus(h.status)).map((h) => h.id));
      const ownNumbers = (ownOf.get(row.id) ?? []).map((c) => c.containerNumber);
      const houseLines = onHousesOf.get(row.id) ?? [];
      // A Full Load's containers are its shipments' own (lib/masterJobSync containersFromHouses).
      // So are those of one with no Load Type that holds Full Load shipments, until it has containers of its own.
      const onShipments = masterJobKind(row, houses)?.loadType.toLowerCase() === FULL_LOAD.toLowerCase() && (!!row.loadType.trim() || ownNumbers.length === 0);
      // A shipment with no container typed in yet stands for one without a number.
      const without = [...going].filter((id) => !houseLines.some((c) => c.shipmentId === id)).map(() => "");
      const containerNumbers = onShipments ? [...houseLines.filter((c) => going.has(c.shipmentId)).map((c) => c.containerNumber), ...without] : ownNumbers;
      const goes = asItGoes(row, houses);
      return [
        row.id,
        {
          goes,
          leftBehind: behindOf(row.id),
          standing: {
            ...standing(goes, withIt(row.id), { containerNumbers, documentsOf, today, holidays }, { day, sent: filingsOf.get(row.id) ?? [] }),
            containerNumbers: [...new Set([...ownNumbers, ...houseLines.map((c) => c.containerNumber)].map((n) => n.trim()).filter(Boolean))],
            houseNumbers: houses.map((h) => h.jobNumber),
            sailing: sailingOf.get(row.id) ?? null,
          },
        },
      ];
    }),
  );
}
