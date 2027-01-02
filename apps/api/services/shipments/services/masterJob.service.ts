import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, invoicing, warehouse } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { resplitNeeded, resplitNotice, type SplitMoved } from "../lib/masterJobResplit";
import { isUuid } from "../../../lib/uuid";
import { isDeadlock } from "../../../lib/db/errors";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { assertMaxChars } from "../../../lib/textLength";
import { MASTER_BOL_MAX, masterJobFieldsRefusal, yearRefusal } from "../lib/masterJobFields";
import { loadTypeLabel } from "../lib/loadTypeLabel";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { byId } from "../repositories/rowLocks";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { containerRepository } from "../repositories/container.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentService, type PreparedUpdate, type ReleaseExtras, type ShipmentUpdateData } from "./shipment.service";
import { houseCargo, isValidContainerNumber, normalizeContainerNumber } from "../lib/cargoProjection";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { masterJobNumberFor } from "../lib/masterJobNumber";
import { goingModesOf, housesDirection, linkKindProblem, linkModeProblem, loadTypeKindProblem, loadTypesOf, masterJobMode, masterModeProblem } from "../lib/masterJobKind";
import { containerChanges, fieldChanges } from "../lib/masterJobHistory";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { readAs } from "./coLoadingReadAs";
import { masterJobHistoryService } from "./masterJobHistory.service";
import { followBoxesInTurn, numbersByHouse, recordedOfBoxes, type HadContainers } from "./masterJobBoxFollow";
import { deliverContainerRenames, renameContainersInTurn } from "./masterJobRenames.service";
import { masterJobStandings, standingOfNew } from "./masterJobState.service";
import { masterJobHouseKindsRepository } from "../repositories/masterJobHouseKinds.repository";
import { changesTaxDate } from "../lib/taxDate";
import {
  FULL_LOAD,
  agreedHouseValues,
  boxFactsOf,
  boxFactsTakenBack,
  containerDifferences,
  containersFromHouses,
  formerContainerNumbers,
  houseContainerLines,
  isLoadTypeChange,
  linkedHouseData,
  keptCargo,
  syncedShipmentData,
  withWholeVessel,
  withoutBoxFacts,
  withoutOwnDaysTimes,
  type BoxFacts,
  type MasterContainer,
} from "../lib/masterJobSync";
import type { MasterJobRecord, NewMasterJobRecord } from "../schemas/masterJob.schema";
import { BL_DATE_FIELDS, CARRIER_BL_DATES, blDateRefusal, isDetailsManager, isOpenToPerson, touchesDetails } from "../lib/shipmentEditRule";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import type { MasterJobContainerRecord } from "../schemas/masterJobContainer.schema";
import type { ContainerRecord } from "../schemas/container.schema";
import type { Tx } from "../db/db";
import type {
  ContainerLine,
  MasterJobContainerLine,
  MasterJobItem,
  MasterJobHouseItem,
  MasterJobBasics,
  MasterJobForCosts,
  MasterJobInvoiceHouseItem,
  MasterJobSplitHouses,
  MasterJobStanding,
  MasterJobShipmentItem,
  MasterJobDetail,
  SearchMasterJobsResponse,
} from "../interfaces/interfaces";
import { assertTimes, clearStaleTimes } from "../lib/dateTimes";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../repositories/coLoadingService.repository";
import { masterJobKindRefusal } from "../lib/coLoadingMasterJob";
import { oddInBox } from "../lib/coLoadingSailing";
import { dropSharesOfLeftShipments } from "../lib/masterJobCosts";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { groupedBy } from "../lib/groupedBy";
import { splitHousesFrom } from "../lib/masterJobSplitHouses";
import { compareJobNumbers, jobNumberDigits } from "../../../lib/jobNumber";
import { referenceIsFinal } from "../lib/jobNumber";
import { actualDayRefusal, freightModeOf, isCancelledStatus, listedChoice } from "../lib/fieldDefaults";
import { companyUsers, storedEmail, userEmailOf, type CompanyUser } from "../../../lib/companyUsers";
import { requireUserEmail } from "../../../lib/personPick";
import { billOfLadingKey } from "../../../lib/billOfLading";
import { changedRefusal, changedSince, tidyText } from "../lib/writtenValues";
import { userNameOf } from "../lib/userName";
import { seaPortText } from "../../../lib/geo/carrierPorts";

/** The person saving a master job, held to who may change each house's details (lib/shipmentEditRule). */
export interface MasterJobEditor {
  userID: string;
  role: string;
}

/** Editable master-job fields (everything but the id, MCZ number, who created it and bookkeeping). */
export type MasterJobUpdate = Partial<
  Omit<NewMasterJobRecord, "id" | "companyId" | "mczNumber" | "createdBy" | "createdAt" | "updatedAt" | "deletedAt" | "absenceCover" | "note" | "noteByName" | "noteAt">
>;

/** The master job's own people: a user of the company, kept by e-mail, or nobody. */
const MASTER_JOB_PEOPLE = { personInCharge: "Handled By", holidayCover: "Holiday Cover" } as const;
type MasterJobPerson = keyof typeof MASTER_JOB_PEOPLE;

/** At most this many master jobs in one ask for their basics (the endpoint caps it too). */
export const MASTER_JOB_BASICS_MAX = 500;

/** Why a person may not change the master job's people (lib/shipmentEditRule, as on a shipment). */
export const MASTER_JOB_PEOPLE_REFUSAL =
  "Only the user in this master job's Handled By or Holiday Cover, or a manager, can change its Handled By and Holiday Cover";

// Real `date` columns reject "" — the UI sends an empty string when a date is cleared.
const DATE_FIELDS: Record<string, string> = {
  closingDate: "Closing Date",
  estimatedDeparture: "ETD",
  estimatedArrival: "ETA",
  actualDeparture: "ATD",
  actualArrival: "ATA",
  etaWarehouse: "ETA Warehouse/HUB",
  vgmClosing: "VGM Closing",
  siClosing: "SI Closing",
  amsDeadline: "AMS Deadline",
  isfDeadline: "ISF Deadline",
  ...CARRIER_BL_DATES,
};

/**
 * How many times a save or a link is worked out anew after somebody changed the master job or a shipment of it meanwhile.
 * Of saves at one moment one gets through each time, so this many people may save at once; a value the person saw
 * changed is refused by itself (saveOnce), whatever try it is.
 */
const TURN_TRIES = 30;
/** How many of a shipment's last container changes are looked through for a number corrected on it. */
const CONTAINER_HISTORY_READ = 200;
/** The longest wait before the next try: a random part of it, growing to this, so that saves at one moment don't meet again. */
const TURN_WAIT_MS = 100;

/** A house as the master job's item tells its houses: its Load Type, Freight Mode and Trade Direction, and whether it is cancelled. */
type HouseKind = { loadType: string | null; freightMode: string | null; tradeDirection?: string | null; status: string | null };

function toItem(
  { companyId: _companyId, deletedAt: _deletedAt, absenceCover: _absenceCover, note: _note, noteByName: _noteByName, noteAt: _noteAt, ...fields }: MasterJobRecord,
  shipmentCount: number,
  houses: readonly HouseKind[],
  standing: MasterJobStanding,
): MasterJobItem {
  const houseFreightMode = masterJobMode("", houses);
  const mode = fields.freightMode || houseFreightMode;
  return {
    ...fields,
    // An old carrier code's place text, as a sea job shows it ("Shanghai (CNSHA)"); stored as it is (mock council S4-1).
    pol: seaPortText(fields.pol, mode),
    pod: seaPortText(fields.pod, mode),
    shipmentCount,
    // A plain MCZ's filling is its houses' (n32), and a master job with no Freight Mode goes by theirs (n31) - the ones
    // not cancelled: a cancelled house's Load Type still counts, its mode never decides (lib/masterJobKind masterJobMode).
    houseLoadTypes: loadTypesOf(houses.map((h) => ({ jobNumber: "", loadType: h.loadType }))),
    houseFreightMode,
    houseGoingModes: goingModesOf(houses),
    houseTradeDirection: housesDirection(houses),
    ...standing,
    createdAt: fields.createdAt.toISOString(),
    updatedAt: fields.updatedAt.toISOString(),
  };
}

/** A master job just made: no shipment is on it yet. */
const newItem = (row: MasterJobRecord): MasterJobItem => toItem(row, 0, [], standingOfNew(row));

/** The warehouse's containers made from the master job, for the link to them. The Warehouse not answering takes only the link away. */
async function warehouseContainersOf({ id }: MasterJobRecord): Promise<MasterJobDetail["warehouseContainers"]> {
  try {
    const { containers } = await warehouse._internalContainersOfMasterJobs({ masterJobIds: [id] });
    return containers.map((c) => ({ id: c.id, number: c.number, gateOutAt: c.gateOutAt }));
  } catch (err) {
    log.warn(err, "master job: its warehouse containers could not be asked", { masterJobId: id });
    return null;
  }
}

function toContainerLine(row: ContainerRecord): ContainerLine {
  return {
    id: row.id,
    containerNumber: row.containerNumber,
    sealNumber: row.sealNumber,
    type: row.type,
    teu: row.teu,
    packages: row.packages,
    packageType: row.packageType,
    grossWeight: row.grossWeight,
    volume: row.volume,
  };
}

function toMasterContainerLine(row: MasterJobContainerRecord): MasterJobContainerLine {
  return {
    id: row.id,
    containerNumber: row.containerNumber,
    sealNumber: row.sealNumber,
    type: row.type,
    shipmentIds: row.shipmentIds,
  };
}

/**
 * The MBL Shipper / Consignee point at customers of the caller's company: an unknown id is refused,
 * a blank one unlinks (the name stays as free text), and a linked one stores the customer's current
 * name whatever text came with it - later renames reach it through the customer-changed event.
 */
async function resolveParties(data: Record<string, unknown>): Promise<void> {
  const parties = [
    ["shipperId", "shipper", "shipper"],
    ["consigneeId", "consignee", "consignee"],
  ] as const;
  await Promise.all(
    parties.map(async ([key, nameKey, label]) => {
      if (!(key in data)) return;
      const id = data[key];
      if (typeof id !== "string" || !id) {
        data[key] = null;
        return;
      }
      if (!isUuid(id)) throw APIError.invalidArgument(`Unknown ${label}`);
      try {
        data[nameKey] = (await customers.customerGet({ id })).customer.companyName;
      } catch (err) {
        if (err instanceof APIError && err.code === ErrCode.NotFound) throw APIError.invalidArgument(`Unknown ${label}`);
        throw err;
      }
    }),
  );
}

// A house's cargo under the names the linked-shipments list gives it.
const cargoItemOf = ({ stackability, ...cargo }: ReturnType<typeof houseCargo>) => ({ ...cargo, cargoStackability: stackability });

/** The containers' numbers as they are stored; refuses one that is no container number, or listed twice. */
function checkedNumbers(lines: readonly MasterJobContainerLine[]): string[] {
  const numbers = lines.map((l) => normalizeContainerNumber(l.containerNumber));
  const bad = lines.find((l, i) => !numbers[i] || !isValidContainerNumber(l.containerNumber));
  if (bad) {
    throw APIError.invalidArgument(
      `Container number "${bad.containerNumber}" must be 4 letters followed by 7 digits (e.g. MSKU1234565)`,
    );
  }
  const duplicate = numbers.find((n, i) => numbers.indexOf(n) !== i);
  if (duplicate) throw APIError.invalidArgument(`Container ${duplicate} is listed twice`);
  return numbers;
}

/** Whether two container lists are the same, in any order: number, seal, type and who has them. */
function sameMasterContainers(a: readonly MasterContainer[], b: readonly MasterContainer[]): boolean {
  const keys = (list: readonly MasterContainer[]) =>
    list.map((c) => JSON.stringify([normalizeContainerNumber(c.containerNumber), c.sealNumber.trim(), c.type.trim(), [...c.shipmentIds].sort()])).sort();
  return JSON.stringify(keys(a)) === JSON.stringify(keys(b));
}
const MASTER_CONTAINERS_CHANGED = "The master job's containers changed meanwhile, so nothing was saved: look at them again and save again";

/** A house's containers and figures as a master job writes them, and what becomes of the cargo lines of a container that goes. */
interface ContainersWrite {
  data: ShipmentUpdateData;
  extras: { keepCargoOfRemovedContainers: boolean; cargoOfRemovedTo?: string };
}

/** What a container's seals are on some of its shipments, where another than the master job's line has. */
export type ShipmentSeals = readonly { shipmentId: string; seal: string }[];

const onlyTheirs = (jobNumbers: readonly string[]): string => `Only the user in Handled By or Holiday Cover, or a manager, can change ${jobNumbers.join(", ")}`;

/** The numbers of the containers these shipments have. */
function hadContainers(shipmentIds: readonly string[], rows: readonly ContainerRecord[]): HadContainers {
  const numbers = numbersByHouse(rows);
  return new Map(shipmentIds.map((id) => [id, numbers.get(id) ?? []]));
}

