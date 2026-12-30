import { businessDay } from "../../../lib/businessDate";
import type { MasterJobStanding } from "../interfaces/interfaces";
import { housesDirection, masterJobMode } from "../lib/masterJobKind";
import { housesAwaitingPapers, masterJobMarks, masterJobState, type MarkFacts, type StateHouse } from "../lib/masterJobState";
import { FULL_LOAD } from "../lib/masterJobSync";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { masterJobStateRepository } from "../repositories/masterJobState.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import { companyHolidays } from "./companyHolidays";

// Where master jobs stand and what on them needs a look (lib/masterJobState), with the reads it takes: a fixed number
// of them however many master jobs there are.

type HouseOfMasterJob = StateHouse & { jobNumber: string };

function groupedBy<T, K extends string>(rows: readonly T[], keyOf: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const row of rows) {
    const list = out.get(keyOf(row));
    if (list) list.push(row);
    else out.set(keyOf(row), [row]);
  }
  return out;
}

/** The master job as it goes by its mode and direction: its own, else the one its shipments share. */
const asItGoes = (row: MasterJobRecord, houses: readonly HouseOfMasterJob[]): MasterJobRecord => ({
  ...row,
  freightMode: masterJobMode(row.freightMode, houses),
  tradeDirection: row.tradeDirection.trim() || housesDirection(houses),
});

const standing = (row: MasterJobRecord, houses: readonly HouseOfMasterJob[], facts: MarkFacts): Pick<MasterJobStanding, "state" | "marks"> => {
  const mj = asItGoes(row, houses);
  return { state: masterJobState(mj, houses), marks: masterJobMarks(mj, houses, facts) };
};

/** The standing of a master job just made, with no shipment, container or sailing yet: nothing is read. */
export const standingOfNew = (row: MasterJobRecord): MasterJobStanding => ({
  ...standing(row, [], { containerNumbers: [], documentsOf: new Map(), today: businessDay(new Date()), holidays: [] }),
  containerNumbers: [],
  houseNumbers: [],
  sailing: null,
});

/** The standing of each of these master jobs, by id. `everyOne`: they are all the company has, so they are not named one by one. */
export async function masterJobStandings(rows: readonly MasterJobRecord[], companyId: string, everyOne = false): Promise<Map<string, MasterJobStanding>> {
  if (rows.length === 0) return new Map();
  const ids = everyOne ? undefined : rows.map((r) => r.id);
  const today = businessDay(new Date());
  const [houseRows, own, onHouses, sailingRows, holidays] = await Promise.all([
    masterJobStateRepository.houses(companyId, ids),
    masterJobStateRepository.ownContainers(companyId, ids),
    masterJobStateRepository.houseContainers(companyId, ids),
    masterJobStateRepository.sailings(companyId, ids),
    companyHolidays(companyId, today).then((days) => days ?? []),
  ]);
  const housesOf = groupedBy(houseRows, (h) => h.masterJobId);
  const ownOf = groupedBy(own, (c) => c.masterJobId);
  const onHousesOf = groupedBy(onHouses, (c) => c.masterJobId);
  const sailingOf = new Map(sailingRows.map(({ masterJobId, ...sailing }) => [masterJobId, sailing]));

  // The files are read only of the shipments the rule asks about.
  const asked = rows.flatMap((r) => housesAwaitingPapers(housesOf.get(r.id) ?? [], today, holidays).map((h) => h.id));
  const documentsOf = groupedBy(await shipmentAttachmentRepository.reviewFactsByShipmentIds(asked, companyId), (d) => d.shipmentId);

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
          ...standing(row, houses, { containerNumbers, documentsOf, today, holidays }),
          containerNumbers: [...new Set([...ownNumbers, ...houseLines.map((c) => c.containerNumber)].map((n) => n.trim()).filter(Boolean))],
          houseNumbers: houses.map((h) => h.jobNumber),
          sailing: sailingOf.get(row.id) ?? null,
        },
      ];
    }),
  );
}
