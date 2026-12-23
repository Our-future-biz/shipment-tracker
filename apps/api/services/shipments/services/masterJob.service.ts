import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, invoicing } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { resplitNeeded, resplitNotice } from "../lib/masterJobResplit";
import { isUuid } from "../../../lib/uuid";
import { isRealYmd } from "../../../lib/businessDate";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { containerRepository } from "../repositories/container.repository";
import { shipmentService, type ShipmentUpdateData } from "./shipment.service";
import { houseCargo, isValidContainerNumber, normalizeContainerNumber } from "../lib/cargoProjection";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { masterJobNumberFor } from "../lib/masterJobNumber";
import { goingModesOf, linkKindProblem, linkModeProblem, loadTypeKindProblem, loadTypesOf, masterJobMode, masterModeProblem } from "../lib/masterJobKind";
import { masterJobHouseKindsRepository } from "../repositories/masterJobHouseKinds.repository";
import { changesTaxDate } from "../lib/taxDate";
import {
  FULL_LOAD,
  agreedHouseValues,
  containersFromHouses,
  houseContainerLines,
  isLoadTypeChange,
  linkedHouseData,
  legacyContainerGroups,
  syncedShipmentData,
  type MasterContainer,
} from "../lib/masterJobSync";
import type { MasterJobRecord, NewMasterJobRecord } from "../schemas/masterJob.schema";
import { isDetailsManager, isOpenToPerson, touchesDetails } from "../lib/shipmentEditRule";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import type { MasterJobContainerRecord } from "../schemas/masterJobContainer.schema";
import type { ContainerRecord } from "../schemas/container.schema";
import type {
  ContainerLine,
  MasterJobContainerLine,
  MasterJobItem,
  MasterJobHouseItem,
  MasterJobBasics,
  MasterJobInvoiceHouseItem,
  MasterJobShipmentItem,
  MasterJobDetail,
  SearchMasterJobsResponse,
} from "../interfaces/interfaces";
import { assertTimes, clearStaleTimes } from "../lib/dateTimes";
import { dropSharesOfLeftShipments } from "../lib/masterJobCosts";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { freightTons } from "../lib/freightTons";
import { compareJobNumbers } from "../../../lib/jobNumber";
import { CANCELLED_STATUS, listedChoice } from "../lib/fieldDefaults";
import { companyUsers, userEmailOf, type CompanyUser } from "../../../lib/companyUsers";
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
  Omit<NewMasterJobRecord, "id" | "companyId" | "mczNumber" | "createdBy" | "createdAt" | "updatedAt" | "deletedAt">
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
const DATE_FIELDS = new Set([
  "closingDate",
  "estimatedDeparture",
  "estimatedArrival",
  "actualDeparture",
  "actualArrival",
  "etaWarehouse",
  "vgmClosing",
  "siClosing",
  "amsDeadline",
  "isfDeadline",
]);

/** A house as the master job's item tells its houses: its Load Type and Freight Mode, and whether it is cancelled. */
type HouseKind = { loadType: string | null; freightMode: string | null; status: string | null };

function toItem(
  { companyId: _companyId, deletedAt: _deletedAt, ...fields }: MasterJobRecord,
  shipmentCount: number,
  houses: readonly HouseKind[] = [],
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
    createdAt: fields.createdAt.toISOString(),
    updatedAt: fields.updatedAt.toISOString(),
  };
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
      `Container number "${bad.containerNumber}" must be 4 letters followed by 7 digits (e.g. MSKU1234567)`,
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

/** What came with a save that was read off a document (lib/writtenValues): the values the user saw, and that blanks are not written. */
export interface MasterJobSaveOptions {
  /** Field to the value the user saw, "" for an empty one: another value by now refuses the save (aborted, details { changed }). */
  expected?: Record<string, string>;
  fromReading?: boolean;
}

/** What a new master job starts with besides its Master B/L: its fields, checked as a save's are. */
export interface NewMasterJobValues {
  fields?: MasterJobUpdate;
  fromReading?: boolean;
}