/** A container list with its corrected numbers: the new one to the one it was. */
interface ContainerChange {
  lines: readonly MasterJobContainerLine[];
  renamed: ReadonlyMap<string, string>;
  /** What the shipments were given before, where it is not the list as it was shown (setContainerSeal). */
  given?: MasterJobContainerLine[];
  /** The only shipments whose own containers follow the change (clearContainerSeal); all that are on it otherwise. */
  only?: ReadonlySet<string>;
  /** The seal of one container on the shipments that get another than the master job's line (clearContainerSeal). */
  ownSeals?: { number: string; seals: ReadonlyMap<string, string> };
}

/**
 * The corrected container numbers of a save, the new one to the old: those the page names, and a line sent back with its
 * id and another number. The same container each time, so its shipments keep what it holds (MJ30-1062).
 */
function renamedContainers(
  lines: readonly MasterJobContainerLine[],
  now: readonly MasterJobContainerLine[],
  said: readonly { from: string; to: string }[],
): Map<string, string> {
  const numbers = new Set(lines.map((l) => normalizeContainerNumber(l.containerNumber)));
  const had = new Set(now.map((c) => normalizeContainerNumber(c.containerNumber)));
  const byId = lines.flatMap((l) => {
    const was = l.id ? now.find((c) => c.id === l.id) : undefined;
    return was ? [{ from: was.containerNumber, to: l.containerNumber }] : [];
  });
  const out = new Map<string, string>();
  for (const pair of [...said, ...byId]) {
    const [from, to] = [normalizeContainerNumber(pair.from), normalizeContainerNumber(pair.to)];
    if (from === to || !had.has(from) || !numbers.has(to) || out.has(to) || [...out.values()].includes(from)) continue;
    out.set(to, from);
  }
  // A number still listed as it was is another container than the one it is said to have become.
  for (const [to, from] of out) if (numbers.has(from) && !out.has(from)) out.delete(to);
  return out;
}

/**
 * Whether a save that does not say what it started from (an old page) would take off a container, or change a seal that
 * is there: it may be older than both, and the seal may be the one the warehouse closed the container with (MJ30-2624).
 */
function losesContainers({ lines, renamed }: ContainerChange, now: readonly MasterContainer[]): boolean {
  return now.some((c) => {
    const number = normalizeContainerNumber(c.containerNumber);
    const line = lines.find((l) => (renamed.get(normalizeContainerNumber(l.containerNumber)) ?? normalizeContainerNumber(l.containerNumber)) === number);
    return !line || (!!c.sealNumber.trim() && line.sealNumber.trim() !== c.sealNumber.trim());
  });
}

/** Why shipments were not put on a master job, as its details say it to the screen; every one of them is named. */
type NotLinkedReason = "deleted" | "moved" | "not_allowed" | "does_not_fit" | "cancelled" | "short_shipped" | "invoiced";
const notLinked = (err: APIError, reason: NotLinkedReason, shipments: readonly { id: string; jobNumber: string }[]) =>
  err.withDetails({ notLinked: { reason, shipments: shipments.map(({ id, jobNumber }) => ({ id, jobNumber })) } });
const isOrAre = (list: readonly unknown[]) => (list.length === 1 ? "is" : "are");
const jobsOf = (list: readonly { jobNumber: string }[]) => list.map((s) => s.jobNumber).join(", ");

/** At most this many shipments are put on a master job at once (the endpoint caps it too). */
export const MASTER_JOB_LINK_MAX = 500;

/** The master job a shipment was on, null for none, as the person's screen showed it. */
export interface MasterJobSeen {
  shipmentId: string;
  masterJobId: string | null;
}

/** Who puts shipments on a master job, when it is a person's own link: held to each shipment's rule, and asked about cancelled and Short-shipped ones. */
export interface LinkOptions {
  editor?: MasterJobEditor;
  cancelledConfirmed?: boolean;
  /** The person said to put on it those that did not sail in its container too. */
  confirmShortShipped?: boolean;
  /** Where the screen showed the shipments: one on another master job by now refuses the link. */
  expected?: readonly MasterJobSeen[];
}

/** What came with a save that was read off a document (lib/writtenValues): the values the user saw, and that blanks are not written. */
export interface MasterJobSaveOptions {
  /** Field to the value the user saw, "" for an empty one: another value by now refuses the save (aborted, details { changed }). */
  expected?: Record<string, string>;
  fromReading?: boolean;
  /** The user was told that another master job has this Master B/L (the refusal's details) and wants it on this one too. */
  confirmDuplicateMasterBol?: boolean;
  /** The user was told which containers are not on a shipment they are assigned to (the refusal's details) and makes it a Full Load all the same. */
  confirmMissingContainers?: boolean;
  /**
   * Written in the same transaction, the master job and its shipments held, only when the save changes something: the
   * same save sent again adds nothing more. In `tx` alone: it runs again after a deadlock.
   */
  alsoWrite?: (tx: Tx) => Promise<void>;
}

/** Rows as they were read and as they are under the lock: the same ones, none changed since. */
type Stamped = { id: string; updatedAt: Date };
const unchanged = (before: readonly Stamped[], now: readonly Stamped[]): boolean => {
  const stamps = (rows: readonly Stamped[]) => rows.map((r) => `${r.id}:${r.updatedAt?.getTime()}`).sort().join();
  return stamps(before) === stamps(now);
};

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

/** A master job's container rows as they are, to tell under the lock whether they were changed since (its shipments': cargoStateOf). */
const stateOf = (rows: readonly MasterJobContainerRecord[]) =>
  rows.map((r) => JSON.stringify([r.id, r.containerNumber, r.sealNumber, r.type, r.updatedAt?.getTime(), r.shipmentIds])).sort().join();

/** A shipment as it was read before it was put on a master job, and its update (null for nothing to copy). */
interface Joining {
  shipment: ShipmentRecord;
  update: PreparedUpdate | null;
}

/**
 * The shipments' updates worked out in the tries of one save: a shipment nobody changed since, given the same values, is
 * not worked out again - so the next try of a save with hundreds of them takes no longer than what really changed.
 */
class PreparedHouses {
  private readonly known = new Map<string, { of: string; update: PreparedUpdate }>();
  private email?: Promise<string>;

  /** The e-mail of the person saving, looked up once for all shipments and tries, and only when a shipment needs it. */
  emailOf(userId: string): () => Promise<string> {
    return () => (this.email ??= userEmailOf(userId));
  }

  /** The shipments' containers or cargo lines changed, which leaves their updatedAt alone: all are worked out anew. */
  forget(): void {
    this.known.clear();
  }

  async get(house: ShipmentRecord, data: ShipmentUpdateData, companyId: string, userId: string, origin: "master_job" | undefined, extras: ReleaseExtras): Promise<PreparedUpdate> {
    const of = JSON.stringify([house.updatedAt?.getTime(), data, extras]);
    const had = this.known.get(house.id);
    if (had?.of === of) return had.update;
    const update = await shipmentService.prepareUpdate(house.id, companyId, data, userId, undefined, origin, undefined, extras);
    this.known.set(house.id, { of, update });
    return update;
  }
}

/** Tries `once` until it writes (it answers null when something changed while it was worked out); null when it never did. */
async function untilWritten<T>(once: () => Promise<T | null>): Promise<T | null> {
  for (let i = 0; i < TURN_TRIES; i++) {
    const written = await once().catch((err: unknown) => {
      if (isDeadlock(err)) return null;
      throw err;
    });
    if (written !== null) return written;
    await new Promise((done) => setTimeout(done, Math.random() * Math.min(TURN_WAIT_MS, 10 * (i + 1))));
  }
  return null;
}

/** A shipment whose tax date changes was asked about with the others (invoicedTaxDateChanges), and is not invoiced. */
const askedInvoiced = (shipment: ShipmentRecord, synced: ReturnType<typeof syncedShipmentData>) => (changesTaxDate(shipment, synced) ? { invoiced: false } : {});

/** Said when a deletion is taken back and the master job's sailing has got another one meanwhile (restoreDeleted). */
const OFF_ITS_SAILING = "It is no longer on its Co-Loading sailing: that one got another Master Job meanwhile.";

/** What a new master job starts with besides its Master B/L: its fields, checked as a save's are. */
export interface NewMasterJobValues {
  fields?: MasterJobUpdate;
  fromReading?: boolean;
}

// A master job before anything is written on it: what a new one's fields are checked against.
const BLANK_MASTER_JOB = { mczNumber: "The master job", freightMode: "", loadType: "", personInCharge: "", holidayCover: "" } as MasterJobRecord;

const goneRefusal = (mczNumber: string) => `${mczNumber} was not found, it may have been deleted meanwhile: choose another master job`;

/** What keeps a master job from being deleted, here and in the other services. */
interface HangsOn {
  shipments: number;
  /** Of those shipments, the cancelled ones: its page does not count them. */
  cancelled?: number;
  documents: number;
  costs: number;
  /** Shipments that left it and still carry a share of its costs: billed ones, and those it could not be taken off. */
  billed: readonly { jobNumber: string }[];
  unshared: readonly { jobNumber: string }[];
  /** The warehouse containers made from it. */
  containers: readonly { number: string }[];
}

/** Why a master job can't be deleted, everything at once, or null. */
function deleteRefusal(mczNumber: string, h: HangsOn): string | null {
  const count = (n: number, one: string) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${one}s`]);
  const cancelled = h.cancelled ?? 0;
  const has = [...count(h.shipments - cancelled, "shipment"), ...count(cancelled, "cancelled shipment"), ...count(h.costs, "cost"), ...count(h.documents, "document")];
  const hasText = has.length > 1 ? `${has.slice(0, -1).join(", ")} and ${has.at(-1)}` : has[0];
  const jobs = (list: readonly { jobNumber: string }[]) => list.map((s) => s.jobNumber || "a shipment").join(", ");
  const more: string[] = [];
  if (h.billed.length > 0) {
    const [is, carries, its] = h.billed.length === 1 ? ["is", "carries", "its invoice"] : ["are", "carry", "their invoices"];
    more.push(`${jobs(h.billed)} left it but ${is} billed and still ${carries} a share of its costs: credit ${its} first`);
  }
  if (h.unshared.length > 0) more.push(`a share of its costs could not be taken off ${jobs(h.unshared)} yet: try again later`);
  if (h.containers.length > 0) {
    const numbers = h.containers.map((c) => c.number).join(", ");
    more.push(h.containers.length === 1 ? `the warehouse container ${numbers} was made from it` : `the warehouse containers ${numbers} were made from it`);
  }
  if (more.length > 0) return `${mczNumber} can't be deleted: ${[...(hasText ? [`it has ${hasText}`] : []), ...more].join("; ")}`;
  return hasText ? `${mczNumber} is not empty: it has ${hasText}. Only a master job with no shipments, costs or documents can be deleted` : null;
}

class MasterJobService {
  /** The main search (the top bar): the newest live master jobs these words find, with their house counts, and how many in all. */
  async searchMain(companyId: string, search: string, limit: number): Promise<SearchMasterJobsResponse> {
    const { rows, total } = await masterJobRepository.searchMain(companyId, search, limit);
    const ids = rows.map((r) => r.id);
    const [counts, kinds] = await Promise.all([masterJobRepository.shipmentCounts(ids, companyId), masterJobHouseKindsRepository.ofMasterJobs(ids, companyId)]);
    return {
      items: rows.map((r) => {
        // An old carrier code's place text, as a sea job shows it (mock test S21-041), by the master
        // job's mode or else its houses' (as toItem); stored as it is.
        const mode = r.freightMode || masterJobMode("", kinds.get(r.id) ?? []);
        return {
          id: r.id,
          mczNumber: r.mczNumber,
          masterBolNumber: r.masterBolNumber,
          vessel: r.vessel,
          voyage: r.voyage,
          pol: seaPortText(r.pol, mode),
          pod: seaPortText(r.pod, mode),
          shipmentCount: counts.get(r.id) ?? 0,
          freightMode: mode,
        };
      }),
      total,
    };
  }

  /** Every live master job of the company, however many: the list, its search and its export are made on what this answers. */
  async list(companyId: string): Promise<MasterJobItem[]> {
    const [rows, houses] = await Promise.all([masterJobRepository.listAll(companyId), masterJobHouseKindsRepository.ofCompany(companyId)]);
    const standings = await masterJobStandings(rows, companyId, { everyOne: true });
    return rows.map((r) => {
      const kinds = houses.get(r.id) ?? [];
      return toItem(r, kinds.reduce((n, k) => n + (isCancelledStatus(k.status) ? 0 : k.shipments), 0), kinds, standings.get(r.id)!);
    });
  }

  // A master job's item with its houses' Load Types and Freight Mode, read for it alone.
  private async itemOf(row: MasterJobRecord, companyId: string): Promise<MasterJobItem> {
    const [count, kinds, standings] = await Promise.all([
      this.countShipments(row.id, companyId),
      masterJobHouseKindsRepository.ofMasterJobs([row.id], companyId),
      masterJobStandings([row], companyId),
    ]);
    return toItem(row, count, kinds.get(row.id) ?? [], standings.get(row.id)!);
  }

