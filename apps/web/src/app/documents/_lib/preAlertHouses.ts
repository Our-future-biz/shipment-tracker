import {
  buildFields,
  type Destination,
  type ExtractedField,
  incompleteContainers,
  mblExistingValue,
  MBL_CONTAINERS_LABEL,
  MBL_SEALS_LABEL,
  normalizeExtracted,
  parseContainerNumbers,
  sameAsOnFile,
  type SealClash,
  type Step,
  withMblSeals,
  withSealsRead,
} from "./extraction";
import { bolKey, MASTER_BOL, type MadeAlready } from "./preAlertMadeAlready";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";

// The House B/Ls of one pre-alert beside each other and beside their master job.

type Reading = Readonly<Record<string, string>>;

/** Whether two Master B/Ls or bookings are the same one, by letters and digits; a blank one is the same as none. */
export const sameNumber = (a: string | null | undefined, b: string | null | undefined): boolean => !!bolKey(a) && bolKey(a) === bolKey(b);

// ─── What a house has from the Master B/L's page ───────────────────

/** A House B/L with its blanks filled from the Master B/L's page (`read`), and as it was read itself (`own`). */
export interface HouseRead {
  read: Record<string, string>;
  own: Record<string, string>;
}

/** The House B/Ls of a batch's answer; `mbl`: the Master B/L's page, whose seals go to the houses that print none. */
export function housesOfBatch(res: Pick<interfaces.ExtractHblResult, "shipments" | "filledFromMbl">, mbl: Record<string, string> | null): HouseRead[] {
  return (res.shipments ?? []).map((house, i) => {
    const filled = res.filledFromMbl?.[i] ?? {};
    const own = Object.fromEntries(Object.entries({ ...house, ...filled }).filter(([label, value]) => value || !(label in filled)));
    return { read: withMblSeals(normalizeExtracted(house), mbl), own: normalizeExtracted(own) };
  });
}

/** The review of a house on screen without the values it had only from the Master B/L's page; what the user typed or unticked stays. */
export function fieldsWithoutMbl(fields: readonly ExtractedField[], { read, own }: HouseRead): ExtractedField[] {
  const kept = fields.flatMap((f) => {
    if (f.extractedValue !== read[f.column] || own[f.column] === read[f.column]) return [f];
    return own[f.column] ? [{ ...f, extractedValue: own[f.column]! }] : [];
  });
  return [...kept, ...buildFields(Object.fromEntries(Object.entries(own).filter(([label]) => !(label in read))), () => "")];
}

// Keep roughly one batch of shipments buffered ahead of the reviewer, so the
// next three load in the background while they work on the current three.
export const HBL_PREFETCH_AHEAD = 3;

/**
 * Whether the next batch of House B/Ls is read now, in the background. Only on the pre-alert's own review: after
 * Back the reading stays ready, and the review of another destination asked for a paid read nobody saw. Not while
 * one is on its way, nor after a failure (only the user's Retry asks again), and only with at most
 * HBL_PREFETCH_AHEAD houses left to review.
 */
export function shouldPrefetchBatch(s: {
  destination: Destination;
  step: Step;
  ready: boolean;
  loading: boolean;
  failed: boolean;
  batchIndex: number;
  totalBatches: number;
  housesLeft: number;
}): boolean {
  if (s.destination !== "masterjob" || s.step !== "review" || !s.ready || s.loading || s.failed || s.batchIndex >= s.totalBatches) return false;
  return s.housesLeft <= HBL_PREFETCH_AHEAD;
}

// ─── Different Master B/Ls in one reading ──────────────────────────

/**
 * The houses the person has to choose from before the reading goes on, by their place ([] = nothing to choose): when
 * one read and not decided yet names another Master B/L than the master job's (`target`), or than the ones chosen
 * so far, or, with none known, when they name two. `from`: the house on screen, those before it are done with;
 * `made`: the ones that have their shipment already; `choice`: what was chosen, by place.
 */
export function housesToChoose(
  houses: readonly Reading[],
  { from, made, choice, target }: { from: number; made: readonly unknown[]; choice: Readonly<Record<number, boolean>>; target: string },
): number[] {
  const open = houses.map((_, i) => i).filter((i) => i >= from && !made[i] && choice[i] === undefined);
  const named = (i: number) => bolKey(houses[i]?.[MASTER_BOL]);
  const accepted = new Set([bolKey(target), ...houses.map((_, i) => (choice[i] ? named(i) : ""))].filter(Boolean));
  const others = new Set(open.map(named).filter((key) => key && !accepted.has(key)));
  return others.size > (accepted.size > 0 ? 0 : 1) ? open : [];
}

/** Whether a house starts ticked in that choice: it names the master job's own Master B/L, or none. With none known no house is. */
export const startsChosen = (house: Reading | undefined, target: string): boolean =>
  !!bolKey(target) && (!bolKey(house?.[MASTER_BOL]) || sameNumber(house?.[MASTER_BOL], target));

/**
 * Whether a house is of the master job this reading goes to: not one left out (`chosen` false) and, once the user has
 * left the master job found for a new one (`leftFound`), not one that is on a master job already.
 */
