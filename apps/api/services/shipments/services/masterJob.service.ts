import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, invoicing, warehouseConcept } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { resplitNeeded, resplitNotice } from "../lib/masterJobResplit";
import { SWITCHED_JOB } from "../lib/warehouseFence";
import { receivedDayFence } from "../lib/masterJobReceived";
import { isUuid } from "../../../lib/uuid";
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
import { isDetailsManager, isOpenToPerson, touchesDetails, warehouseReceivedRefusal } from "../lib/shipmentEditRule";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { businessDay } from "../../../lib/businessDate";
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
  "warehouseReceivedDate",
  "vgmClosing",
  "siClosing",
  "amsDeadline",
  "isfDeadline",
]);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Warehouse Received set on a master job is written onto its houses, so a person's save keeps the
// shipment's rule for it (lib/shipmentEditRule): on the master job itself (a house linked later
// takes its date), and on each house as it stands - one received or released already included.
function assertWarehouseReceived(
  masterJob: Pick<MasterJobRecord, "warehouseReceivedDate">,
  data: Record<string, unknown>,
  houses: readonly Pick<ShipmentRecord, "jobNumber" | "warehouseReceivedDate" | "warehouseReleasedDate">[],
  role: string,
): void {
  if (!("warehouseReceivedDate" in data)) return;
  const asked = { warehouseReceivedDate: (data.warehouseReceivedDate as string | null) ?? null };
  const today = businessDay(new Date());
  const own = warehouseReceivedRefusal(masterJob, asked, role, today);
  if (own) throw APIError.permissionDenied(own);
  for (const house of houses) {
    const refusal = warehouseReceivedRefusal(house, asked, role, today);
    if (refusal) throw APIError.permissionDenied(`${house.jobNumber}: ${refusal}`);
  }
}

/**
 * The houses among `ids` whose warehouse work is in Warehouse Concept (a switched company's jobs that
 * are positions there). None when Warehouse Concept cannot be asked: the master job saves as before.
 */