  async get(id: string, companyId: string): Promise<MasterJobDetail> {
    const row = await this.require(id, companyId);
    const [houses, containers, behind, standings, warehouseContainers, handoverNote] = await Promise.all([
      shipmentRepository.findByMasterJobId(id, companyId),
      masterJobContainerRepository.listByMasterJobId(id, companyId),
      coLoadingSailingRepository.leftBehindOf(id, companyId),
      masterJobStandings([row], companyId),
      warehouseContainersOf(row),
      masterJobHistoryService.noteOf(row),
    ]);
    const houseIds = houses.map((h) => h.id);
    const [houseContainers, houseItems, houseDimensions] = await Promise.all([
      containerRepository.listByShipmentIds(houseIds, companyId),
      cargoItemRepository.listByShipmentIds(houseIds, companyId),
      cargoDimensionRepository.listByShipmentIds(houseIds, companyId),
    ]);
    const of = <T extends { shipmentId: string }>(rows: T[], shipmentId: string) => rows.filter((r) => r.shipmentId === shipmentId);
    // A Full Load master job shows its houses' containers live; any other load
    // type keeps its own list, assigned out to the houses. An assignment to a
    // shipment that has since left the master job or was archived is not shown.
    const onMasterJob = new Set(houseIds);
    const masterContainers =
      row.loadType === FULL_LOAD
        ? containersFromHouses(houseContainers)
        : containers.map((c) => ({ ...toMasterContainerLine(c), shipmentIds: c.shipmentIds.filter((s) => onMasterJob.has(s)) }));
    const shipments: MasterJobShipmentItem[] = houses
      .sort((a, b) => compareJobNumbers(a.jobNumber, b.jobNumber))
      .map((h) => ({
        id: h.id,
        jobNumber: h.jobNumber,
        customer: h.customer,
        houseBolNumber: h.houseBolNumber,
        shipper: h.shipper,
        consignee: h.consignee,
        tradeDirection: h.tradeDirection,
        status: h.status,
        loadType: h.loadType,
        freightMode: h.freightMode,
        containerNumber: houseContainers
          .filter((c) => c.shipmentId === h.id && c.containerNumber)
          .map((c) => c.containerNumber)
          .join(", "),
        personInCharge: h.personInCharge,
        holidayCover: h.holidayCover,
        leftBehind: behind.has(h.id),
        ...cargoItemOf(houseCargo(h, of(houseContainers, h.id), of(houseItems, h.id), of(houseDimensions, h.id))),
      }));
    // A Full Load has nothing to compare: its containers are the shipments' own.
    const differences =
      row.loadType === FULL_LOAD
        ? []
        : await Promise.all(
            shipments.map(async (s) => {
              const own = of(houseContainers, s.id).map(toContainerLine);
              return containerDifferences(s, own, masterContainers, await this.formerNumbersOf(s.id, companyId, own, masterContainers));
            }),
          );
    return {
      masterJob: toItem(row, houses.filter((h) => !isCancelledStatus(h.status)).length, houses, standings.get(row.id)!),
      containers: masterContainers,
      shipments,
      containerDifferences: differences.flat(),
      warehouseContainers,
      handoverNote,
    };
  }

  // MCZ numbers are a per-company sequence over all rows incl. archived ones,
  // so a number is never reused.
  // `fromShipmentIds`: the houses it is made for (the Master Job dialog's choice, linked right after).
  // It starts with what they all agree on (User Council O10, owner's answer Q6) instead of blank,
  // so the operator does not type it again, and linking them changes nothing on any of them; its
  // Load Type gives the number its letters at once. Ids that are no live shipment of the company
  // are left out - unless a person makes it for them (`options.editor`): then what would refuse the link
  // right after refuses here, or an empty master job stayed behind. `tx`: the transaction it is stored in, with what else that one writes.
  async create(companyId: string, userId?: string, fromShipmentIds: readonly string[] = [], start: NewMasterJobValues = {}, options: LinkOptions = {}, tx?: Tx): Promise<MasterJobItem> {
    const values = await this.startingValues(start);
    // Who created it, by e-mail as on a shipment ("" when the user can't be looked up).
    const createdBy = userId ? await userEmailOf(userId) : "";
    const ids = [...new Set(fromShipmentIds)].filter(isUuid);
    const houses = await masterJobRepository.liveShipmentsByIds(companyId, ids);
    if (options.editor) {
      const missing = [...new Set(fromShipmentIds)].filter((id) => !houses.some((h) => h.id === id.toLowerCase()));
      if (missing.length > 0) await this.refuseMissing(missing, companyId);
      await this.refuseMoved(houses, companyId, options);
      await this.refuseNotAllowed(houses, options.editor);
    }
    // Refused here, before a number is used: shipments that can't be on one master job (MJ30-1462).
    this.assertKindFits({ ...BLANK_MASTER_JOB, ...values, mczNumber: "the new master job" }, [], houses);
    this.askAboutCancelled(houses, "the new master job", options);
    // A cancelled one has no say in it, unless there is no other.
    const going = houses.filter((h) => !isCancelledStatus(h.status));
    return newItem(await masterJobRepository.createWithMczNumber(companyId, createdBy, { ...(await this.maker(start, userId)), ...agreedHouseValues(going.length ? going : houses), ...values }, tx, userId ?? null));
  }

  /**
   * The master job of a Master B/L (a pre-alert's reading): the live one that has it already -
   * read twice, a pre-alert goes under the same master job - else a new one holding it. Without a
   * Master B/L, a new one, starting with what the houses it is made for agree on (create).
   * `start`: the fields a new one starts with, checked before it is made. The one found is answered
   * as it is, none of them written onto it: that is a save of its own (update), held to its houses'
   * rules and to what the user saw.
   */
  async createForMasterBol(
    companyId: string,
    masterBol: string,
    userId?: string,
    fromShipmentIds: readonly string[] = [],
    start: NewMasterJobValues = {},
    options: LinkOptions = {},
  ): Promise<{ masterJob: MasterJobItem; reused: boolean }> {
    assertMaxChars(masterBol.trim(), MASTER_BOL_MAX, "Master B/L");
    // Signs alone ("---") are no number to find one by, but they are stored as typed, as a later save stores them.
    if (!billOfLadingKey(masterBol)) {
      const fields = masterBol.trim() ? { ...start.fields, masterBolNumber: masterBol } : start.fields;
      return { masterJob: await this.create(companyId, userId, fromShipmentIds, { ...start, fields }, options), reused: false };
    }
    const values = await this.startingValues(start);
    const createdBy = userId ? await userEmailOf(userId) : "";
    const { row, reused } = await masterJobRepository.findOrCreateForMasterBol(companyId, masterBol, createdBy, { ...(await this.maker(start, userId)), ...values }, userId ?? null);
    return { masterJob: reused ? await this.itemOf(row, companyId) : newItem(row), reused };
  }

  /** Whoever makes a master job handles it (Council Outlay 17, D9), unless another user, or nobody (""), was said. A superadmin is no user of the company. */
  private async maker({ fields }: NewMasterJobValues, userId?: string): Promise<MasterJobUpdate> {
    if (!userId || fields?.personInCharge !== undefined) return {};
    const user = (await companyUsers()).find((u) => u.id === userId);
    return user ? { personInCharge: storedEmail(user.email) } : {};
  }

  // A new master job's fields, checked by a save's own rules before a number is used.
  private async startingValues(start: NewMasterJobValues): Promise<MasterJobUpdate> {
    const { clean } = await this.checkedFields(BLANK_MASTER_JOB, start.fields ?? {}, undefined, start.fromReading);
    // A date left blank is simply not there.
    return Object.fromEntries(Object.entries(clean).filter(([, value]) => value != null && value !== "")) as MasterJobUpdate;
  }

  /** A save's fields as they are stored, checked against the master job as it is: lists, people, parties, dates and times. */
  private async checkedFields(
    existing: MasterJobRecord,
    given: MasterJobUpdate,
    editor?: MasterJobEditor,
    fromReading?: boolean,
  ): Promise<{ data: MasterJobUpdate; clean: Record<string, unknown> }> {
    const sent = tidyText(given, existing, fromReading);
    const refusal = masterJobFieldsRefusal(sent as Record<string, unknown>, existing);
    if (refusal) throw APIError.invalidArgument(refusal);
    // A Freight Mode is one of the list, in its spelling; one kept from before the list is saved again as it is.
    const mode = typeof sent.freightMode === "string" ? listedChoice("freightMode", sent.freightMode, existing.freightMode) : null;
    if (mode && "refusal" in mode) throw APIError.invalidArgument(mode.refusal);
    const data: MasterJobUpdate = mode ? { ...sent, freightMode: mode.value } : sent;
    // The same one in other letters (one stored before the list was checked) is its spelling put right, no change.
    if (isLoadTypeChange(existing.loadType, data.loadType ?? undefined) && data.loadType!.toLowerCase() !== existing.loadType.trim().toLowerCase()) {
      throw APIError.failedPrecondition(`Load Type is already ${loadTypeLabel(existing.loadType, data.freightMode ?? existing.freightMode)} and can't be changed`);
    }
    const clean: Record<string, unknown> = { ...data };
    // The same Load Type sent back is no change: it is not written onto the houses again, where it
    // would turn a house of another filling (linked before the rule) into this one.
    if (existing.loadType.trim() && clean.loadType === existing.loadType) delete clean.loadType;
    await resolveParties(clean);
    await this.checkPeople(existing, clean, editor);
    assertTimes(clean);
    const today = businessDay(new Date());
    for (const [key, label] of Object.entries(DATE_FIELDS)) {
      const day = clean[key];
      if (day === "") clean[key] = null;
      if (typeof day !== "string" || day === "") continue;
      // Values read off a document reach here too; refuse a non-date instead of failing in the DB.
      if (!isRealYmd(day)) throw APIError.invalidArgument(`${key} must be a date as "YYYY-MM-DD"`);
      const far = day === (existing as Record<string, unknown>)[key] ? null : yearRefusal(label, day, today);
      if (far) throw APIError.invalidArgument(far);
    }
    const future = actualDayRefusal(clean, existing, today);
    if (future) throw APIError.invalidArgument(future);
    // The carrier's release says what has happened, as a shipment's own does.
    for (const key of BL_DATE_FIELDS) {
      const early = typeof clean[key] === "string" ? blDateRefusal(CARRIER_BL_DATES[key], clean[key], (existing as Partial<MasterJobRecord>)[key], today) : null;
      if (early) throw APIError.invalidArgument(early);
    }
    clearStaleTimes(clean, existing);
    return { data, clean };
  }

  // `editor`: the person saving, when it is their edit (the Master Jobs page, and a date or vessel
  // from a house's Tracking tab: an event recorded or confirmed, a notice kept). A save that writes
  // a house's details is held to that house's rule, all houses before any is written. Left out only
  // by the app's own writes, which aren't held to it.
  //
  // One save is one whole: worked out from what was read, then written - the master job and every
  // house - in one transaction that holds them all (masterJobRepository.turn). Anything of it changed
  // in between has it worked out anew, so it is never written over what it did not see.
  async update(id: string, companyId: string, sent: MasterJobUpdate, userId: string, editor?: MasterJobEditor, options: MasterJobSaveOptions = {}): Promise<MasterJobItem> {
    const prepared = new PreparedHouses();
    const row = await untilWritten(() => this.saveOnce(id, companyId, sent, userId, editor, options, prepared));
    if (row) return this.itemOf(row, companyId);
    throw APIError.aborted(changedRefusal((await this.require(id, companyId)).mczNumber));
  }