export const belongsHere = (chosen: boolean | undefined, made: MadeAlready | null | undefined, leftFound: boolean): boolean =>
  chosen !== false && !(leftFound && !!made?.masterJob);

/** What the choice says of the houses: they name different Master B/Ls, or all one that is not the master job's. */
export function choiceTitle(houses: readonly Reading[]): string {
  if (new Set(houses.map((h) => bolKey(h[MASTER_BOL])).filter(Boolean)).size > 1) return "These House B/Ls name different Master B/Ls";
  return `${houses.length === 1 ? "This House B/L names" : "These House B/Ls name"} another Master B/L`;
}

// ─── What the houses share, for a master job without a Master B/L page ───

// What a master job made from shipments takes from them (the API's MASTER_JOB_PREFILLED_FIELDS), of what a House B/L gives.
const SHARED_LABELS = [
  "Booking Number", "Shipping line / Coloader", "Load Type", "Trade Direction", "Freight Mode",
  "Vessel", "Voyage", "POL", "POD", "Estimated Departure", "Estimated Arrival",
];
const CONTAINER_TYPE_LABELS = [1, 2, 3, 4].flatMap((i) => [`CNTR count [${i}]`, `CNTR length [${i}]`, `CNTR type [${i}]`]);

/** The details every house has alike, as a Master B/L's would be read; null when there are none. A detail one of them lacks is not shared. */
export function sharedHouseDetails(houses: readonly Reading[]): Record<string, string> | null {
  const [first] = houses;
  if (!first) return null;
  const shared = (label: string) => houses.every((h) => sameAsOnFile(label, h[label] ?? "", first[label] ?? "") && sameAsOnFile(label, first[label] ?? "", h[label] ?? ""));
  const labels = SHARED_LABELS.filter(shared);
  if (shared(MBL_CONTAINERS_LABEL) && parseContainerNumbers(first[MBL_CONTAINERS_LABEL]).length > 0 && incompleteContainers(first[MBL_CONTAINERS_LABEL]).length === 0) {
    labels.push(MBL_CONTAINERS_LABEL, ...[MBL_SEALS_LABEL, ...CONTAINER_TYPE_LABELS].filter(shared));
  }
  return labels.length > 0 ? Object.fromEntries(labels.map((label) => [label, first[label]!.trim()])) : null;
}

// ─── What the master job writes over ───────────────────────────────

// What a master job writes onto its shipments (the API's MASTER_JOB_SYNCED_FIELDS), of what a House B/L gives. Not
// Load Type: a shipment of another one is refused, not rewritten.
const WRITTEN_ONTO_HOUSES = new Set([
  MASTER_BOL, "Master BoL Type", "Booking Number", "Shipping line / Coloader", "POL", "POD", "Vessel", "Voyage", "Estimated Departure", "Estimated Arrival",
]);

/**
 * The master job's value a new shipment gets in place of the one read from its House B/L; "" when it keeps its own.
 * `filing`: the details about to be filed to the master job, which come before what it holds now.
 */
export function masterJobValueOver(label: string, read: string, masterJob: interfaces.MasterJobItem | undefined, filing: Reading): string {
  if (!WRITTEN_ONTO_HOUSES.has(label) || !read.trim()) return "";
  const value = filing[label]?.trim() || mblExistingValue(masterJob, label);
  if (!value || (label === MASTER_BOL ? sameNumber(value, read) : sameAsOnFile(label, read, value))) return "";
  return value;
}

// ─── The master job there is already ───────────────────────────────

/**
 * The one master job the houses made before are on, when the pre-alert's Master B/L (`masterBol`, "" when none was
 * read) found none: it has no Master B/L of its own, or this one. A cancelled shipment says nothing of it.
 */
export function masterJobOfHouses(existing: readonly (MadeAlready | null)[], masterBol: string): MadeAlready | null {
  const jobs = new Map(existing.flatMap((e) => (e?.masterJob && !e.cancelled ? [[e.masterJob.id, e.masterJob] as const] : [])));
  const [job] = [...jobs.values()];
  if (!job || jobs.size > 1 || (bolKey(job.masterBol) && bolKey(masterBol) && !sameNumber(job.masterBol, masterBol))) return null;
  return { id: job.id, number: job.number };
}

type KnownMasterJob = Pick<interfaces.MasterJobItem, "id" | "mczNumber" | "masterBolNumber" | "bookingNumber">;

/** The master jobs, other than `exceptId`, that have this Master B/L. */
export const masterJobsWithBol = <T extends KnownMasterJob>(masterJobs: readonly T[], masterBol: string | undefined, exceptId?: string): T[] =>
  masterJobs.filter((m) => m.id !== exceptId && sameNumber(m.masterBolNumber, masterBol));

/** The master jobs that have this Booking Number. */
export const masterJobsWithBooking = <T extends KnownMasterJob>(masterJobs: readonly T[], booking: string | undefined): T[] =>
  masterJobs.filter((m) => sameNumber(m.bookingNumber, booking));