async function switchedHouses(ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  try {
    return new Set((await warehouseConcept._internalSwitchedJobs({ shipmentIds: [...ids] })).shipmentIds);
  } catch (err) {
    log.warn(err, "master job: whether its houses' warehouse work is in Warehouse Concept could not be asked");
    return new Set();
  }
}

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
  async create(companyId: string, userId?: string, fromShipmentIds: readonly string[] = []): Promise<MasterJobItem> {
    // Who created it, by e-mail as on a shipment ("" when the user can't be looked up).
    const createdBy = userId ? await userEmailOf(userId) : "";
    const ids = [...new Set(fromShipmentIds)].filter(isUuid);
    const houses = await masterJobRepository.liveShipmentsByIds(companyId, ids);
    const row = await masterJobRepository.createWithMczNumber(companyId, createdBy, agreedHouseValues(houses));
    return toItem(row, 0);
  }

  /**
   * The master job of a Master B/L (a pre-alert's reading): the live one that has it already -
   * read twice, a pre-alert goes under the same master job - else a new one holding it. Without a
   * Master B/L, a new one, starting with what the houses it is made for agree on (create).
   */
  async createForMasterBol(
    companyId: string,
    masterBol: string,
    userId?: string,
    fromShipmentIds: readonly string[] = [],
  ): Promise<{ masterJob: MasterJobItem; reused: boolean }> {
    if (!billOfLadingKey(masterBol)) return { masterJob: await this.create(companyId, userId, fromShipmentIds), reused: false };
    const createdBy = userId ? await userEmailOf(userId) : "";
    const { row, reused } = await masterJobRepository.findOrCreateForMasterBol(companyId, masterBol, createdBy);
    return { masterJob: reused ? await this.itemOf(row, companyId) : toItem(row, 0), reused };
  }

  // `editor`: the person saving, when it is their edit (the Master Jobs page, and a date or vessel
  // from a house's Tracking tab: an event recorded or confirmed, a notice kept). A save that writes
  // a house's details is held to that house's rule, all houses before any is written. Left out only
  // by the app's own writes, which aren't held to it.
  async update(id: string, companyId: string, sent: MasterJobUpdate, userId: string, editor?: MasterJobEditor): Promise<MasterJobItem> {
    const existing = await this.require(id, companyId);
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
    for (const key of Object.keys(clean)) {
      if (!DATE_FIELDS.has(key)) continue;
      if (clean[key] === "") clean[key] = null;
      // Values read off a document reach here too; refuse a non-date instead of failing in the DB.
      else if (typeof clean[key] === "string" && !ISO_DATE.test(clean[key])) {
        throw APIError.invalidArgument(`${key} must be a date as "YYYY-MM-DD"`);
      }
    }
    clearStaleTimes(clean, existing);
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
    if (editor) assertWarehouseReceived(existing, clean, houses, editor.role);
    // A house whose warehouse work is in Warehouse Concept has its Warehouse Received day set at its
    // own gate (Owl Council 2, L9: one received day copied onto every house would mark a house the
    // tally found "not arrived" as received). The day is refused here for such a house, never copied.
    const switched = "warehouseReceivedDate" in synced ? await switchedHouses(houses.map((h) => h.id)) : new Set<string>();
    // Emptying the Master Job's day goes through - it is what this refusal tells the user to do - and is not
    // written onto the switched houses: each keeps the day its own gate set (Test Council S5-11).
    const { fenced, keep } = "warehouseReceivedDate" in synced ? receivedDayFence(houses, switched, synced.warehouseReceivedDate as string | null) : { fenced: [], keep: new Set<string>() };
    if (fenced.length) throw APIError.failedPrecondition(`${fenced.map((h) => h.jobNumber).join(", ")}: ${SWITCHED_JOB}. Leave Warehouse Received empty on the master job.`);

    // The Load Type names the reference (lib/masterJobNumber), in the same write. It locks once
    // set, so a master job goes from its plain MCZ to its letters only once.
    if (data.loadType) clean.mczNumber = masterJobNumberFor(existing.mczNumber, data.loadType);
    const row = await masterJobRepository.updateForCompany(id, companyId, clean as MasterJobUpdate);
    if (!row) throw APIError.notFound("Master job not found");
    if (houses.length > 0) {
      for (const house of houses) {
        // The synced keys are shipment columns; blanks clear them (null on a date).
        // (A switched house is left out of a clear of Warehouse Received: its own gate's day stays - S5-11.)
        const { warehouseReceivedDate: _own, ...rest } = synced as Record<string, unknown>;
        const forHouse = keep.has(house.id) ? rest : synced;
        if (Object.keys(forHouse).length === 0) continue;
        await shipmentService.update(house.id, companyId, forHouse as ShipmentUpdateData, userId, undefined, "master_job");
      }
    }
    return this.itemOf(row, companyId);
  }

  async setContainers(id: string, companyId: string, lines: MasterJobContainerLine[], userId: string, editor?: MasterJobEditor): Promise<MasterJobDetail> {
    const row = await this.require(id, companyId);
    const numbers = lines.map((l) => normalizeContainerNumber(l.containerNumber));
    const bad = lines.find((l, i) => !numbers[i] || !isValidContainerNumber(l.containerNumber));
    if (bad) {
      throw APIError.invalidArgument(
        `Container number "${bad.containerNumber}" must be 4 letters followed by 7 digits (e.g. MSKU1234567)`,
      );
    }
    const duplicate = numbers.find((n, i) => numbers.indexOf(n) !== i);
    if (duplicate) throw APIError.invalidArgument(`Container ${duplicate} is listed twice`);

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
    // Containers removed from the master job stay "known" with no assignment, so
    // the houses that carried them drop them too.
    const kept = new Set(numbers);
    const removed: MasterContainer[] = previous
      .filter((p) => !kept.has(normalizeContainerNumber(p.containerNumber)))
      .map((p) => ({ ...p, shipmentIds: [] }));
    const masterContainers = [...cleaned, ...removed];

    // A house whose containers this save changes is held to its rule, all of them before anything is stored.
    if (editor && !isDetailsManager(editor.role)) {
      const lists = await containerRepository.listByShipmentIds([...houseIds], companyId);
      const boxes = (ls: readonly ContainerLine[]) => JSON.stringify(ls.map((l) => [normalizeContainerNumber(l.containerNumber), l.sealNumber, l.type]));
      const changed = houses.filter((h) => {
        const now = lists.filter((c) => c.shipmentId === h.id).map(toContainerLine);
        const next = houseContainerLines(h.id, now, masterContainers);
        return next !== null && boxes(next) !== boxes(now);
      });
      await this.assertMayChangeHouses(changed, editor);
    }

    // A Full Load has no list of its own (it is read from the houses), so nothing is stored.
    if (row.loadType !== FULL_LOAD) await masterJobContainerRepository.replaceForMasterJob(id, companyId, cleaned);
    for (const house of houses) {
      await this.applyToHouse(house.id, companyId, userId, {}, masterContainers);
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
   * Puts a shipment on the master job with this MCZ number (created when new) and copies
   * the master job's values onto it. A shipment moved off another master job is taken
   * out of that one's container assignments.
   */
  async attachShipment(shipmentId: string, companyId: string, mczNumber: string, userId: string, { dropShares = true } = {}): Promise<void> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound(`Shipment ${shipmentId} not found`);
    await this.assertKindFits(mczNumber, companyId, [shipment]);
    const linked = await shipmentService.linkMasterJob(shipmentId, companyId, mczNumber, userId);
    try {
      await this.syncShipment(shipmentId, companyId, userId);
    } catch (err) {
      // The house refused the master job's values (an invoiced job's ATA / ATD): it is not left
      // linked without them - it goes back to where it was, and the refusal is the answer.
      await shipmentRepository.updateForCompany(shipmentId, companyId, { masterJobId: shipment.masterJobId });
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
   * master job has yet is a new, empty master job: anything fits it.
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

  /** Copy the master job's filled-in values onto a shipment that was just linked to it. */
  private async syncShipment(shipmentId: string, companyId: string, userId: string): Promise<void> {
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
    // A house whose warehouse work is in Warehouse Concept keeps its own Warehouse Received day (Owl Council 2, L9).
    const data = linkedHouseData(syncedShipmentData(row), shipment);
    if ("warehouseReceivedDate" in data && (await switchedHouses([shipmentId])).has(shipmentId)) delete data.warehouseReceivedDate;
    await this.applyToHouse(shipmentId, companyId, userId, data, containers, "master_job");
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
    origin?: "master_job",
  ): Promise<void> {
    const house = (await containerRepository.listByShipmentId(shipmentId, companyId)).map(toContainerLine);
    const containers = houseContainerLines(shipmentId, house, masterContainers);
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