  /** One try of a save; null when the master job or a house of it changed while it was worked out, and nothing is written. */
  private async saveOnce(
    masterJobId: string,
    companyId: string,
    sent: MasterJobUpdate,
    userId: string,
    editor: MasterJobEditor | undefined,
    options: MasterJobSaveOptions,
    prepared: PreparedHouses,
  ): Promise<MasterJobRecord | null> {
    const existing = await this.require(masterJobId, companyId);
    const { id } = existing;
    const { expected } = options;
    // The values the user saw: one changed since is not written over. Asked first, before anything else about the
    // values is refused (a Load Type a colleague chose meanwhile), and again under the lock.
    const judge = (now: MasterJobRecord, written: Record<string, unknown>, on: readonly HouseKind[]) => {
      if (!expected) return;
      const place = (field: string, value: string) => (field === "pol" || field === "pod" ? seaPortText(value, masterJobMode(now.freightMode, on)) : value);
      const changed = changedSince(expected, written, now, place);
      if (changed.length > 0) throw APIError.aborted(changedRefusal(existing.mczNumber)).withDetails({ changed });
    };
    if (expected) judge(existing, { ...tidyText(sent, existing, options.fromReading) }, await shipmentRepository.findByMasterJobId(id, companyId));
    const { data, clean } = await this.checkedFields(existing, sent, editor, options.fromReading);
    // The master job wins: every synced field in this save is written onto the houses. A
    // house that is invoiced can't take a new ATA / ATD, so all houses are checked before
    // anything is written — the save goes through for all of them or for none.
    const synced = syncedShipmentData(existing, clean);
    const houses = Object.keys(synced).length > 0 ? await shipmentRepository.findByMasterJobId(id, companyId) : [];
    // The Load Type is written onto the houses: one of another filling would be turned into this one
    // (lib/masterJobKind). Checked for one that is written only - it locks once set, and the same one
    // sent back (a document reading's MBL save sends it again) is no change to check.
    // Named by the master job's mode - with none, its houses' one, as the screens name it (n31).
    const kindProblem =
      clean.loadType && data.loadType
        ? loadTypeKindProblem(existing.mczNumber, data.loadType, houses, masterJobMode(data.freightMode ?? existing.freightMode, houses))
        : null;
    if (kindProblem) throw APIError.failedPrecondition(kindProblem);
    // Its Freight Mode set or changed: no shipment on it of another mode (lib/masterJobKind masterModeProblem).
    const modeChanged = data.freightMode !== undefined && (data.freightMode ?? "").trim().toLowerCase() !== (existing.freightMode ?? "").trim().toLowerCase();
    const modeHouses = modeChanged ? (houses.length ? houses : await shipmentRepository.findByMasterJobId(id, companyId)) : [];
    const modeProblem = modeChanged ? masterModeProblem(existing.mczNumber, data.freightMode, modeHouses) : null;
    if (modeProblem) throw APIError.failedPrecondition(modeProblem);
    await this.assertFitsItsSailing(existing, clean);
    // A Full Load has its containers from its shipments: one of its own nobody has would be gone from the page (MJ30-1096).
    if (clean.loadType === FULL_LOAD && existing.loadType !== FULL_LOAD) {
      const on = new Set(houses.map((h) => h.id));
      const list = (await masterJobContainerRepository.listByMasterJobId(id, companyId)).map(toMasterContainerLine).map((c) => ({ ...c, shipmentIds: c.shipmentIds.filter((s) => on.has(s)) }));
      const loose = list.filter((c) => c.shipmentIds.length === 0).map((c) => c.containerNumber);
      const kind = loadTypeLabel(FULL_LOAD, masterJobMode(data.freightMode ?? existing.freightMode, houses));
      if (loose.length > 0) {
        const one = loose.length === 1;
        throw APIError.failedPrecondition(
          `${existing.mczNumber} can't become ${kind} yet: ${loose.join(", ")} ${one ? "has" : "have"} no shipment. Assign ${one ? "it" : "each"} to one or remove ${one ? "it" : "them"} first`,
        ).withDetails({ unassignedContainers: loose });
      }
      const { gone, missing } = await this.goneFromShipments(list, houses, companyId);
      if (gone.length > 0) {
        const [is, it] = gone.length === 1 ? ["is", "it"] : ["are", "them"];
        throw APIError.failedPrecondition(`${existing.mczNumber} can't become ${kind} yet: ${gone.join(", ")} ${is} not on the shipment any more. Add ${it} there again or remove ${it} from Container Details first`);
      }
      // Still on another of its shipments: it goes on, once the person knows which shipment is left without it.
      if (editor && missing.length > 0 && !options.confirmMissingContainers) {
        throw APIError.failedPrecondition(
          `Nothing was saved: ${missing.map((m) => `${m.containerNumber} is not on ${m.jobNumber} any more`).join(", ")}. As ${kind} the containers are those of the shipments: set the Load Type on MBL Details to confirm it, or add ${missing.length === 1 ? "it" : "them"} there first`,
        ).withDetails({ missingOnShipments: missing });
      }
    }
    // One left behind keeps its own vessel and days (lib/masterJobSync withoutBoxFacts).
    const behind = houses.length ? await coLoadingSailingRepository.leftBehindOf(id, companyId) : new Set<string>();
    const syncedOf = (house: ShipmentRecord) => {
      const its = withoutOwnDaysTimes(synced, existing, house);
      return behind.has(house.id) ? withoutBoxFacts(its) : withWholeVessel(its, existing, house);
    };
    const written = houses.filter((h) => Object.keys(syncedOf(h)).length > 0);
    const locked = await this.invoicedTaxDateChanges(written, syncedOf, companyId);
    if (locked.length > 0) {
      throw APIError.failedPrecondition(
        `ATA / ATD can't change: ${jobsOf(locked)} ${locked.length === 1 ? "is" : "are"} already invoiced — credit the invoice first`,
      );
    }
    if (editor && touchesDetails(synced)) await this.assertMayChangeHouses(written, editor, prepared);
    // The Load Type names the reference (lib/masterJobNumber), in the same write. It locks once
    // set, so a master job goes from its plain MCZ to its letters only once.
    if (data.loadType) clean.mczNumber = masterJobNumberFor(existing.mczNumber, data.loadType);
    // A Master B/L another live master job has is saved once the person confirmed it (owner's decision, 24 Dec 2026).
    const bol = String(clean.masterBolNumber ?? "");
    const newBol = editor && !options.confirmDuplicateMasterBol && billOfLadingKey(bol) !== billOfLadingKey(existing.masterBolNumber) ? bol : "";
    const updates: PreparedUpdate[] = [];
    const hadInvoice = await this.askedHadInvoice(written, syncedOf);
    // In the order of their ids, as every write of many shipments (repositories/rowLocks).
    for (const house of [...written].sort(byId)) {
      // The synced keys are shipment columns; blanks clear them (null on a date).
      const values = syncedOf(house);
      updates.push(await prepared.get(house, values as ShipmentUpdateData, companyId, userId, "master_job", { judgedByMasterJob: true, ...askedInvoiced(house, values), ...hadInvoice(house) }));
    }
    const judged = houses.length ? houses : modeHouses;
    const housesMatter = Object.keys(synced).length > 0 || modeChanged;
    const row = await masterJobRepository.turn(
      id,
      companyId,
      houses.map((h) => h.id),
      async (tx, now) => {
        if (!now) throw APIError.notFound("Master job not found");
        judge(now, { ...data, ...clean }, judged);
        if (!unchanged([existing], [now])) return null;
        if (housesMatter && !unchanged(judged, await shipmentRepository.findByMasterJobId(id, companyId, tx))) return null;
        if (houses.length && !sameIds(behind, await coLoadingSailingRepository.leftBehindOf(id, companyId, tx))) return null;
        const other = newBol ? await masterJobRepository.liveByMasterBol(companyId, newBol, id, tx) : null;
        if (other) {
          throw APIError.failedPrecondition(
            `Master B/L ${newBol} is on ${other.mczNumber} already, so nothing was saved: confirm it to have it on both master jobs`,
          ).withDetails({ duplicateMasterBol: other });
        }
        const saved = await masterJobRepository.updateForCompany(id, companyId, clean as MasterJobUpdate, tx);
        if (!saved) throw APIError.notFound("Master job not found");
        const changes = fieldChanges(now, saved);
        await masterJobHistoryRepository.add(tx, { companyId, masterJobId: id, userId }, changes);
        for (const update of updates) await update.write(tx);
        if (changes.length > 0) await options.alsoWrite?.(tx);
        return saved;
      },
      newBol,
    );
    if (row) await this.finishAll(id, updates);
    return row;
  }

  // What follows the commit of the houses' writes (pushes, the customers' figures, a Co-Loading box). The save stands
  // whatever becomes of it, so one that fails neither stops the others nor makes the answer an error.
  private async finishAll(masterJobId: string, updates: readonly (Pick<PreparedUpdate, "finish"> | null)[]): Promise<void> {
    for (const update of updates) {
      await update?.finish().catch((err: unknown) => log.warn(err, "master job: what follows a shipment's save was not done", { masterJobId }));
    }
  }

  /**
   * Saves the master job's containers and copies them onto its shipments, all or nothing. `expected`: the containers
   * the page started from; others by now (a colleague's save, the seal from the warehouse) refuse this one, nothing
   * stored, with the ones there are in the details. `renamed`: corrected numbers (renamedContainers).
   */
  async setContainers(
    id: string,
    companyId: string,
    sent: MasterJobContainerLine[],
    userId: string,
    editor?: MasterJobEditor,
    expected?: MasterJobContainerLine[],
    renamed: readonly { from: string; to: string }[] = [],
  ): Promise<MasterJobDetail> {
    checkedNumbers(sent);
    const lines = sent.map((l) => ({ ...l, containerNumber: normalizeContainerNumber(l.containerNumber), sealNumber: l.sealNumber.trim(), type: l.type.trim() }));
    await this.saveContainers(id, companyId, userId, editor, async (now, onMasterJob) => {
      const change = { lines, renamed: renamedContainers(lines, now, renamed) };
      if (editor) await this.refuseLeftAssignments(change, onMasterJob, expected ?? [], companyId, now);
      // An assignment to a shipment that left meanwhile is not shown, so it is not compared either.
      const stale = expected
        ? !sameMasterContainers(expected.map((c) => ({ ...c, shipmentIds: c.shipmentIds.filter((h) => onMasterJob.has(h)) })), now)
        : !!editor && losesContainers(change, now);
      if (stale) throw APIError.aborted(MASTER_CONTAINERS_CHANGED).withDetails({ containers: now });
      return change;
    });
    return this.get(id, companyId);
  }

  /**
   * Refuses a container given to a shipment that is not on the master job any more (MJ31-1376): it would not get it. One
   * `expected` had there already was given before the shipment left, and only goes with it.
   */
  private async refuseLeftAssignments(change: ContainerChange, onMasterJob: ReadonlySet<string>, expected: readonly MasterJobContainerLine[], companyId: string, now: MasterJobContainerLine[]): Promise<void> {
    const had = new Map(expected.map((c) => [normalizeContainerNumber(c.containerNumber), c.shipmentIds]));
    const left = new Set(change.lines.flatMap((l) => l.shipmentIds.filter((s) => !onMasterJob.has(s) && !had.get(change.renamed.get(l.containerNumber) ?? l.containerNumber)?.includes(s))));
    if (left.size === 0) return;
    const jobs = (await shipmentRepository.jobNumbersEvenDeleted([...left].filter(isUuid), companyId)).map((s) => s.jobNumber);
    const who = jobs.length > 0 ? `${jobs.join(", ")} ${jobs.length === 1 ? "is" : "are"}` : "A shipment is";
    throw APIError.aborted(`${who} not on the master job any more, so nothing was saved: choose the shipments again and save again`).withDetails({ containers: now });
  }

  /** The live master jobs that name the company as Shipper or Consignee, and as which of them, as the master job's page words it. */
  async partyUseOf(companyId: string, customerId: string): Promise<{ mczNumbers: string[]; roles: string[] }> {
    const rows = isUuid(customerId) ? await masterJobRepository.namingParty(companyId, customerId) : [];
    const roles = [rows.some((r) => r.shipper) ? ["Shipper"] : [], rows.some((r) => r.consignee) ? ["Consignee"] : []].flat();
    return { mczNumbers: rows.map((r) => r.mczNumber), roles };
  }

  /**
   * The seal the warehouse closed a container with, onto that container alone, whatever else is saved meanwhile - and onto
   * every shipment that has it: a Full Load's list shows the seal of the first of them. Answers the seal it had, and those
   * its shipments had otherwise; null when the master job has no such container.
   */
  async setContainerSeal(id: string, companyId: string, containerNumber: string, seal: string, userId: string): Promise<{ previous: string; onShipments: ShipmentSeals } | null> {
    const number = normalizeContainerNumber(containerNumber);
    let previous: string | null = null;
    let onShipments: ShipmentSeals = [];
    await this.saveContainers(id, companyId, userId, undefined, (now, _onMasterJob, houseRows) => {
      const line = now.find((c) => normalizeContainerNumber(c.containerNumber) === number);
      previous = line?.sealNumber ?? null;
      if (!line) return null;
      const itsRows = houseRows.filter((r) => normalizeContainerNumber(r.containerNumber) === number && line.shipmentIds.includes(r.shipmentId));
      // One with none of its own is named too ("").
      onShipments = itsRows.flatMap((r) => (r.sealNumber.trim() !== line.sealNumber.trim() ? [{ shipmentId: r.shipmentId, seal: r.sealNumber.trim() }] : []));
      if ([line, ...itsRows].every((c) => c.sealNumber.trim() === seal)) return null;
      const sealed = (sealNumber: string) => now.map((c) => (c === line ? { ...c, sealNumber } : c));
      // As if none of them had been given a seal yet: the one the first has already still goes onto the others.
      return { lines: sealed(seal), given: sealed(""), renamed: new Map() };
    });
    return previous === null ? null : { previous, onShipments };
  }

  /**
   * The seal the warehouse gave a container, off it again: its close was voided there. Only while the container still holds
   * exactly that seal, and only off the shipments that hold it too - one typed since stays. A Full Load's container is its
   * shipments': off each that holds it, whatever is typed on another. `back`: what the office had
   * there before the close wrote over it, put back in its place (owner's decision, 30 Dec 2026). Answers the seal it had
   * ("" for none, and when the master job has no such container), and the shipments that have their own again.
   */
  async clearContainerSeal(id: string, companyId: string, containerNumber: string, seal: string, userId: string, back: { seal: string; onShipments: ShipmentSeals } = { seal: "", onShipments: [] }): Promise<{ previous: string; onShipments: ShipmentSeals }> {
    const number = normalizeContainerNumber(containerNumber);
    let held = "";
    let onShipments: ShipmentSeals = [];
    await this.saveContainers(id, companyId, userId, undefined, (now, _onMasterJob, houseRows, fullLoad) => {
      const line = now.find((c) => normalizeContainerNumber(c.containerNumber) === number);
      const holding = houseRows.filter((r) => normalizeContainerNumber(r.containerNumber) === number && r.sealNumber.trim() === seal);
      held = fullLoad && holding.length > 0 ? seal : (line?.sealNumber.trim() ?? "");
      onShipments = [];
      if (!line || held !== seal) return null;
      const only = new Set(holding.map((r) => r.shipmentId));
      onShipments = back.onShipments.filter((s) => only.has(s.shipmentId));
      // The office had the same one there: nothing changes.
      if (back.seal === seal && onShipments.length === 0) return null;
      const sealed = (sealNumber: string) => now.map((c) => (c === line ? { ...c, sealNumber } : c));
      return {
        lines: sealed(back.seal),
        given: sealed(seal),
        renamed: new Map(),
        only,
        ownSeals: { number, seals: new Map(onShipments.map((s) => [s.shipmentId, s.seal])) },
      };
    });
    return { previous: held, onShipments };
  }