// A master job before anything is written on it: what a new one's fields are checked against.
const BLANK_MASTER_JOB = { mczNumber: "The master job", freightMode: "", loadType: "", personInCharge: "", holidayCover: "" } as MasterJobRecord;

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
        };
      }),
      total,
    };
  }

  async list(companyId: string): Promise<MasterJobItem[]> {
    const rows = await masterJobRepository.listForCompany(companyId);
    const ids = rows.map((r) => r.id);
    const [counts, kinds] = await Promise.all([masterJobRepository.shipmentCounts(ids, companyId), masterJobHouseKindsRepository.ofMasterJobs(ids, companyId)]);
    return rows.map((r) => toItem(r, counts.get(r.id) ?? 0, kinds.get(r.id) ?? []));
  }

  // A master job's item with its houses' Load Types and Freight Mode, read for it alone.
  private async itemOf(row: MasterJobRecord, companyId: string): Promise<MasterJobItem> {
    const [count, kinds] = await Promise.all([this.countShipments(row.id, companyId), masterJobHouseKindsRepository.ofMasterJobs([row.id], companyId)]);
    return toItem(row, count, kinds.get(row.id) ?? []);
  }

  async get(id: string, companyId: string): Promise<MasterJobDetail> {
    const row = await this.require(id, companyId);
    const [houses, containers] = await Promise.all([
      shipmentRepository.findByMasterJobId(id, companyId),
      masterJobContainerRepository.listByMasterJobId(id, companyId),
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
        ...cargoItemOf(houseCargo(h, of(houseContainers, h.id), of(houseItems, h.id), of(houseDimensions, h.id))),
      }));
    return {
      masterJob: toItem(row, houses.length, houses),
      containers: masterContainers,
      shipments,
    };
  }

  // MCZ numbers are a per-company sequence over all rows incl. archived ones,
  // so a number is never reused.
  // `fromShipmentIds`: the houses it is made for (the Master Job dialog's choice, linked right after).
  // It starts with what they all agree on (User Council O10, owner's answer Q6) instead of blank,
  // so the operator does not type it again, and linking them changes nothing on any of them; its
  // Load Type gives the number its letters at once. Ids that are no live shipment of the company
  // are left out.
  async create(companyId: string, userId?: string, fromShipmentIds: readonly string[] = [], start: NewMasterJobValues = {}): Promise<MasterJobItem> {
    const values = await this.startingValues(start);
    // Who created it, by e-mail as on a shipment ("" when the user can't be looked up).
    const createdBy = userId ? await userEmailOf(userId) : "";
    const ids = [...new Set(fromShipmentIds)].filter(isUuid);
    const houses = await masterJobRepository.liveShipmentsByIds(companyId, ids);
    return toItem(await masterJobRepository.createWithMczNumber(companyId, createdBy, { ...agreedHouseValues(houses), ...values }), 0);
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
  ): Promise<{ masterJob: MasterJobItem; reused: boolean }> {
    if (!billOfLadingKey(masterBol)) return { masterJob: await this.create(companyId, userId, fromShipmentIds, start), reused: false };
    const values = await this.startingValues(start);
    const createdBy = userId ? await userEmailOf(userId) : "";
    const { row, reused } = await masterJobRepository.findOrCreateForMasterBol(companyId, masterBol, createdBy, values);
    return { masterJob: reused ? await this.itemOf(row, companyId) : toItem(row, 0), reused };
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
    // A Freight Mode is one of the list, in its spelling; one kept from before the list is saved again as it is.
    const mode = typeof sent.freightMode === "string" ? listedChoice("freightMode", sent.freightMode, existing.freightMode) : null;
    if (mode && "refusal" in mode) throw APIError.invalidArgument(mode.refusal);
    const data: MasterJobUpdate = mode ? { ...sent, freightMode: mode.value } : sent;
    if (isLoadTypeChange(existing.loadType, data.loadType ?? undefined)) {
      throw APIError.failedPrecondition(`Load Type is already ${existing.loadType} and can't be changed`);
    }
    const clean: Record<string, unknown> = { ...data };
    // The same Load Type sent back is no change: it is not written onto the houses again, where it
    // would turn a house of another filling (linked before the rule) into this one.
    if (existing.loadType.trim() && clean.loadType === existing.loadType) delete clean.loadType;
    await resolveParties(clean);
    await this.checkPeople(existing, clean, editor);
    assertTimes(clean);
    for (const [key, label] of [["totalWeightTons", "Total Weight"], ["totalVolumeCbm", "Total Volume"]] as const) {
      if (/^\s*-/.test(String(clean[key] ?? ""))) throw APIError.invalidArgument(`${label} can't be negative`);
    }
    for (const key of Object.keys(clean)) {
      if (!DATE_FIELDS.has(key)) continue;
      if (clean[key] === "") clean[key] = null;
      // Values read off a document reach here too; refuse a non-date instead of failing in the DB.
      else if (typeof clean[key] === "string" && !isRealYmd(clean[key])) {
        throw APIError.invalidArgument(`${key} must be a date as "YYYY-MM-DD"`);
      }
    }
    clearStaleTimes(clean, existing);
    return { data, clean };
  }

  // `editor`: the person saving, when it is their edit (the Master Jobs page, and a date or vessel
  // from a house's Tracking tab: an event recorded or confirmed, a notice kept). A save that writes
  // a house's details is held to that house's rule, all houses before any is written. Left out only
  // by the app's own writes, which aren't held to it.
  async update(id: string, companyId: string, sent: MasterJobUpdate, userId: string, editor?: MasterJobEditor, options: MasterJobSaveOptions = {}): Promise<MasterJobItem> {
    const existing = await this.require(id, companyId);
    const { data, clean } = await this.checkedFields(existing, sent, editor, options.fromReading);
    // The master job wins: every synced field in this save is written onto the houses. A
    // house that is invoiced can't take a new ATA / ATD, so all houses are checked before
    // anything is written — the save goes through for all of them or for none.
    const synced = syncedShipmentData(existing, clean);
    const houses = Object.keys(synced).length > 0 ? await shipmentRepository.findByMasterJobId(id, companyId) : [];
    // The Load Type is written onto the houses: one of another filling would be turned into this one
    // (lib/masterJobKind). Checked for a first Load Type only - it locks once set, and the same one
    // sent back (a document reading's MBL save sends it again) is no change to check.
    // Named by the master job's mode - with none, its houses' one, as the screens name it (n31).
    const kindProblem =
      !existing.loadType.trim() && data.loadType
        ? loadTypeKindProblem(existing.mczNumber, data.loadType, houses, masterJobMode(data.freightMode ?? existing.freightMode, houses))
        : null;
    if (kindProblem) throw APIError.failedPrecondition(kindProblem);
    // Its Freight Mode set or changed: no shipment on it of another mode (lib/masterJobKind masterModeProblem).
    const modeChanged = data.freightMode !== undefined && (data.freightMode ?? "").trim().toLowerCase() !== (existing.freightMode ?? "").trim().toLowerCase();
    const modeHouses = modeChanged ? (houses.length ? houses : await shipmentRepository.findByMasterJobId(id, companyId)) : [];
    const modeProblem = modeChanged ? masterModeProblem(existing.mczNumber, data.freightMode, modeHouses) : null;
    if (modeProblem) throw APIError.failedPrecondition(modeProblem);
    const locked = await this.invoicedTaxDateChanges(houses, synced);
    if (locked.length > 0) {
      throw APIError.failedPrecondition(
        `ATA / ATD can't change: ${locked.join(", ")} ${locked.length === 1 ? "is" : "are"} already invoiced — credit the invoice first`,
      );
    }
    if (editor && touchesDetails(synced)) await this.assertMayChangeHouses(houses, editor);
    // The Load Type names the reference (lib/masterJobNumber), in the same write. It locks once
    // set, so a master job goes from its plain MCZ to its letters only once.
    if (data.loadType) clean.mczNumber = masterJobNumberFor(existing.mczNumber, data.loadType);
    const { expected } = options;
    // The values the user saw, checked under the master job's lock: one changed since is not written over.
    const judge = (now: MasterJobRecord) => {
      const place = (field: string, value: string) => (field === "pol" || field === "pod" ? seaPortText(value, masterJobMode(now.freightMode, houses)) : value);
      const changed = changedSince(expected!, { ...data, ...clean }, now, place);
      if (changed.length > 0) throw APIError.aborted(changedRefusal(existing.mczNumber)).withDetails({ changed });
    };
    const row = expected
      ? await masterJobRepository.updateJudged(id, companyId, clean as MasterJobUpdate, judge)
      : await masterJobRepository.updateForCompany(id, companyId, clean as MasterJobUpdate);
    if (!row) throw APIError.notFound("Master job not found");
    if (houses.length > 0) {
      for (const house of houses) {
        // The synced keys are shipment columns; blanks clear them (null on a date).
        await shipmentService.update(house.id, companyId, synced as ShipmentUpdateData, userId, undefined, "master_job");
      }
    }
    return this.itemOf(row, companyId);
  }

  // `expected`: the containers the page started from. Others by now (a colleague's save) refuse this one, nothing stored.
  async setContainers(
    id: string,
    companyId: string,
    lines: MasterJobContainerLine[],
    userId: string,
    editor?: MasterJobEditor,
    expected?: MasterJobContainerLine[],
  ): Promise<MasterJobDetail> {
    const row = await this.require(id, companyId);
    checkedNumbers(lines);

    // Assignments may only name this master job's own houses.
    const houses = await shipmentRepository.findByMasterJobId(id, companyId);
    const houseIds = new Set(houses.map((h) => h.id));
    const cleaned = lines.map((l) => ({ ...l, shipmentIds: l.shipmentIds.filter((s) => houseIds.has(s)) }));

    // What the houses carried before this save: on a Full Load that is the houses'
    // own containers, otherwise the master job's stored list.
    const previous: MasterContainer[] =
      row.loadType === FULL_LOAD
        ? containersFromHouses(await containerRepository.listByShipmentIds([...houseIds], companyId))
        : (await masterJobContainerRepository.listByMasterJobId(id, companyId)).map(toMasterContainerLine);

    // An assignment to a shipment that left meanwhile is not shown, so it is not compared either.
    const asShown = (list: readonly MasterContainer[]) => list.map((c) => ({ ...c, shipmentIds: c.shipmentIds.filter((h) => houseIds.has(h)) }));
    const judge = (now: readonly MasterContainer[]) => {
      if (expected && !sameMasterContainers(asShown(expected), asShown(now))) throw APIError.aborted(MASTER_CONTAINERS_CHANGED);
    };
    judge(previous);

    // A house whose containers this save changes is held to its rule, all of them before anything is stored.
    if (editor && !isDetailsManager(editor.role)) {
      const lists = await containerRepository.listByShipmentIds([...houseIds], companyId);
      const boxes = (ls: readonly ContainerLine[]) => JSON.stringify(ls.map((l) => [normalizeContainerNumber(l.containerNumber), l.sealNumber, l.type]));
      const changed = houses.filter((h) => {
        const now = lists.filter((c) => c.shipmentId === h.id).map(toContainerLine);
        const next = houseContainerLines(h.id, now, cleaned, previous);
        return next !== null && boxes(next) !== boxes(now);
      });
      await this.assertMayChangeHouses(changed, editor);
    }

    // A Full Load has no list of its own (it is read from the houses), so nothing is stored.
    if (row.loadType !== FULL_LOAD && !(await masterJobContainerRepository.replaceForMasterJob(id, companyId, cleaned, expected && judge))) {
      throw APIError.notFound("Master job not found");
    }
    for (const house of houses) {
      await this.applyToHouse(house.id, companyId, userId, {}, cleaned, previous);
    }
    return this.get(id, companyId);
  }

  async linkShipments(id: string, companyId: string, shipmentIds: string[], userId: string): Promise<MasterJobDetail> {
    const row = await this.require(id, companyId);
    const shipments: ShipmentRecord[] = [];
    for (const shipmentId of shipmentIds) {
      const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
      if (!shipment) throw APIError.notFound(`Shipment ${shipmentId} not found`);
      shipments.push(shipment);
    }
    // Only shipments of the master job's filling go on it (lib/masterJobKind) - all checked before any is linked.
    await this.assertKindFits(row.mczNumber, companyId, shipments);
    // An invoiced shipment can't take the master job's ATA / ATD (its tax date). Every one is checked
    // before any is linked: linked one by one, those before it would stay on the master job, moved off
    // their old one's containers, while the answer says the link was refused.
    const locked = await this.invoicedTaxDateChanges(shipments, syncedShipmentData(row));
    if (locked.length > 0) {
      throw APIError.failedPrecondition(
        `${locked.join(", ")} ${locked.length === 1 ? "is already invoiced, so it" : "are already invoiced, so they"} can't take this master job's ATA / ATD — credit the invoice first; none of the shipments was linked`,
      );
    }
    const left: { shipment: ShipmentRecord; masterJobId: string | null }[] = [];
    try {
      for (const shipment of shipments) {
        await this.attachShipment(shipment.id, companyId, row.mczNumber, userId, { dropShares: false });
        left.push({ shipment, masterJobId: shipment.masterJobId });
      }
    } finally {
      // They carry nothing of the master jobs they left - also when a later one failed, as those
      // before it did leave theirs; this one's costs reach them when its split is processed.
      const moved = left.filter((l) => l.masterJobId && l.masterJobId !== id);
      await dropSharesOfLeftShipments(moved.map((l) => l.masterJobId));
      for (const l of moved) await this.askToResplit(l.masterJobId!, companyId, l.shipment, userId);
    }
    return this.get(id, companyId);
  }

  /**
   * Puts a shipment on the master job with this MCZ number (refused when there is none) and copies
   * the master job's values onto it. A shipment moved off another master job is taken
   * out of that one's container assignments, and carries its containers no more (mock test 4765):
   * with the new master job's assigned it would name both.
   */
  async attachShipment(shipmentId: string, companyId: string, mczNumber: string, userId: string, { dropShares = true } = {}): Promise<void> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound(`Shipment ${shipmentId} not found`);
    await this.assertKindFits(mczNumber, companyId, [shipment]);
    const linked = await shipmentService.linkMasterJob(shipmentId, companyId, mczNumber);
    try {
      const left = shipment.masterJobId && shipment.masterJobId !== linked?.masterJobId ? await this.containersGivenTo(shipment.masterJobId, companyId, shipment) : [];
      await this.syncShipment(shipmentId, companyId, userId, left);
    } catch (err) {
      // The house refused the master job's values (an invoiced job's ATA / ATD): it is not left
      // linked without them - it goes back to where it was (to none, when that one was deleted meanwhile), and the
      // refusal is the answer.
      const back = shipment.masterJobId ? await shipmentRepository.putOnMasterJob(shipmentId, companyId, shipment.masterJobId) : "gone";
      if (back === "gone") await shipmentRepository.updateForCompany(shipmentId, companyId, { masterJobId: null });
      throw err;
    }
    if (shipment.masterJobId && shipment.masterJobId !== linked?.masterJobId) {
      await this.unassignFromContainers(shipment.masterJobId, companyId, shipmentId);
    }
    // It carries nothing of a master job it left; the new one's costs reach it when its split is processed.
    if (dropShares && shipment.masterJobId !== linked?.masterJobId) {
      await dropSharesOfLeftShipments([shipment.masterJobId]);
      if (shipment.masterJobId) await this.askToResplit(shipment.masterJobId, companyId, shipment, userId);
    }
  }

  /**
   * Refuses shipments that don't belong on the master job with this MCZ number by their filling
   * (lib/masterJobKind): a CZFCL job on a CZCONSOL master, or a mix on a plain one. A number no
   * master job has is refused by the link itself.
   */
  private async assertKindFits(mczNumber: string, companyId: string, shipments: readonly ShipmentRecord[]): Promise<void> {
    const masterJob = await masterJobRepository.findByMczNumber(mczNumber, companyId);
    if (!masterJob) return;
    const linking = new Set(shipments.map((s) => s.id));
    const houses = (await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).filter((h) => !linking.has(h.id));
    // ... and of its freight mode: no rail job among sea LCL ones.
    const problem = linkKindProblem(masterJob, houses, shipments) ?? linkModeProblem(masterJob, houses, shipments);
    if (problem) throw APIError.failedPrecondition(problem);
  }

  /** `userId`: who takes it off, for the line asking to process the split again (askToResplit); left out, the company's service identity writes it. */
  async unlinkShipment(id: string, companyId: string, shipmentId: string, userId?: string): Promise<MasterJobDetail> {
    await this.require(id, companyId);
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment || shipment.masterJobId !== id) throw APIError.notFound("Shipment is not on this master job");
    await this.detachShipment(shipmentId, companyId, userId);
    return this.get(id, companyId);
  }

  /** Takes a shipment off its master job. It keeps its data; it just stops being assigned to any container. */
  async detachShipment(shipmentId: string, companyId: string, userId?: string): Promise<void> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound(`Shipment ${shipmentId} not found`);
    await shipmentService.unlinkMasterJob(shipmentId, companyId);
    if (shipment.masterJobId) await this.unassignFromContainers(shipment.masterJobId, companyId, shipmentId);
    await dropSharesOfLeftShipments([shipment.masterJobId]);
    if (shipment.masterJobId) await this.askToResplit(shipment.masterJobId, companyId, shipment, userId);
  }

  /**
   * A house left this master job (by any path that takes one off it: the Master Jobs page, the
   * shipment's page, a move onto another master job, a Co-Loading roll or removal): when the master
   * job's costs were split into shares and the shares still on its other houses no longer match the
   * split, a line in the leaving house's chat asks the master job's Handled By and Holiday Cover to
   * process the split again (Test Council S1-Q4 (b)). The split is a person's decision: nothing is
   * re-split here. Best effort: the house is off the master job either way.
   */
  private async askToResplit(masterJobId: string, companyId: string, house: { id: string; jobNumber: string }, userId?: string): Promise<void> {
    try {
      const { split } = await invoicing.invoicingMasterJobCosts({ masterJobId });
      if (!resplitNeeded(split)) return;
      const masterJob = await masterJobRepository.getByIdForCompany(masterJobId, companyId);
      if (!masterJob) return;
      const author = userId && isUuid(userId) ? userId : (await serviceActor(companyId)).userID;
      const notice = resplitNotice(house, masterJob, await companyUsers(), author);
      await shipmentCommentRepository.createForCompany(companyId, { shipmentId: house.id, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
    } catch (err) {
      log.warn(err, "master job: the people were not asked to process the split again after a shipment left", { masterJobId, shipmentId: house.id });
    }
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
    await this.require(id, companyId);
    const rows = await shipmentRepository.findByMasterJobId(id, companyId);
    const dims = await cargoDimensionRepository.listByShipmentIds(rows.map((r) => r.id), companyId);
    return rows
      .map((r) => ({
        shipmentId: r.id,
        jobNumber: r.jobNumber,
        freightTon: freightTons(dims.filter((d) => d.shipmentId === r.id), r).freightTon,
        houseBolNumber: r.houseBolNumber,
        cancelled: r.status === CANCELLED_STATUS,
      }))
      .sort((a, b) => compareJobNumbers(a.jobNumber, b.jobNumber));
  }

  /**
   * The containers this master job gave the shipment: what applyToHouse takes off it once it has left. None on a Full Load, whose containers are the houses' own - nor off a Full
   * Load shipment, whatever its master job is (a plain MCZ): its container goes with it.
   */
  private async containersGivenTo(id: string, companyId: string, shipment: Pick<ShipmentRecord, "id" | "loadType">): Promise<MasterContainer[]> {
    if (shipment.loadType === FULL_LOAD) return [];
    const row = await masterJobRepository.getByIdForCompany(id, companyId);
    if (!row || row.loadType === FULL_LOAD) return [];
    const containers = (await masterJobContainerRepository.listByMasterJobId(id, companyId)).map(toMasterContainerLine);
    return containers.filter((c) => c.shipmentIds.includes(shipment.id));
  }

  /** Copy the master job's filled-in values onto a shipment that was just linked to it; `left`: the containers of the one it left (containersGivenTo). */
  private async syncShipment(shipmentId: string, companyId: string, userId: string, left: MasterContainer[] = []): Promise<void> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment?.masterJobId) return;
    const row = await masterJobRepository.getByIdForCompany(shipment.masterJobId, companyId);
    if (!row) return;
    // On a Full Load the house is where containers come from, so its own list stays as it is.
    const containers =
      row.loadType === FULL_LOAD ? [] : (await masterJobContainerRepository.listByMasterJobId(row.id, companyId)).map(toMasterContainerLine);
    // A person links it (the Master Jobs page, the Shipments grid's Master Job dialog), so the values it
    // takes are theirs, as a master job's save is: the gate and Trucking get the fields they keep - an
    // ETA Warehouse/HUB copied from the new master job reaches the gate record (shipmentService.update's pushes).
    // A place the house has by the master job's code keeps its own text (mock council S4-7).
    // A house keeps its own Warehouse Received day: it is set at the house's own gate, never copied from the master job.
    const data = linkedHouseData(syncedShipmentData(row), shipment);
    // A container both master jobs list is the same box: it stays on the shipment.
    const here = new Set(containers.map((c) => normalizeContainerNumber(c.containerNumber)));
    const taken = left.filter((c) => !here.has(normalizeContainerNumber(c.containerNumber)));
    await this.applyToHouse(shipmentId, companyId, userId, data, containers, taken, "master_job");
  }

  /** The job numbers of the shipments that are invoiced and whose tax date (ATA / ATD) `synced` would change. */
  private async invoicedTaxDateChanges(shipments: readonly ShipmentRecord[], synced: ReturnType<typeof syncedShipmentData>): Promise<string[]> {
    const locked: string[] = [];
    for (const shipment of shipments) {
      if (changesTaxDate(shipment, synced) && (await shipmentService.isInvoiced(shipment.id))) locked.push(shipment.jobNumber);
    }
    return locked;
  }

  /** Refuses the save, naming the houses, when the editor may not change every one of them. */
  /** Refuses, naming them, a person who may not change the details of every house of the master job. */
  async assertMayChangeEveryHouse(id: string, companyId: string, editor: MasterJobEditor): Promise<void> {
    if (isDetailsManager(editor.role)) return;
    await this.assertMayChangeHouses(await shipmentRepository.findByMasterJobId(id, companyId), editor);
  }

  private async assertMayChangeHouses(
    houses: readonly { jobNumber: string; personInCharge: string; holidayCover: string }[],
    editor: MasterJobEditor,
  ): Promise<void> {
    if (isDetailsManager(editor.role)) return;
    const refused: string[] = [];
    for (const house of houses) {
      if (!(await shipmentService.mayChangeDetails(house, editor.userID, editor.role))) refused.push(house.jobNumber);
    }
    if (refused.length > 0) {
      throw APIError.permissionDenied(
        `Only the user in Handled By or Holiday Cover, or a manager, can change ${refused.join(", ")}, so this master job save would change ${refused.length === 1 ? "a shipment" : "shipments"} you can't`,
      );
    }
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

  // One shipmentService.update per house, so the audit log and the shipment's
  // own field rules apply exactly as for an edit made on the shipment.
  private async applyToHouse(
    shipmentId: string,
    companyId: string,
    userId: string,
    fields: Record<string, unknown>,
    masterContainers: MasterContainer[],
    /** The containers as they were given before (lib/masterJobSync houseContainerLines). */
    given: MasterContainer[],
    origin?: "master_job",
  ): Promise<void> {
    const house = (await containerRepository.listByShipmentId(shipmentId, companyId)).map(toContainerLine);
    const containers = houseContainerLines(shipmentId, house, masterContainers, given);
    const data: Record<string, unknown> = { ...fields };
    if (containers) {
      data.containers = containers;
      Object.assign(data, legacyContainerGroups(containers.map((c) => c.type)));
    }
    if (Object.keys(data).length === 0) return;
    // A container row the Master Job takes off a house gives its cargo lines to the shipment (container none): the
    // Master Job's page edits containers, never a house's cargo (Review 2, sailings: the R1-M3 harm by this path).
    await shipmentService.update(shipmentId, companyId, data as ShipmentUpdateData, userId, undefined, origin, undefined, { keepCargoOfRemovedContainers: containers !== null });
  }

  /**
   * Deletes a master job nothing hangs on (owner's decision, 23 Dec 2026): one left by a save that failed, or made by
   * mistake. With a shipment, a cost or a document it stays, and the answer says what it has. It is taken off the
   * Co-Loading sailing it was the Master Job of, as by hand there (coLoadingMasterJob.service unlink).
   * Its number is never used again. Any user may, as they may change it. `unchangedSince`: refused once anybody changed it.
   */
  async deleteEmpty(id: string, companyId: string, userId: string, unchangedSince?: string): Promise<void> {
    const row = await this.require(id, companyId);
    const has = (what: string) => APIError.failedPrecondition(`${row.mczNumber} is not empty: it has ${what}. Only a master job with no shipments, costs or documents can be deleted`);
    // Invoicing keeps the costs. When it can't be asked nothing is deleted: its error is the answer.
    const { lines } = await invoicing.invoicingMasterJobCosts({ masterJobId: id });
    if (lines.length > 0) throw has(lines.length === 1 ? "1 cost" : `${lines.length} costs`);
    const result = await masterJobRepository.deleteEmpty(id, companyId, { id: userId, name: await userNameOf(userId) }, unchangedSince);
    if (!result) throw APIError.notFound("Master job not found");
    if (result.deleted) return;
    if (result.changed) throw APIError.aborted(`${row.mczNumber} was changed meanwhile, so it was not deleted`);
    const count = (n: number, one: string) => (n === 0 ? "" : n === 1 ? `1 ${one}` : `${n} ${one}s`);
    throw has([count(result.shipments, "shipment"), count(result.documents, "document")].filter(Boolean).join(" and "));
  }

  private async unassignFromContainers(id: string, companyId: string, shipmentId: string): Promise<void> {
    await masterJobContainerRepository.unassignShipment(id, companyId, shipmentId, toMasterContainerLine);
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