/** The master jobs to pick from, the newest first, each found by its number, Master B/L, booking or vessel. */
export function masterJobOptions(
  numbers: readonly string[],
  masterJobs: readonly Pick<interfaces.MasterJobItem, "mczNumber" | "masterBolNumber" | "bookingNumber" | "vessel" | "voyage">[],
): { value: string; label: string }[] {
  const byNumber = new Map(masterJobs.map((m) => [m.mczNumber, m]));
  // `numbers` come the oldest first (existingMczNumbers).
  return [...numbers].reverse().map((value) => {
    const m = byNumber.get(value);
    const about = m ? [m.masterBolNumber, m.bookingNumber, [m.vessel, m.voyage].filter(Boolean).join(" ")].filter(Boolean) : [];
    return { value, label: [value, ...about].join(" · ") };
  });
}

// ─── The master job's containers ───────────────────────────────────

/**
 * The MBL's seals written to a Full Load's shipments: each house carrying a container gets the seal on its own row of
 * it while that row has none, or one among `replace`. Its other rows, seals and types stay as they are. Answers the
 * seals kept.
 */
export async function sealHousesFromMbl(
  houses: readonly Pick<interfaces.MasterJobShipmentItem, "id" | "containerNumber">[],
  added: readonly interfaces.MasterJobContainerLine[],
  replace: readonly SealClash[],
): Promise<SealClash[]> {
  const sealedNumbers = new Set(added.filter((c) => c.sealNumber).map((c) => c.containerNumber));
  const allKept: SealClash[] = [];
  for (const house of houses) {
    if (!parseContainerNumbers(house.containerNumber).some((n) => sealedNumbers.has(n))) continue;
    const { shipment } = await api.shipments.shipmentGet(house.id);
    const { containers, sealed, kept } = withSealsRead(shipment.containers ?? [], added, replace);
    allKept.push(...kept);
    if (sealed > 0) await api.shipments.shipmentUpdate(house.id, { containers, expectedContainers: shipment.containers ?? [] });
  }
  return allKept;
}

/**
 * The master job's containers with each of `numbers` given to the shipments that carry it: without it a seal
 * corrected on the master job never reached them (MJ30 #190). A cancelled shipment is given none.
 */
export function withHousesAssigned(
  containers: readonly interfaces.MasterJobContainerLine[],
  houses: readonly Pick<interfaces.MasterJobShipmentItem, "id" | "containerNumber" | "status">[],
  numbers: ReadonlySet<string>,
  cancelledStatus: string,
): { containers: interfaces.MasterJobContainerLine[]; assigned: number } {
  let assigned = 0;
  const lines = containers.map((c) => {
    if (!numbers.has(c.containerNumber)) return c;
    const missing = houses
      .filter((h) => h.status !== cancelledStatus && !c.shipmentIds.includes(h.id) && parseContainerNumbers(h.containerNumber).includes(c.containerNumber))
      .map((h) => h.id);
    if (missing.length === 0) return c;
    assigned += missing.length;
    return { ...c, shipmentIds: [...c.shipmentIds, ...missing] };
  });
  return { containers: lines, assigned };
}

/**
 * Puts a shipment on the containers of its master job that it carries: those an earlier Master B/L or reading brought are
 * without it (MJ31-3434). The shipment takes the master job's seal with them; answers the ones of its own that gave way.
 */
export async function giveContainers(
  masterJobId: string,
  current: Pick<interfaces.MasterJobDetail, "containers">,
  house: Pick<interfaces.MasterJobShipmentItem, "id" | "containerNumber" | "status">,
  cancelledStatus: string,
): Promise<{ assigned: number; replaced: SealClash[] }> {
  const { containers, assigned } = withHousesAssigned(current.containers, [house], new Set(parseContainerNumbers(house.containerNumber)), cancelledStatus);
  if (assigned === 0) return { assigned, replaced: [] };
  const given = containers.filter((c, i) => c !== current.containers[i]);
  const own = given.some((c) => c.sealNumber.trim()) ? ((await api.shipments.shipmentGet(house.id)).shipment.containers ?? []) : [];
  await api.shipments.masterJobContainersUpdate(masterJobId, { containers, expectedContainers: current.containers });
  return { assigned, replaced: withSealsRead(given.filter((c) => c.sealNumber.trim()), own, []).kept };
}

interface HousesBol {
  /** The Master B/L the houses agree on, and whether it is ticked. */
  housesMbl: string;
  ticked: boolean;
  /** It is on the master job by this reading already. */
  filed: boolean;
  /** The Master B/L the master job has. */
  onMasterJob: string;
  /** The master job was found by its shipments, or picked with nothing on it. */
  foundOrPicked: boolean;
  /** A new master job is made in place of the one found: asked for with the number, the server gives that one back (MJ31-3405). */
  leftFound: boolean;
}

/** The houses' Master B/L still to be filed onto a master job there is by then; "" when a new one is made with it. */
export const housesBolToFile = ({ housesMbl, ticked, filed, onMasterJob, foundOrPicked, leftFound }: HousesBol): string =>
  ticked && !filed && !onMasterJob.trim() && (foundOrPicked || leftFound) ? housesMbl : "";