  /**
   * Writes what `change` makes of the containers there are (null for nothing), with the master job and its shipments
   * held; worked out anew when any of them changed meanwhile.
   */
  private async saveContainers(
    masterJobId: string,
    companyId: string,
    userId: string,
    editor: MasterJobEditor | undefined,
    change: (now: MasterJobContainerLine[], onMasterJob: ReadonlySet<string>, houseRows: readonly ContainerRecord[], fullLoad: boolean) => ContainerChange | null | Promise<ContainerChange | null>,
  ): Promise<void> {
    const prepared = new PreparedHouses();
    const updates = await untilWritten(() => this.saveContainersOnce(masterJobId, companyId, userId, editor, change, prepared));
    if (!updates) throw APIError.aborted(MASTER_CONTAINERS_CHANGED);
    await this.finishAll(masterJobId, updates);
  }

  /** The numbers a shipment's containers had before (lib/masterJobSync); read only when one the master job gave it is not on it under its number. */
  private async formerNumbersOf(shipmentId: string, companyId: string, own: readonly ContainerLine[], given: readonly MasterContainer[]): Promise<Map<string, Set<string>>> {
    const numbers = new Set(own.map((l) => normalizeContainerNumber(l.containerNumber)));
    const missing = given.some((c) => c.shipmentIds.includes(shipmentId) && !numbers.has(normalizeContainerNumber(c.containerNumber)));
    if (!missing || own.length === 0) return new Map();
    const history = await shipmentAuditRepository.listByShipmentId(shipmentId, companyId, ["containers"], CONTAINER_HISTORY_READ);
    return formerContainerNumbers(history.map((h) => h.oldValue));
  }

  /** The containers taken off on a shipment they are assigned to: `gone` is on none of them any more, `missing` is still on another. */
  private async goneFromShipments(list: readonly MasterContainer[], houses: readonly ShipmentRecord[], companyId: string): Promise<{ gone: string[]; missing: { containerNumber: string; jobNumber: string }[] }> {
    const rows = await containerRepository.listByShipmentIds(houses.map((h) => h.id), companyId);
    const differences = await Promise.all(
      houses.map(async (h) => {
        const own = rows.filter((r) => r.shipmentId === h.id).map(toContainerLine);
        return containerDifferences(h, own, list, await this.formerNumbersOf(h.id, companyId, own, list));
      }),
    );
    const removed = differences.flat().filter((d) => d.removed);
    const gone = list.filter((c) => c.shipmentIds.every((s) => removed.some((d) => d.shipmentId === s && d.containerNumber === c.containerNumber))).map((c) => c.containerNumber);
    return { gone, missing: removed.filter((d) => !gone.includes(d.containerNumber)).map(({ containerNumber, jobNumber }) => ({ containerNumber, jobNumber })) };
  }

  /** One try of saveContainers; null when something changed while it was worked out, and nothing is written. */
  private async saveContainersOnce(
    masterJobId: string,
    companyId: string,
    userId: string,
    editor: MasterJobEditor | undefined,
    change: (now: MasterJobContainerLine[], onMasterJob: ReadonlySet<string>, houseRows: readonly ContainerRecord[], fullLoad: boolean) => ContainerChange | null | Promise<ContainerChange | null>,
    prepared: PreparedHouses,
  ): Promise<Pick<PreparedUpdate, "finish">[] | null> {
    const row = await this.require(masterJobId, companyId);
    const { id } = row;
    const houses = await shipmentRepository.findByMasterJobId(id, companyId);
    const houseIds = houses.map((h) => h.id);
    const onMasterJob = new Set(houseIds);
    // Before anything is worked out from them, to be compared under the lock.
    const cargo = await this.cargoStateOf(houseIds, companyId);
    const [stored, houseRows] = [await masterJobContainerRepository.listByMasterJobId(id, companyId), await containerRepository.listByShipmentIds(houseIds, companyId)];

    // What the houses carried before this save: on a Full Load that is the houses'
    // own containers, otherwise the master job's stored list.
    const fullLoad = row.loadType === FULL_LOAD;
    const previous: MasterJobContainerLine[] = fullLoad
      ? containersFromHouses(houseRows)
      : stored.map(toMasterContainerLine).map((c) => ({ ...c, shipmentIds: c.shipmentIds.filter((s) => onMasterJob.has(s)) }));
    const wanted = await change(previous, onMasterJob, houseRows, fullLoad);
    if (!wanted) return [];

    // Assignments may only name this master job's own houses.
    const lines = wanted.lines.map((l) => ({ ...l, shipmentIds: [...new Set(l.shipmentIds.filter((s) => onMasterJob.has(s)))] }));
    // A Full Load's container is its shipments': one nobody has could not be stored anywhere (MJ30-1087).
    const loose = fullLoad ? lines.filter((l) => l.shipmentIds.length === 0).map((l) => l.containerNumber) : [];
    if (loose.length > 0) {
      const kind = loadTypeLabel(FULL_LOAD, masterJobMode(row.freightMode, houses));
      const one = loose.length === 1;
      throw APIError.failedPrecondition(
        `${row.mczNumber} is a ${kind} master job, so every container needs a shipment: assign ${loose.join(", ")} to one or remove ${one ? "it" : "them"}. Nothing was saved`,
      ).withDetails({ unassignedContainers: loose });
    }

    const changed: { house: (typeof houses)[number]; own: ContainerLine[]; next: ContainerLine[] }[] = [];
    for (const house of houses) {
      if (wanted.only && !wanted.only.has(house.id)) continue;
      const own = houseRows.filter((c) => c.shipmentId === house.id).map(toContainerLine);
      const itsSeal = wanted.ownSeals?.seals.get(house.id);
      const itsLines = itsSeal === undefined ? lines : lines.map((l) => (normalizeContainerNumber(l.containerNumber) === wanted.ownSeals!.number ? { ...l, sealNumber: itsSeal } : l));
      const next = houseContainerLines(house.id, own, itsLines, wanted.given ?? previous, wanted.renamed, await this.formerNumbersOf(house.id, companyId, own, previous));
      if (next) changed.push({ house, own, next });
    }
    // A house whose containers this save changes is held to its rule, all of them before anything is stored.
    if (editor) await this.assertMayChangeHouses(changed.map((c) => c.house), editor, prepared);
    const updates: PreparedUpdate[] = [];
    for (const { house, own, next } of changed.sort((a, b) => byId(a.house, b.house))) {
      const { data, extras } = await this.containersWrite(house, companyId, own, next);
      updates.push(await prepared.get(house, data, companyId, userId, undefined, extras));
    }

    return masterJobRepository.turn(id, companyId, houseIds, async (tx, now) => {
      if (!now) throw APIError.notFound("Master job not found");
      if (!unchanged([row], [now]) || !unchanged(houses, await shipmentRepository.findByMasterJobId(id, companyId, tx))) return null;
      if (stateOf(stored) !== stateOf(await masterJobContainerRepository.listByMasterJobId(id, companyId, tx))) return null;
      if (cargo !== (await this.cargoStateOf(houseIds, companyId, tx))) {
        prepared.forget();
        return null;
      }
      // A Full Load has no list of its own (it is read from the houses), so nothing is stored.
      if (!fullLoad) await masterJobContainerRepository.replaceInTurn(tx, id, companyId, lines);
      const renamesOwed = await renameContainersInTurn(tx, { id, companyId }, wanted.renamed, { userId, role: editor?.role });
      const jobNumbers = new Map(houses.map((h) => [h.id, h.jobNumber]));
      await masterJobHistoryRepository.add(tx, { companyId, masterJobId: id, userId }, containerChanges(previous, lines, wanted.renamed, jobNumbers));
      const was = await recordedOfBoxes(tx, houseIds, companyId, fullLoad ? null : previous);
      for (const update of updates) await update.write(tx);
      await followBoxesInTurn(tx, id, companyId, hadContainers(houseIds, houseRows), userId, { corrected: new Map([...wanted.renamed].map(([to, from]) => [from, to])), was });
      // Sent after the commit; what can't go now is retried by the outbox's cron.
      return renamesOwed ? [...updates, { finish: async () => void (await deliverContainerRenames(id)) }] : updates;
    });
  }

  /**
   * Puts shipments on the master job, all of them or none; a refusal names those in the way in its details (notLinked).
   * `options`: of a person's own link; the app's own calls have judged that themselves.
   */
  async linkShipments(masterJobId: string, companyId: string, shipmentIds: string[], userId: string, options: LinkOptions = {}): Promise<MasterJobDetail> {
    if (shipmentIds.length > MASTER_JOB_LINK_MAX) throw APIError.invalidArgument(`At most ${MASTER_JOB_LINK_MAX} shipments at once`);
    const { id, mczNumber } = await this.require(masterJobId, companyId);
    await this.putOn(id, mczNumber, companyId, shipmentIds, userId, options);
    return this.get(id, companyId);
  }

  /** Puts a shipment on the master job with this MCZ number. One deleted meanwhile is refused, not made anew without its details. */
  async attachShipment(shipmentId: string, companyId: string, mczNumber: string, userId: string, options: LinkOptions = {}): Promise<void> {
    const masterJob = await masterJobRepository.findByMczNumber(mczNumber, companyId);
    if (!masterJob) throw APIError.notFound(goneRefusal(mczNumber));
    await this.putOn(masterJob.id, masterJob.mczNumber, companyId, [shipmentId], userId, options);
  }

  /**
   * Puts shipments on the master job and copies its values onto them, all of them or none (MJ30-3349): the links, the
   * values and the history are one transaction that holds the master job and the shipments (masterJobRepository.turn).
   * Whether they belong there is judged in it, so of two links at once the second sees the first (MJ30-1462). A
   * shipment moved off another master job is taken out of that one's container assignments, and carries its
   * containers no more (mock test 4765): with the new master job's assigned it would name both.
   */
  private async putOn(id: string, mczNumber: string, companyId: string, shipmentIds: readonly string[], userId: string, options: LinkOptions): Promise<void> {
    const prepared = new PreparedHouses();
    const joined = await untilWritten(() => this.putOnOnce(id, mczNumber, companyId, shipmentIds, userId, options, prepared));
    if (!joined) throw APIError.aborted(`${mczNumber} or a shipment was changed meanwhile, so nothing was linked: try again`);
    await this.finishAll(id, joined.map((j) => j.update));
    // They carry nothing of the master jobs they left; this one's costs reach them when its split is processed.
    await this.afterLeaving(joined.map((j) => j.shipment).filter((s) => s.masterJobId !== id), companyId, userId);
  }

  /** One try of putOn; null when the master job or one of the shipments changed while it was worked out, and nothing is written. */
  private async putOnOnce(id: string, mczNumber: string, companyId: string, shipmentIds: readonly string[], userId: string, options: LinkOptions, prepared: PreparedHouses): Promise<Joining[] | null> {
    const masterJob = await masterJobRepository.getByIdForCompany(id, companyId);
    if (!masterJob) throw APIError.aborted(goneRefusal(mczNumber));
    // Ids as they are stored; one that is no id is no shipment.
    const ids = [...new Set(shipmentIds.map((s) => s.toLowerCase()))];
    const live = new Map((await masterJobRepository.liveShipmentsByIds(companyId, ids.filter(isUuid))).map((s) => [s.id, s]));
    const missing = ids.filter((s) => !live.has(s));
    if (missing.length > 0) await this.refuseMissing(missing, companyId);
    const shipments = ids.map((s) => live.get(s)!);
    const found = new Set(ids);
    const others = (on: readonly ShipmentRecord[]) => on.filter((h) => !found.has(h.id));
    await this.refuseMoved(shipments.filter((s) => s.masterJobId !== id), companyId, options);
    if (options.editor) await this.refuseNotAllowed(shipments, options.editor, prepared);
    this.assertKindFits(masterJob, others(await shipmentRepository.findByMasterJobId(id, companyId)), shipments);
    if (options.editor) await this.assertFitTheSailing(masterJob, shipments.filter((s) => s.masterJobId !== id));
    // One left behind keeps its own vessel and days (lib/masterJobSync withoutBoxFacts).
    const behind = await coLoadingSailingRepository.leftBehindOf(id, companyId);
    const synced = syncedShipmentData(masterJob);
    const syncedOf = (shipment: ShipmentRecord) => (behind.has(shipment.id) ? withoutBoxFacts(synced) : withWholeVessel(synced, masterJob, shipment));
    // An invoiced shipment can't take the master job's ATA / ATD (its tax date).
    const locked = await this.invoicedTaxDateChanges(shipments, syncedOf, companyId);
    if (locked.length > 0) {
      throw notLinked(
        APIError.failedPrecondition(
          `${jobsOf(locked)} ${locked.length === 1 ? "is already invoiced, so it" : "are already invoiced, so they"} can't take this master job's ATA / ATD — credit the invoice first; none of the shipments was linked`,
        ),
        "invoiced",
        locked,
      );
    }
    // Asked last, with nothing else in the way.
    const joins = shipments.filter((s) => s.masterJobId !== id);
    this.askAboutCancelled(joins, masterJob.mczNumber, options);
    this.askAboutShortShipped(joins.filter((s) => behind.has(s.id)), masterJob.mczNumber, options);
    // On a Full Load the house is where containers come from, so its own list stays as it is.
    const containers = masterJob.loadType === FULL_LOAD ? [] : (await masterJobContainerRepository.listByMasterJobId(id, companyId)).map(toMasterContainerLine);
    const joining: Joining[] = [];
    // Before their updates are worked out from them, to be compared under the lock.
    const cargo = await this.cargoStateOf(ids, companyId);
    const had = hadContainers(ids, await containerRepository.listByShipmentIds(ids, companyId));
    const hadInvoice = await this.askedHadInvoice(shipments, syncedOf);
    for (const shipment of [...shipments].sort(byId)) joining.push({ shipment, update: await this.joiningUpdate(shipment, masterJob, syncedOf(shipment), containers, companyId, userId, prepared, hadInvoice(shipment)) });
    return masterJobRepository.turn(id, companyId, shipments.map((s) => s.id), async (tx, now) => {
      if (!now) throw APIError.aborted(goneRefusal(mczNumber));
      const current: ShipmentRecord[] = [];
      for (const { id: shipmentId } of shipments) {
        const shipment = await shipmentRepository.getInTurn(tx, shipmentId, companyId);
        if (shipment) current.push(shipment);
      }
      if (!unchanged([masterJob, ...shipments], [now, ...current])) return null;
      // A save of containers or cargo lines alone leaves the shipment's updatedAt as it was.
      if (cargo !== (await this.cargoStateOf(ids, companyId, tx))) {
        prepared.forget();
        return null;
      }
      if (!sameIds(behind, await coLoadingSailingRepository.leftBehindOf(id, companyId, tx))) return null;
      this.assertKindFits(now, others(await shipmentRepository.findByMasterJobId(id, companyId, tx)), shipments);
      for (const { shipment, update } of joining) {
        await shipmentService.setMasterJobInTurn(tx, shipment, now, userId);
        await update?.write(tx);
      }
      // One that was on it already keeps what was struck there.
      for (const [newHere, of] of [[true, joins], [false, shipments.filter((s) => s.masterJobId === id)]] as const) {
        await followBoxesInTurn(tx, id, companyId, new Map(of.map((s) => [s.id, had.get(s.id)!])), userId, { joining: newHere });
      }
      return joining;
    });
  }

  /**
   * A shipment whose Short-shipped mark was taken back is in its master job's box after all: it takes that one's vessel,
   * voyage, ETD, ETA, ATD, ATA and closings, all of them in one write with its history, or none. Why not, for a person; null once it has them.
   */
  async giveBoxFacts(shipmentId: string, companyId: string, editor: MasterJobEditor): Promise<string | null> {
    await this.followItsBoxes(shipmentId, companyId, editor.userID);
    return (await this.writeBoxFacts(shipmentId, companyId, editor, boxFactsOf)).why;
  }

  /**
   * A shipment marked Short-shipped after its box left, and kept on the master job, did not sail in it: what the box gave
   * it of those same facts, where it still holds them, is taken back - all in one write with its history, or none. What was
   * taken off it, by field; `why` not, for a person. `ownVessel`: the vessel and voyage it keeps, as they are not the
   * master job's; "" when it keeps none.
   */
  async takeBoxFactsBack(shipmentId: string, companyId: string, editor: MasterJobEditor): Promise<{ why: string | null; was: BoxFacts; ownVessel: string }> {
    await this.followItsBoxes(shipmentId, companyId, editor.userID);
    let ownVessel = "";
    const done = await this.writeBoxFacts(shipmentId, companyId, editor, (masterJob, house) => {
      const taken = isCancelledStatus(house.status) ? {} : boxFactsTakenBack(masterJob, house);
      ownVessel = "vessel" in taken || "voyage" in taken ? "" : [house.vessel, house.voyage].filter(Boolean).join(" ");
      return taken;
    });
    return { ...done, ownVessel };
  }

  /** One just left behind of its master job (Short-shipped): what was recorded of the containers it did not go in goes off it. */
  async leaveItsBoxes(shipmentId: string, companyId: string, userId: string): Promise<void> {
    await this.followItsBoxes(shipmentId, companyId, userId);
  }

  /** Whether it sailed in its master job's containers changed: their milestones and free time go onto it, or off it. */
  private async followItsBoxes(shipmentId: string, companyId: string, userId: string): Promise<void> {
    const masterJobId = (await shipmentRepository.getByIdForCompany(shipmentId, companyId))?.masterJobId;
    if (!masterJobId) return;
    await masterJobRepository.turn(masterJobId, companyId, [shipmentId], async (tx) => {
      const now = await shipmentRepository.getInTurn(tx, shipmentId, companyId);
      // Put elsewhere meanwhile: that link saw to it.
      if (now?.masterJobId !== masterJobId) return;
      await followBoxesInTurn(tx, masterJobId, companyId, hadContainers([shipmentId], await containerRepository.listByShipmentId(shipmentId, companyId, tx)), userId, { joining: true });
    });
  }

  /** Writes the vessel and days `factsOf` gives of the shipment's master job onto it: all or none. `was`: what the written fields held. */
  private async writeBoxFacts(shipmentId: string, companyId: string, editor: MasterJobEditor, factsOf: (masterJob: MasterJobRecord, house: ShipmentRecord) => BoxFacts): Promise<{ why: string | null; was: BoxFacts }> {
    const prepared = new PreparedHouses();
    const done = await untilWritten<{ why?: string; update?: PreparedUpdate; masterJobId?: string; was?: BoxFacts }>(async () => {
      const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
      const masterJob = shipment?.masterJobId ? await masterJobRepository.getByIdForCompany(shipment.masterJobId, companyId) : null;
      if (!shipment || !masterJob) return {};
      const values = factsOf(masterJob, shipment);
      if (Object.keys(values).length === 0) return {};
      if (!(await shipmentService.mayChangeDetails(shipment, editor.userID, editor.role))) return { why: "only the user in its Handled By or Holiday Cover, or a manager, can change it" };
      if ((await this.invoicedTaxDateChanges([shipment], () => values, companyId)).length > 0) return { why: "it is already invoiced, and its ATA / ATD can't change: credit the invoice first" };
      const was = Object.fromEntries(Object.keys(values).map((field) => [field, shipment[field as keyof BoxFacts]])) as BoxFacts;
      const update = await prepared.get(shipment, values as ShipmentUpdateData, companyId, editor.userID, "master_job", { judgedByMasterJob: true, ...askedInvoiced(shipment, values) });
      return masterJobRepository.turn(masterJob.id, companyId, [shipment.id], async (tx, now) => {
        const current = await shipmentRepository.getInTurn(tx, shipment.id, companyId);
        if (!now || !current || !unchanged([masterJob, shipment], [now, current])) return null;
        await update.write(tx);
        return { update, masterJobId: masterJob.id, was };
      });
    });
    if (!done) return { why: "it was changed meanwhile", was: {} };
    if (done.update) await this.finishAll(done.masterJobId!, [done.update]);
    return { why: done.why ?? null, was: done.was ?? {} };
  }

  /** Refuses a person's link of shipments whose details they may not change, naming all of them. */
  private async refuseNotAllowed(shipments: readonly ShipmentRecord[], editor: MasterJobEditor, prepared = new PreparedHouses()): Promise<void> {
    const refused: ShipmentRecord[] = [];
    for (const s of shipments) if (!(await shipmentService.mayChangeDetails(s, editor.userID, editor.role, prepared.emailOf(editor.userID)))) refused.push(s);
    if (refused.length > 0) {
      throw notLinked(APIError.permissionDenied(`Only the user in Handled By or Holiday Cover, or a manager, can change ${jobsOf(refused)}, so nothing was linked`), "not_allowed", refused);
    }
  }

  /** A cancelled one goes on only once the person said so (owner's decision, 24 Dec 2026). */
  private askAboutCancelled(shipments: readonly ShipmentRecord[], target: string, options: LinkOptions): void {
    const cancelled = shipments.filter((s) => isCancelledStatus(s.status));
    if (!options.editor || options.cancelledConfirmed || cancelled.length === 0) return;
    const them = cancelled.length === 1 ? "it" : "them";
    throw notLinked(APIError.failedPrecondition(`${jobsOf(cancelled)} ${isOrAre(cancelled)} cancelled, so nothing was linked: confirm ${them} to put ${them} on ${target}`), "cancelled", cancelled);
  }

  /** One left behind of the master job's own sailing goes on it only once the person said so (owner's decision, 24 Dec 2026). */
  private askAboutShortShipped(behind: readonly ShipmentRecord[], target: string, options: LinkOptions): void {
    if (!options.editor || options.confirmShortShipped || behind.length === 0) return;
    const them = behind.length === 1 ? "it" : "them";
    throw notLinked(APIError.failedPrecondition(`${jobsOf(behind)} did not sail in the container of ${target} (Short-shipped), so nothing was linked: confirm ${them} to put ${them} on it`), "short_shipped", behind);
  }

  /** Refuses a link of shipments a colleague put on another master job since the person's screen was read (MJ31-1581). */
  private async refuseMoved(shipments: readonly ShipmentRecord[], companyId: string, { expected }: LinkOptions): Promise<void> {
    if (!expected) return;
    const seen = new Map(expected.map((e) => [e.shipmentId.toLowerCase(), e.masterJobId?.toLowerCase() || null]));
    const moved = shipments.filter((s) => s.masterJobId && seen.has(s.id) && seen.get(s.id) !== s.masterJobId);
    if (moved.length === 0) return;
    const numbers = await masterJobRepository.mczNumbersByIds(moved.map((s) => s.masterJobId!), companyId);
    const where = moved.map((s) => `${s.jobNumber} was put on ${numbers.get(s.masterJobId!) || "another master job"}`).join(", ");
    throw notLinked(APIError.failedPrecondition(`${where} meanwhile, so nothing was linked`), "moved", moved);
  }

  /** Refuses a link of shipments that are no more, by the numbers they had (MJ30-1294). */
  private async refuseMissing(ids: readonly string[], companyId: string): Promise<never> {
    const known = await shipmentRepository.jobNumbersEvenDeleted(ids.filter(isUuid), companyId);
    const named = ids.map((id) => known.find((k) => k.id === id) ?? { id, jobNumber: "" });
    const jobs = named.map((s) => s.jobNumber).filter(Boolean);
    const unknown = named.length - jobs.length;
    const who = [...jobs, ...(unknown > 0 ? [unknown === 1 ? "1 shipment that is not known" : `${unknown} shipments that are not known`] : [])].join(", ");
    throw notLinked(APIError.notFound(jobs.length > 0 ? `${who} ${named.length === 1 ? "was" : "were"} deleted meanwhile, so nothing was linked` : "Shipment not found, so nothing was linked"), "deleted", named);
  }

  /** The master job's filled-in values (`synced`) and containers on a shipment being put on it, worked out as an update of it. */
  private async joiningUpdate(shipment: ShipmentRecord, masterJob: MasterJobRecord, synced: ReturnType<typeof syncedShipmentData>, containers: MasterContainer[], companyId: string, userId: string, prepared: PreparedHouses, asked: Pick<ReleaseExtras, "hadInvoice">): Promise<PreparedUpdate | null> {
    const left = shipment.masterJobId && shipment.masterJobId !== masterJob.id ? await this.containersGivenTo(shipment.masterJobId, companyId, shipment) : [];
    // A person links it (the Master Jobs page, the Shipments grid's Master Job dialog), so the values it
    // takes are theirs, as a master job's save is: the gate and Trucking get the fields they keep - an
    // ETA Warehouse/HUB copied from the new master job reaches the gate record (shipmentService.update's pushes).
    // A place the house has by the master job's code keeps its own text (mock council S4-7).
    // A house keeps its own Warehouse Received day: it is set at the house's own gate, never copied from the master job.
    const fields = linkedHouseData(synced, shipment);
    // A container both master jobs list is the same box: it stays on the shipment.
    const here = new Set(containers.map((c) => normalizeContainerNumber(c.containerNumber)));
    const taken = left.filter((c) => !here.has(normalizeContainerNumber(c.containerNumber)));
    const { data, extras } = await this.houseWrite(shipment, companyId, fields, containers, taken);
    if (Object.keys(data).length === 0) return null;
    return prepared.get(shipment, data, companyId, userId, "master_job", { ...extras, judgedByMasterJob: true, ...askedInvoiced(shipment, synced), ...asked });
  }

  /**
   * Shipments left their master job (as they were on it): out of its container assignments, without their shares of its
   * costs, and its people asked to process the split again. They are off it already, so nothing here fails the answer.
   */
  private async afterLeaving(shipments: readonly ShipmentRecord[], companyId: string, userId?: string): Promise<void> {
    const left = shipments.flatMap((shipment) => (shipment.masterJobId ? [{ shipment, from: shipment.masterJobId }] : []));
    for (const { shipment, from } of left) {
      await this.unassignFromContainers(from, companyId, shipment.id).catch((err: unknown) =>
        log.warn(err, "master job: a shipment that left was not taken out of the containers", { masterJobId: from, shipmentId: shipment.id }),
      );
    }
    await dropSharesOfLeftShipments(left.map((l) => l.from));
    for (const { shipment, from } of left) await this.askToResplit(from, companyId, shipment, userId);
  }

  /**
   * Refuses shipments that don't belong on the master job, with these others on it, by their filling
   * (lib/masterJobKind): a CZFCL job on a CZCONSOL master, or a mix on a plain one.
   */
  private assertKindFits(masterJob: MasterJobRecord, houses: readonly ShipmentRecord[], shipments: readonly ShipmentRecord[]): void {
    // ... and of its freight mode: no rail job among sea LCL ones.
    const problem = linkKindProblem(masterJob, houses, shipments) ?? linkModeProblem(masterJob, houses, shipments);
    if (!problem) return;
    // Those that don't fit by themselves; none when each does and they only don't fit each other.
    const misfits = shipments.filter((s) => linkKindProblem(masterJob, houses, [s]) ?? linkModeProblem(masterJob, houses, [s]));
    throw notLinked(APIError.failedPrecondition(problem), "does_not_fit", misfits);
  }

  /** The Co-Loading sailing it is the master job of, by its name, and that one's service; null for none. */
  private async sailingOf(masterJob: MasterJobRecord) {
    const row = await coLoadingSailingRepository.sailingOfMasterJob(masterJob.id, masterJob.companyId);
    const service = row && (await coLoadingServiceRepository.get(row.serviceId, masterJob.companyId));
    return { sailing: row ? [row.vessel, row.voyage].filter(Boolean).join(" ") : "", service };
  }

  /** The master job of a Co-Loading sailing takes no shipment of another kind than the sailing's, as Co-Loading puts none on it (MJ31-3104). */
  private async assertFitTheSailing(masterJob: MasterJobRecord, shipments: readonly ShipmentRecord[]): Promise<void> {
    const { sailing, service } = await this.sailingOf(masterJob);
    // One that never fitted (linked before the rule) takes shipments of its own kind.
    if (!service || masterJobKindRefusal(service, masterJob, [])) return;
    const odd = shipments.flatMap((s) => {
      const kind = isCancelledStatus(s.status) ? null : oddInBox(service.mode, { freightMode: freightModeOf(s.freightMode) ?? s.freightMode, loadType: s.loadType, tradeDirection: s.tradeDirection }, service.direction);
      return kind ? [{ shipment: s, kind }] : [];
    });
    if (odd.length === 0) return;
    const who = odd.map((o) => `${o.shipment.jobNumber} is ${o.kind}`).join(", ");
    throw notLinked(APIError.failedPrecondition(`${who}: ${masterJob.mczNumber} is the Master Job of sailing ${sailing}, which takes only shipments of its own kind, so nothing was linked`), "does_not_fit", odd.map((o) => o.shipment));
  }

  /** The master job of a Co-Loading sailing stays of that sailing's kind: another mode, Load Type or direction is refused (owner's decision, 24 Dec 2026). */
  private async assertFitsItsSailing(existing: MasterJobRecord, clean: Record<string, unknown>): Promise<void> {
    const changed = (["freightMode", "loadType", "tradeDirection"] as const).some((key) => clean[key] !== undefined && (clean[key] ?? "") !== (existing[key] ?? ""));
    if (!changed) return;
    const { sailing, service } = await this.sailingOf(existing);
    if (!service) return;
    const refusal = masterJobKindRefusal(service, { ...existing, ...clean }, []);
    // One that never fitted (linked before the rule) may be put right step by step.
    if (refusal && !masterJobKindRefusal(service, existing, [])) throw APIError.failedPrecondition(`${existing.mczNumber} is the Master Job of sailing ${sailing}, so nothing was saved: with this change ${refusal}`);
  }

  /** `userId`: who takes it off, for the line asking to process the split again (askToResplit); left out, the company's service identity writes it. */
  async unlinkShipment(masterJobId: string, companyId: string, shipmentId: string, userId?: string): Promise<MasterJobDetail> {
    // Its id as it is stored: one sent in capitals is the same master job.
    const { id } = await this.require(masterJobId, companyId);
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment || shipment.masterJobId !== id || !(await this.takeOff(shipment, companyId, userId))) throw APIError.notFound("Shipment is not on this master job");
    return this.get(id, companyId);
  }

  /**
   * Takes a shipment off its master job. It keeps its data; it just stops being assigned to any container. `seenOn`: the
   * master job the person's screen showed it on - on another one by now, it stays there.
   */
  async detachShipment(shipmentId: string, companyId: string, userId?: string, seenOn?: string): Promise<void> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound(`Shipment ${shipmentId} not found`);
    if (seenOn && shipment.masterJobId && shipment.masterJobId !== seenOn.toLowerCase()) {
      const now = (await masterJobRepository.mczNumbersByIds([shipment.masterJobId], companyId)).get(shipment.masterJobId) || "another master job";
      throw APIError.aborted(`${shipment.jobNumber} was put on ${now} meanwhile, so nothing was removed: look at it again`);
    }
    if (!(await this.takeOff(shipment, companyId, userId))) throw APIError.aborted(`${shipment.jobNumber} was put on another master job or taken off meanwhile: look at it again`);
  }

  /**
   * Takes the shipment off the master job it was read on, with the line in its history; false when it is not on that one
   * any more. The master job's containers go with it and its cargo stays (owner's decision, 24 Dec 2026), in the same
   * transaction: left on it, it would have two on its next master job.
   */
  private async takeOff(read: ShipmentRecord, companyId: string, userId?: string): Promise<boolean> {
    const from = read.masterJobId;
    if (!from) return true;
    const author = await this.authorOf(companyId, userId);
    let shipment = read;
    const off = await untilWritten(async () => {
      const cargo = await this.cargoStateOf([shipment.id], companyId);
      const given = await this.containersGivenTo(from, companyId, shipment);
      const own = (await containerRepository.listByShipmentId(shipment.id, companyId)).map(toContainerLine);
      const next = houseContainerLines(shipment.id, own, [], given);
      const write = next && (await this.containersWrite(shipment, companyId, own, next));
      const update = write && (await shipmentService.prepareUpdate(shipment.id, companyId, write.data, author, undefined, undefined, undefined, write.extras));
      // Also off a master job that is no more: the turn then holds the shipment alone.
      const done = await masterJobRepository.turn(from, companyId, [shipment.id], async (tx, now) => {
        const current = await shipmentRepository.getInTurn(tx, shipment.id, companyId);
        if (current?.masterJobId !== from) return false;
        const same = unchanged([shipment], [current]) && cargo === (await this.cargoStateOf([shipment.id], companyId, tx));
        if (!same || JSON.stringify(given) !== JSON.stringify(await this.containersGivenTo(from, companyId, current, { tx, masterJob: now }))) return current;
        await shipmentService.setMasterJobInTurn(tx, current, null, author);
        await update?.write(tx);
        await followBoxesInTurn(tx, null, companyId, new Map([[shipment.id, own.map((c) => normalizeContainerNumber(c.containerNumber))]]), author);
        await masterJobContainerRepository.unassignShipment(from, companyId, shipment.id, tx);
        return true;
      });
      if (typeof done !== "boolean") {
        shipment = done;
        return null;
      }
      return { taken: done, update };
    });
    if (!off) throw APIError.aborted(`${read.jobNumber} was changed meanwhile, so it was not taken off: try again`);
    if (!off.taken) return false;
    await this.finishAll(from, [off.update]);
    await this.afterLeaving([shipment], companyId, userId);
    return true;
  }

  /** Who a line is written by: the user, or the company's service identity for a write that names none. */
  private async authorOf(companyId: string, userId?: string): Promise<string> {
    return userId && isUuid(userId) ? userId : (await serviceActor(companyId)).userID;
  }

  /**
   * A house left this master job (by any path that takes one off it: the Master Jobs page, the
   * shipment's page, a move onto another master job, a Co-Loading roll or removal): when the master
   * job's costs were split into shares and the shares still on its other houses no longer match the
   * split, a line in the leaving house's chat asks the master job's Handled By and Holiday Cover to
   * process the split again (Test Council S1-Q4 (b)). The split is a person's decision: nothing is
   * re-split here. Best effort: the house is off the master job either way.
   */
  private async askToResplit(masterJobId: string, companyId: string, house: { id: string; jobNumber: string }, userId?: string, what: SplitMoved = "left", role?: string): Promise<void> {
    try {
      const as = await readAs(role, companyId);
      const { split } = await (as ? invoicing.invoicingMasterJobCosts({ masterJobId }, { authData: as }) : invoicing.invoicingMasterJobCosts({ masterJobId }));
      if (!resplitNeeded(split)) return;
      const masterJob = await masterJobRepository.getByIdForCompany(masterJobId, companyId);
      if (!masterJob) return;
      const author = await this.authorOf(companyId, userId);
      const notice = resplitNotice(house, masterJob, await companyUsers(as), author, split, what);
      await shipmentCommentRepository.createForCompany(companyId, { shipmentId: house.id, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
    } catch (err) {
      log.warn(err, "master job: the people were not asked to process the split again", { masterJobId, shipmentId: house.id });
    }
  }

  /**
   * Shipments still on this master job that are in its box no more (Short-shipped), or are again: only what sailed carries
   * its costs, so its people are asked to process the split again, as when one leaves. `role`: of who marked it (readAs). Best effort: the mark stands.
   */
  async splitFollowsBox(masterJobId: string, companyId: string, houses: readonly { id: string; jobNumber: string }[], what: "left_behind" | "back_in_box", userId: string, role?: string): Promise<void> {
    for (const house of houses) await this.askToResplit(masterJobId, companyId, house, userId, what, role);
  }

  /** The company's live master jobs among `ids`; ids that are no ids, deleted or unknown ones are left out. */
  async basics(companyId: string, ids: string[]): Promise<MasterJobBasics[]> {
    const wanted = [...new Set((ids ?? []).filter(isUuid).map((v) => v.toLowerCase()))];
    if (wanted.length > MASTER_JOB_BASICS_MAX) throw APIError.invalidArgument(`At most ${MASTER_JOB_BASICS_MAX} master jobs at once`);
    if (!wanted.length) return [];
    return masterJobRepository.basicsByIds(companyId, wanted);
  }

  /** The master job's live shipments with their freight tons (W/M), what its costs are split over. */
  async houses(id: string, companyId: string): Promise<MasterJobHouseItem[]> {
    return (await this.invoiceHouses(id, companyId)).map(({ shipmentId, jobNumber, freightTon }) => ({ shipmentId, jobNumber, freightTon }));
  }

  /** The same shipments with their House B/L and whether they are cancelled: what a vendor invoice read by B/L is checked against. */
  async invoiceHouses(id: string, companyId: string): Promise<MasterJobInvoiceHouseItem[]> {
    return (await this.splitHouses(id, companyId)).houses;
  }

  /** The same, with what the master job's costs are split by: an air one's by chargeable weight (Council Outlay 17, D4). */
  async splitHouses(id: string, companyId: string): Promise<MasterJobSplitHouses> {
    const masterJob = await this.require(id, companyId);
    const rows = await shipmentRepository.findByMasterJobId(id, companyId);
    const ids = rows.map((r) => r.id);
    const [dims, containers, items, behind] = await Promise.all([
      cargoDimensionRepository.listByShipmentIds(ids, companyId),
      containerRepository.listByShipmentIds(ids, companyId),
      cargoItemRepository.listByShipmentIds(ids, companyId),
      coLoadingSailingRepository.leftBehindOf(id, companyId),
    ]);
    return splitHousesFrom(masterJob, rows, { dims, containers, items }, behind);
  }

  /** Many master jobs of the company at once, with their days and shipments, for what their costs come to; a deleted or unknown one is left out. */
  async forCosts(ids: string[], companyId: string): Promise<MasterJobForCosts[]> {
    const wanted = [...new Set(ids.filter(isUuid).map((v) => v.toLowerCase()))];
    const { masterJobs, houses } = await masterJobRepository.forCosts(wanted, companyId);
    const houseIds = houses.map((h) => h.id);
    const [dims, containers, items, behindOf] = await Promise.all([
      cargoDimensionRepository.listByShipmentIds(houseIds, companyId),
      containerRepository.listByShipmentIds(houseIds, companyId),
      cargoItemRepository.listByShipmentIds(houseIds, companyId),
      coLoadingSailingRepository.leftBehindOfEach(masterJobs.map((m) => m.id), companyId),
    ]);
    const housesOf = groupedBy(houses, (h) => h.masterJobId!);
    const cargo = { dims: groupedBy(dims, (d) => d.shipmentId), containers: groupedBy(containers, (c) => c.shipmentId), items: groupedBy(items, (i) => i.shipmentId) };
    return masterJobs.map(({ freightMode, tradeDirection, ...masterJob }) => {
      const rows = housesOf.get(masterJob.id) ?? [];
      const of = <T>(lines: Map<string, T[]>) => rows.flatMap((r) => lines.get(r.id) ?? []);
      const split = splitHousesFrom({ freightMode }, rows, { dims: of(cargo.dims), containers: of(cargo.containers), items: of(cargo.items) }, behindOf.get(masterJob.id));
      return { ...masterJob, tradeDirection: tradeDirection.trim() || housesDirection(rows), houses: split.houses.map(({ houseBolNumber: _bl, ...house }) => house) };
    });
  }

  /**
   * The containers this master job gave the shipment: what applyToHouse takes off it once it has left. None on a Full Load, whose containers are the houses' own - nor off a Full
   * Load shipment, whatever its master job is (a plain MCZ): its container goes with it. `held`: read in the turn that
   * holds the master job, as it is under its lock.
   */
  private async containersGivenTo(id: string, companyId: string, shipment: Pick<ShipmentRecord, "id" | "loadType">, held?: { tx: Tx; masterJob: MasterJobRecord | null }): Promise<MasterContainer[]> {
    if (shipment.loadType === FULL_LOAD) return [];
    const row = held ? held.masterJob : await masterJobRepository.getByIdForCompany(id, companyId);
    if (!row || row.loadType === FULL_LOAD) return [];
    const containers = (await masterJobContainerRepository.listByMasterJobId(id, companyId, held?.tx)).map(toMasterContainerLine);
    return containers.filter((c) => c.shipmentIds.includes(shipment.id));
  }

  /** The shipments that are invoiced and whose tax date (ATA / ATD) what they get of the master job (`syncedOf`) would change: Invoicing is asked once for all. */
  private async invoicedTaxDateChanges(shipments: readonly ShipmentRecord[], syncedOf: (shipment: ShipmentRecord) => ReturnType<typeof syncedShipmentData>, companyId: string): Promise<ShipmentRecord[]> {
    const changing = shipments.filter((s) => changesTaxDate(s, syncedOf(s)));
    if (changing.length === 0) return [];
    const invoiced = await shipmentService.openInvoicesAmong(changing.map((s) => s.id), companyId);
    return changing.filter((s) => invoiced.has(s.id));
  }

  /** For the update of each: whether it ever had an invoice, where its reference may follow the Load Type it gets (prepareUpdate). Invoicing is asked once for all. */
  private async askedHadInvoice(shipments: readonly ShipmentRecord[], syncedOf: (shipment: ShipmentRecord) => ReturnType<typeof syncedShipmentData>): Promise<(shipment: ShipmentRecord) => Pick<ReleaseExtras, "hadInvoice">> {
    const asked = new Set(shipments.filter((s) => "loadType" in syncedOf(s) && jobNumberDigits(s.jobNumber) !== null && !referenceIsFinal(s)).map((s) => s.id));
    if (asked.size === 0) return () => ({});
    const had = await shipmentService.everInvoicedAmong([...asked]);
    return (s) => (asked.has(s.id) ? { hadInvoice: had.has(s.id) } : {});
  }

  /** The shipments' containers, cargo and dimension lines as they are, to tell under the lock whether any was changed since. */
  private async cargoStateOf(shipmentIds: string[], companyId: string, tx?: Tx): Promise<string> {
    const rows = [
      ...(await containerRepository.listByShipmentIds(shipmentIds, companyId, tx)),
      ...(await cargoItemRepository.listByShipmentIds(shipmentIds, companyId, tx)),
      ...(await cargoDimensionRepository.listByShipmentIds(shipmentIds, companyId, tx)),
    ];
    return rows.map((r) => JSON.stringify(r)).sort().join();
  }

  /**
   * Refuses, naming those in the way, a person who may not change the details of every house of the master job: for what
   * stands for all of them (D21), also where the save itself writes nothing on one of them. `inBox`: only those in its box
   * decide, for what is said of the box alone - with none in it, all of them do.
   */
  async assertMayChangeEveryHouse(id: string, companyId: string, editor: MasterJobEditor, inBox?: readonly ShipmentRecord[]): Promise<void> {
    if (isDetailsManager(editor.role)) return;
    const ofBox = !!inBox?.length;
    const refused = await this.housesNotTheirs(ofBox ? inBox : await shipmentRepository.findByMasterJobId(id, companyId), editor);
    if (refused.length > 0) {
      throw APIError.permissionDenied(`${onlyTheirs(refused)}, and this is for a person who can change every shipment ${ofBox ? "in its box" : "of the master job"}`);
    }
  }

  private async assertMayChangeHouses(
    houses: readonly { jobNumber: string; personInCharge: string; holidayCover: string }[],
    editor: MasterJobEditor,
    prepared = new PreparedHouses(),
  ): Promise<void> {
    if (isDetailsManager(editor.role)) return;
    const refused = await this.housesNotTheirs(houses, editor, prepared);
    if (refused.length > 0) {
      throw APIError.permissionDenied(`${onlyTheirs(refused)}, so this master job save would change ${refused.length === 1 ? "a shipment" : "shipments"} you can't`);
    }
  }

  /** The job numbers of those whose details the person may not change. */
  private async housesNotTheirs(houses: readonly { jobNumber: string; personInCharge: string; holidayCover: string }[], editor: MasterJobEditor, prepared = new PreparedHouses()): Promise<string[]> {
    const refused: string[] = [];
    for (const house of houses) {
      if (!(await shipmentService.mayChangeDetails(house, editor.userID, editor.role, prepared.emailOf(editor.userID)))) refused.push(house.jobNumber);
    }
    return refused;
  }

  /**
   * The master job's Person in Charge / Holiday Cover in `data`, as they are stored. Each names a user
   * of the company (by e-mail) or nobody (""); the value it already holds passes as it is, an old one
   * too. A change is held to the shipment's rule (lib/shipmentEditRule), with the master job's own
   * people: a manager, admin or superadmin always, at user level its Person in Charge or Holiday
   * Cover, or anyone while it names neither. The app's own writes name no editor and aren't held to it.
   */
  private async checkPeople(existing: MasterJobRecord, data: Record<string, unknown>, editor?: MasterJobEditor): Promise<void> {
    const changed: MasterJobPerson[] = [];
    for (const key of Object.keys(MASTER_JOB_PEOPLE) as MasterJobPerson[]) {
      const value = data[key];
      if (typeof value !== "string") continue;
      const current = existing[key] ?? "";
      if (value.trim() === current.trim()) data[key] = current;
      else changed.push(key);
    }
    if (changed.length === 0) return;
    if (editor && !(await this.mayChangePeople(existing, editor))) throw APIError.permissionDenied(MASTER_JOB_PEOPLE_REFUSAL);
    // The users are read once, and only for a person named (clearing one needs none).
    let users: CompanyUser[] | null = null;
    for (const key of changed) {
      const value = (data[key] as string).trim();
      if (!value) {
        data[key] = "";
        continue;
      }
      users ??= await companyUsers();
      data[key] = requireUserEmail(value, MASTER_JOB_PEOPLE[key], users);
    }
  }

  /** Whether this person may change the master job's people: as shipmentService.mayChangeDetails rules a shipment's. */
  private async mayChangePeople(masterJob: Pick<MasterJobRecord, MasterJobPerson>, editor: MasterJobEditor): Promise<boolean> {
    return isDetailsManager(editor.role) || isOpenToPerson(masterJob, "") || isOpenToPerson(masterJob, await userEmailOf(editor.userID));
  }

  /** What an update of a house gets of its master job: these fields and its containers. Nothing written; no data for nothing to write. */
  private async houseWrite(
    house: ShipmentRecord,
    companyId: string,
    fields: Record<string, unknown>,
    masterContainers: MasterContainer[],
    /** The containers as they were given before (lib/masterJobSync houseContainerLines). */
    given: MasterContainer[],
  ): Promise<ContainersWrite> {
    const own = (await containerRepository.listByShipmentId(house.id, companyId)).map(toContainerLine);
    const next = houseContainerLines(house.id, own, masterContainers, given);
    if (!next) return { data: fields as ShipmentUpdateData, extras: { keepCargoOfRemovedContainers: false } };
    const { data, extras } = await this.containersWrite(house, companyId, own, next);
    return { data: { ...fields, ...data } as ShipmentUpdateData, extras };
  }

  /**
   * A house's containers as a master job changes them. A row it takes off gives its cargo lines to the one that came in
   * its place, else to the shipment (container none), and the shipment keeps the colli, weight and volume it showed with it (lib/masterJobSync keptCargo): the
   * Master Job's page edits containers, never a house's cargo (Review 2, sailings: the R1-M3 harm by this path).
   */
  private async containersWrite(house: ShipmentRecord, companyId: string, own: ContainerLine[], next: ContainerLine[]): Promise<ContainersWrite> {
    const staying = new Set(next.map((l) => l.id));
    const kept: ReturnType<typeof keptCargo> = own.some((l) => !staying.has(l.id))
      ? keptCargo(own, next, await cargoItemRepository.listByShipmentIds([house.id], companyId), await cargoDimensionRepository.listByShipmentIds([house.id], companyId))
      : { figures: {}, lines: next };
    return { data: { ...kept.figures, containers: kept.lines } as ShipmentUpdateData, extras: { keepCargoOfRemovedContainers: true, ...(kept.into ? { cargoOfRemovedTo: kept.into } : {}) } };
  }

  /**
   * Deletes a master job nothing hangs on (owner's decision, 23 Dec 2026): one left by a save that failed, or made by
   * mistake. With a shipment, a cost or a document it stays, and the answer says all it has. So it does while a shipment
   * that left it still carries a share of its costs - only its Costs Breakdown can take that off - or a warehouse container
   * was made from it (owner's decision, 24 Dec 2026). It is taken off the Co-Loading sailing it was the Master Job of, as by
   * hand there (coLoadingMasterJob.service unlink). Its number is never used again. Any user may, as they may change it.
   * `unchangedSince`: refused once anybody changed it.
   */
  async deleteEmpty(masterJobId: string, companyId: string, userId: string, unchangedSince?: string): Promise<void> {
    const { id, mczNumber } = await this.require(masterJobId, companyId);
    // Invoicing keeps the costs and the Warehouse its containers. When one can't be asked nothing is deleted: its error is the answer.
    const elsewhere = async () => {
      const [{ lines, split }, { containers }] = await Promise.all([
        invoicing.invoicingMasterJobCosts({ masterJobId: id }),
        warehouse._internalContainersOfMasterJobs({ masterJobIds: [id] }),
      ]);
      return { costs: lines.length, billed: split.stillCarried, unshared: split.leftCarrying, containers };
    };
    let outside = await elsewhere();
    // A share that could not be taken off a shipment when it left is taken off now, if it can be.
    if (outside.unshared.length > 0) {
      await dropSharesOfLeftShipments([id]);
      outside = await elsewhere();
    }
    const refusal = deleteRefusal(mczNumber, { ...outside, ...(await masterJobRepository.heldBy(id, companyId)) });
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = { id: userId, name: await userNameOf(userId) };
    const result = await masterJobRepository.deleteEmpty(id, companyId, by, unchangedSince);
    if (!result) throw APIError.notFound("Master job not found");
    if (result.deleted) {
      // What another service got at that moment is looked for once the deletion is there for it to see: Invoicing and the
      // Warehouse look at the master job after their own write, so one of the two finds the other. Then it is brought back.
      let late: string | null;
      try {
        const [{ costs }, { containers }] = await Promise.all([invoicing._internalMasterJobCostCount({ masterJobId: id }), warehouse._internalContainersOfMasterJobs({ masterJobIds: [id] })]);
        late = deleteRefusal(mczNumber, { costs, billed: [], unshared: [], containers, shipments: 0, documents: 0 });
      } catch (err) {
        if (await masterJobRepository.restoreDeleted(id, companyId, by, result.undo!)) throw err;
        log.warn(err, "master job: whether anything hangs on a deleted one could not be asked", { masterJobId: id });
        throw APIError.unavailable(`${mczNumber} was not deleted: its costs and warehouse containers could not be checked. ${OFF_ITS_SAILING}`);
      }
      if (!late) return;
      const whole = await masterJobRepository.restoreDeleted(id, companyId, by, result.undo!);
      throw APIError.failedPrecondition(whole ? late : `${late.replace(/\.$/, "")}. ${OFF_ITS_SAILING}`);
    }
    if (result.changed) throw APIError.aborted(`${mczNumber} was changed meanwhile, so it was not deleted`);
    throw APIError.failedPrecondition(deleteRefusal(mczNumber, { ...outside, ...result })!);
  }

  private async unassignFromContainers(id: string, companyId: string, shipmentId: string): Promise<void> {
    await masterJobContainerRepository.unassignShipment(id, companyId, shipmentId);
  }

  private async require(id: string, companyId: string): Promise<MasterJobRecord> {
    const row = await masterJobRepository.getByIdForCompany(id, companyId);
    if (!row) throw APIError.notFound("Master job not found");
    return row;
  }

  private async countShipments(id: string, companyId: string): Promise<number> {
    return (await masterJobRepository.shipmentCounts([id], companyId)).get(id) ?? 0;
  }
}

export const masterJobService = new MasterJobService();
