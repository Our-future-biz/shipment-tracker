import log from "encore.dev/log";
import { APIError } from "encore.dev/api";
import { sql } from "drizzle-orm";
import { shipments } from "~encore/clients";
import { db } from "../db/db";
import { gateMovementRepository, hasStamp } from "../repositories/gateMovement.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import { dockSlotRepository } from "../repositories/warehouseRecords.repository";
import { gateMovementTable, type GateEvent, type GateReleaseLine, type NewGateMovementRecord } from "../schemas/gateMovement.schema";
import type { WarehouseTaskRecord } from "../schemas/warehouseTask.schema";
import type {
  GateCustomsMode,
  GateCustomsStatus,
  GateHandling,
  GateMovementInput,
  GateOperationType,
  GateVisit,
  WarehouseImportResult,
} from "../interfaces/gate.interfaces";
import { CUSTOMS_CLEARED, CUSTOMS_STATUSES, customsLine, isCustomsStatus } from "./customs";
import { cleanMrn, copiedMrnFollows, MRN_FROM_SHIPMENT } from "./overrideCustoms";
import { clearedBy } from "./customsClearedBy";
import { BL_GATE, blFollowsShipment, blLineDiffers, blLineFromShipment } from "./releaseLines";
import { DEFAULT_CHECKLIST, defaultReleaseGates, gateMovementService, isDomestic, normalizeLegs, visitOfHandling } from "./gateMovement.service";
import { PICKUP_PIN_GATE } from "./pickupPin";
import { customsModeOf } from "./shipmentProcedure";
import { EXCEPTION_GATE } from "./osd";
import { CANCELLED_GATE } from "./cancelledJob";
import { isManager, userName } from "./users";
import { syncStockForMovement } from "./warehouseStockSync";
import { copiedCargo, copiedDangerous, importedDangerous, refreshedDangerous } from "./copiedCargo";
import { carriedReceivedDay, importRefusal } from "./importRules";
import { pragueDayStart } from "./storage";
import { COPIED_FIELD_LABELS, followKeeps } from "./shipmentCopy";
import { tripFiguresOf } from "./tripSource";
import { isUniqueViolation } from "../../../lib/db/errors";
import { isUuid } from "../../../lib/uuid";
import { toTaskItem } from "./warehouse.service";
import type { WarehouseTaskItem } from "../interfaces/interfaces";

// Bringing shipments into the warehouse. Each shipment becomes a position (WCZ reference) and
// its gate record in ONE transaction, so there is never a position without its gate record or
// a reference used for nothing. The gate record copies the shipment's data once; "Refresh from
// shipment" copies it again on request; the customs status, Customer and Customer's PIC follow the
// shipment on their own (shipmentFollow.service, gateParties.service).

export type Shipment = Awaited<ReturnType<typeof shipments.shipmentGet>>["shipment"];

/** Shipments one import request may carry. */
export const MAX_IMPORT = 200;
const PARALLEL_FETCHES = 4;

/*
 * How a shipment maps to the gate record (also on the warehouse Read me tab):
 *
 *   handling        Export when the trade direction says export, Domestic when it says domestic,
 *                   else Import.
 *   visit           Import cargo leaves through the gate (výdej), export and domestic cargo
 *                   arrive (příjem; domestic leaves again through the WH release).
 *   domestic        LCL consolidation (cross-dock through our hub), customs mode SCP, release
 *                   gates without any customs line, no pick-up PIN.
 *   operation type  Full Load by sea or rail, or with a container number → FCL stripping (Import)
 *                   or FCL stuffing (Export); Consolidation → LCL consolidation; Project
 *                   Shipment, or Full Load by road or air without a container → Cargo storage;
 *                   no load type → LCL consolidation.
 *   customs mode    The shipment's customs procedure when the gate knows it (SCP, JSD, T1, T2L,
 *                   ATA Carnet, RDT, C-Goods), else SCP.
 *   customs status  The shipment's customs status when valid, else the first status. It drives
 *                   the Customs line of the release gates and keeps following the shipment.
 *   release gates   The set for the operation type; import (outbound) records of a shipment
 *                   also wait for the pick-up PIN.
 */
export type ShipmentMappingInput = Partial<Pick<Shipment, "tradeDirection" | "loadType" | "freightMode" | "containerNumber" | "customsProcedure" | "customsStatus">>;

export function gateFieldsFromShipment(s: ShipmentMappingInput): {
  handling: GateHandling;
  visit: GateVisit;
  operationType: GateOperationType;
  customsMode: GateCustomsMode;
  customsStatus: GateCustomsStatus;
} {
  const direction = s.tradeDirection ?? "";
  // Domestic (road jobs Trucking makes): in at our hub, out again; no customs, no pick-up PIN.
  if (/domestic/i.test(direction)) {
    const customsStatus = isCustomsStatus(s.customsStatus) ? s.customsStatus : CUSTOMS_STATUSES[0]!;
    return { handling: "Domestic", visit: "příjem", operationType: "LCL consolidation", customsMode: "SCP", customsStatus };
  }
  const handling: GateHandling = /export/i.test(direction) ? "Export" : "Import";
  const load = (s.loadType ?? "").trim();
  // Sea and rail go in containers - except break bulk, which is loose.
  const mode = s.freightMode ?? "";
  const box = (/sea|rail/i.test(mode) && !/break\s*bulk/i.test(mode)) || !!(s.containerNumber ?? "").trim();
  let operationType: GateOperationType = "LCL consolidation";
  if (/^full/i.test(load) && box) operationType = handling === "Export" ? "FCL stuffing" : "FCL stripping";
  else if (/consol/i.test(load)) operationType = "LCL consolidation";
  else if (/project/i.test(load) || /^full/i.test(load)) operationType = "Cargo storage";
  const customsMode = customsModeOf(s.customsProcedure);
  const customsStatus = isCustomsStatus(s.customsStatus) ? s.customsStatus : CUSTOMS_STATUSES[0]!;
  return { handling, visit: handling === "Import" ? "výdej" : "příjem", operationType, customsMode, customsStatus };
}

/**
 * "Refresh from shipment" finds another customs procedure on the shipment than the record holds (Test Council
 * S3-Q2): reported, never copied. Domestic cargo has no customs procedure to compare.
 */
export const procedureDiffers = (m: { handling: string; customsMode: string }, shipmentMode: string): boolean => !isDomestic(m.handling) && shipmentMode !== m.customsMode;

// The shipment's data copied onto its gate record (and again by "Refresh from shipment").
export function copiedFields(s: Partial<Shipment>) {
  return {
    customer: s.customer ?? "",
    customerRef: s.customerReference ?? "",
    customerContact: s.customerPic ?? "",
    // As the shipment holds it (a user's e-mail there too); not checked against the users here.
    shipmentOwner: s.personInCharge ?? "",
    // Pieces, weight and volume as the shipment declares them ("1,353" pieces, "4,2" t): copiedCargo.
    ...copiedCargo(s),
    packing: s.typeOfPackages ?? "",
    freightMode: s.freightMode ?? "",
    loadType: s.loadType ?? "",
    commodity: s.cargoDescription ?? "",
    jobNumber: s.jobNumber ?? "",
    pol: s.pol ?? "",
    pod: s.pod ?? "",
    etd: s.estimatedDeparture ?? "",
    eta: s.estimatedArrival ?? "",
    etaWarehouse: s.etaWarehouse ?? "",
    closingDate: s.closingDate ?? "",
    vessel: s.vessel ?? "",
    voyage: s.voyage ?? "",
    containerNumber: s.containerNumber ?? "",
    sealNumber: s.sealNumber ?? "",
    bookingNumber: s.bookingNumber ?? "",
    hblNumber: s.houseBolNumber ?? "",
    mblNumber: s.masterBolNumber ?? "",
  };
}

const FIELD_LABELS = COPIED_FIELD_LABELS;

// Cargo figures and container / seal the gate may have corrected at the gate. Once the record
// has a stamp, a refresh fills them only while blank; a different value is reported as
// "differs from shipment" and kept.
const GATE_CHECKED: ReadonlySet<string> = new Set(["colli", "weightKg", "measureCbm", "packing", "containerNumber", "sealNumber"]);
const isBlank = (v: unknown) => v === null || v === undefined || v === "" || v === 0;
const shown = (v: unknown) => {
  const t = isBlank(v) ? "—" : String(v);
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};

/**
 * The declaration's MRN a new record takes from its cleared shipment, by the follow's own rule (shipmentFollow): the
 * release MRN of outbound cargo, the export MRN of export cargo; "" when there is none. Being a copy it passes no T1
 * line and is never the reused arrival MRN (overrideCustoms), as when the follow brings it.
 */
const mrnFromShipment = (g: Pick<ReturnType<typeof gateFieldsFromShipment>, "visit" | "handling" | "customsStatus">, s: Partial<Shipment>): string =>
  (g.visit === "výdej" || g.handling === "Export") && g.customsStatus === CUSTOMS_CLEARED && copiedMrnFollows({}, s.mrn) ? cleanMrn(s.mrn) : "";

/** Who cleared the shipment, asked only when a new record takes its MRN (before the transaction: Shipments is another service). */
const mrnByOf = (s: Shipment) => (mrnFromShipment(gateFieldsFromShipment(s), s) ? clearedBy(s.id) : Promise.resolve(MRN_FROM_SHIPMENT));

// The gate record of a shipment's position, as it is stored. `mrnBy`: who cleared the shipment (mrnByOf).
export function linkedRecord(companyId: string, task: Pick<WarehouseTaskRecord, "id" | "taskId">, s: Partial<Shipment>, by: string, now: Date, mrnBy = MRN_FROM_SHIPMENT): NewGateMovementRecord {
  const g = gateFieldsFromShipment(s);
  const mrn = mrnFromShipment(g, s);
  const mrnEvent: GateEvent[] = mrn
    ? [{ kind: "customsFromShipment", label: `${g.visit === "výdej" ? "Release" : "Export"} MRN from shipment: ${mrn}`, at: now.toISOString(), by: "Shipments", detail: `cleared by ${mrnBy}` }]
    : [];
  const event: GateEvent = {
    kind: "created",
    label: `Created from shipment ${s.jobNumber || "—"} as ${task.taskId}`,
    at: now.toISOString(),
    by,
    detail: `${g.handling} · ${g.operationType} · ${g.customsMode}`,
  };
  // Cargo the shipment already has as received comes in with that day (Owl Council 2, M6 / T5: it came
  // in as Expected, and the Warehouse's own receipt then wrote a new received date over the shipment's).
  // Outbound cargo: the day is its "Received in warehouse" - its free time runs from it, and a count
  // on the phone keeps it. Inbound cargo: the day is its gate-in, so the receipt still to be counted
  // here writes no received date back.
  const carried = carriedReceivedDay(s);
  const carriedOver: Partial<NewGateMovementRecord> = !carried
    ? {}
    : g.visit === "výdej"
      ? { loadInDate: carried, status: "In Warehouse" }
      : { gateIn: pragueDayStart(carried), status: "In Warehouse" };
  const carriedEvent: GateEvent[] = carried
    ? [{ kind: "carriedOver", label: `Carried over from the Warehouse: received ${carried}`, at: now.toISOString(), by, detail: "The shipment's Warehouse Received day is kept — count the cargo and note its location" }]
    : [];
  return {
    companyId,
    gateRef: task.taskId,
    warehouseTaskId: task.id,
    ...g,
    // The shipment's procedure as read, for the "differs from shipment" mark (WHC-2420); Domestic's g.customsMode is SCP by rule.
    shipmentCustomsMode: customsModeOf(s.customsProcedure),
    ...copiedFields(s),
    // The shipment's dangerous-goods mark and the UN numbers its cargo lines name (Owl Council 2, T8).
    ...importedDangerous(copiedDangerous(s)),
    ...carriedOver,
    // Cleared already: with its MRN from the start, not from the first follow after it.
    ...(mrn ? { departureMrn: mrn, departureMrnBy: mrnBy } : {}),
    transportLegs: normalizeLegs([]),
    checklist: DEFAULT_CHECKLIST,
    // Import rows are outbound and linked to the task's shipment: they wait for the pick-up PIN.
    // The B/L line reads the shipment from the start, as the follow keeps it: it named originals to an air job until then.
    releaseGates: defaultReleaseGates(g.handling, g.operationType, g.customsStatus, { pickupPin: g.handling === "Import", linked: true }).map((x) =>
      x.g === BL_GATE && blFollowsShipment({ shipmentId: task.id, handling: g.handling }) ? blLineFromShipment(s) : x,
    ),
    // …and that PIN stays required even if the task link goes away (see pickupShipmentId).
    pickupShipmentId: g.handling === "Import" ? (s.id ?? null) : null,
    events: [event, ...mrnEvent, ...carriedEvent],
    updatedBy: by,
    shipmentCheckedAt: now,
  };
}

// Why a shipment could not be imported, in our words (the upstream error is logged).
function reasonOf(err: unknown): string {
  if (err instanceof APIError && err.code === "not_found") return "Shipment not found";
  if (err instanceof APIError && (err.code === "permission_denied" || err.code === "unauthenticated")) return "You may not read this shipment";
  log.warn(err, "warehouse: shipment could not be read for the import");
  return "The shipment could not be read — try again";
}

// Reads shipments, at most PARALLEL_FETCHES at a time, with the caller's access.
async function fetchShipments(ids: string[]) {
  const out = new Map<string, { shipment: Shipment } | { error: unknown }>();
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        out.set(id, { shipment: (await shipments.shipmentGet({ shipmentId: id })).shipment });
      } catch (error) {
        out.set(id, { error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_FETCHES, ids.length) }, worker));
  return out;
}

class WarehouseImportService {
  // One shipment into the warehouse: its position and gate record in one transaction. A
  // shipment already in the warehouse keeps its position (created: false); if that position
  // never had a gate record, it gets one now.
  async importOne(companyId: string, by: string, s: Shipment, now = new Date()) {
    const mrnBy = await mrnByOf(s);
    try {
      return await db.transaction(async (tx) => {
        const { task, created } = await warehouseTaskRepository.createInTx(tx, companyId, s.id, now);
        let movementId: string | null;
        if (created || !(await gateMovementRepository.taskHasMovement(task.id, companyId, tx))) {
          movementId = (await gateMovementRepository.create(linkedRecord(companyId, task, s, by, now, mrnBy), tx)).id;
          // Carried over as received: its stock line opens with it (nothing to do otherwise).
          if (carriedReceivedDay(s)) await syncStockForMovement(tx, companyId, movementId, { by, why: "carried over from the Warehouse" });
        } else {
          movementId = await gateMovementRepository.liveIdForTask(task.id, companyId, tx);
        }
        return { task, created, movementId };
      });
    } catch (err) {
      // Added by another path at the same moment: it is in the warehouse.
      if (!isUniqueViolation(err)) throw err;
      const task = await warehouseTaskRepository.findLiveForShipment(companyId, s.id);
      if (!task) throw err;
      return { task, created: false, movementId: await gateMovementRepository.liveIdForTask(task.id, companyId) };
    }
  }

  /**
   * Adds one shipment to the warehouse (the "Add" of one job): read from Shipments as the caller, which
   * answers not_found unless it is the caller's company's. A cancelled shipment, or cargo the warehouse
   * already released, is not brought in (importRules); one already a position keeps it. `created` false: it was in
   * the warehouse already, and its position is answered.
   */
  async createForShipment(companyId: string, userId: string, shipmentId: string): Promise<{ task: WarehouseTaskItem; created: boolean }> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("The shipment id is not valid");
    const { shipment } = await shipments.shipmentGet({ shipmentId });
    const refusal = importRefusal(shipment);
    if (refusal && !(await warehouseTaskRepository.findLiveForShipment(companyId, shipment.id))) throw APIError.failedPrecondition(refusal);
    const { task, created } = await this.importOne(companyId, await userName(userId), shipment);
    return { task: toTaskItem(task), created };
  }

  // Imports shipments in one request: each is read from Shipments (a few at a time), then gets
  // its position and gate record. One result per shipment, in the order sent; a shipment that
  // cannot be read fails with the reason and uses no reference.
  async importShipments(companyId: string, userId: string, shipmentIds: string[]): Promise<WarehouseImportResult[]> {
    const ids = [...new Set((shipmentIds ?? []).map((id) => id.trim()).filter(Boolean))];
    if (!ids.length) throw APIError.invalidArgument("Choose at least one shipment");
    if (ids.length > MAX_IMPORT) throw APIError.invalidArgument(`At most ${MAX_IMPORT} shipments per import`);
    const by = await userName(userId);
    const fetched = await fetchShipments(ids);
    const results: WarehouseImportResult[] = [];
    for (const shipmentId of ids) {
      const f = fetched.get(shipmentId)!;
      const base = { shipmentId, jobNumber: "", taskId: null, ref: "", movementId: null, reason: "" };
      if ("error" in f) {
        results.push({ ...base, outcome: "failed", reason: reasonOf(f.error) });
        continue;
      }
      // A cancelled shipment, or cargo the warehouse already released, is not brought in (importRules); one already a position keeps it.
      const refusal = importRefusal(f.shipment);
      if (refusal && !(await warehouseTaskRepository.findLiveForShipment(companyId, shipmentId))) {
        results.push({ ...base, jobNumber: f.shipment.jobNumber ?? "", outcome: "failed", reason: refusal });
        continue;
      }
      try {
        const r = await this.importOne(companyId, by, f.shipment);
        results.push({
          ...base,
          jobNumber: f.shipment.jobNumber ?? "",
          outcome: r.created ? "created" : "already",
          taskId: r.task.id,
          ref: r.task.taskId,
          movementId: r.movementId,
        });
      } catch (err) {
        log.error(err, "warehouse: position not made for an imported shipment", { shipmentId });
        results.push({ ...base, jobNumber: f.shipment.jobNumber ?? "", outcome: "failed", reason: "The position could not be made — try again" });
      }
    }
    return results;
  }

  // "Create new": a position of its own (WCZ reference, no shipment) and its gate record in one
  // transaction. The record is checked and filled in before the reference is taken.
  async createPosition(companyId: string, userId: string, input: GateMovementInput, role = "user") {
    const handling: GateHandling = input.handling === "Export" || input.handling === "Domestic" ? input.handling : "Import";
    const record = await gateMovementService.buildRecord(companyId, userId, {
      ...input,
      gateRef: "(new position)",
      warehouseTaskId: undefined,
      pin: undefined,
      // A job's customs status is kept only when the gate knows it; otherwise the gate default applies.
      customsStatus: isCustomsStatus(input.customsStatus) ? input.customsStatus : undefined,
      handling,
      // Import cargo leaves through the gate, export and domestic cargo arrive — as for shipment positions.
      visit: visitOfHandling(handling),
    }, role);
    const { task, movementId } = await db.transaction(async (tx) => {
      const { task } = await warehouseTaskRepository.createInTx(tx, companyId, null);
      const row = await gateMovementRepository.create({ ...record, gateRef: task.taskId, warehouseTaskId: task.id }, tx);
      // Nothing to do unless the new record already counts as received (e.g. a typed received date).
      await syncStockForMovement(tx, companyId, row.id, { by: record.updatedBy ?? "", why: "position created" });
      return { task, movementId: row.id };
    });
    return { task, movement: await gateMovementService.get(movementId, companyId) };
  }

  // Copies the shipment's data onto its gate record again (any user, logged with what changed,
  // old → new). Once the record has a stamp, cargo figures, container and seal the gate may have
  // corrected are filled only while blank; differing ones are kept and reported (`differs`).
  // The operation type is mapped again only while the record has no stamp; a new operation type
  // rebuilds the release gates, keeping the ticks of lines that stay and the Pick-up PIN line. The
  // customs procedure is not copied again (Test Council S3-Q2): a manager changes it on the record.
  // The customs status follows the shipment until the release.
  /**
   * "Refresh from shipment", by a person - or `auto`, by the shipment follow (shipmentFollow.service) with the
   * shipment it read: then the fields the warehouse typed itself stay (shipmentCopy followKeeps), nothing is
   * written when nothing changed, and a record changed meanwhile is left for the next read (null).
   */
  async refreshFromShipment(id: string, companyId: string, userId: string) {
    const done = await this.refreshCore(id, companyId, userId);
    if (!done || !("movement" in done)) throw APIError.aborted("The record changed meanwhile — refresh again");
    return done;
  }

  /** The shipment follow's copy (refreshCore `auto`): the record as written, or null when nothing changed or it changed meanwhile. */
  async followShipment(id: string, companyId: string, shipment: Shipment) {
    const done = await this.refreshCore(id, companyId, null, { shipment });
    return done && !("movement" in done) ? done : null;
  }

  private async refreshCore(id: string, companyId: string, userId: string | null, auto?: { shipment: Shipment }) {
    const m = await gateMovementRepository.findById(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    if (!m.shipmentId) throw APIError.failedPrecondition("This record is not linked to a shipment");
    const shipment = auto ? auto.shipment : (await shipments.shipmentGet({ shipmentId: m.shipmentId })).shipment;
    const own = auto ? followKeeps(m, tripFiguresOf(m.transportLegs)) : new Set<string>();
    const now = new Date();
    const changes: Partial<NewGateMovementRecord> = {};
    const names: string[] = [];
    const details: string[] = [];
    const differs: string[] = [];
    const stamped = hasStamp(m);
    const copied = copiedFields(shipment);
    for (const [k, v] of Object.entries(copied) as [keyof typeof copied, string | number][]) {
      if (m[k] === v) continue;
      const label = FIELD_LABELS[k] ?? k;
      // Followed by itself: what the warehouse typed stays.
      if (own.has(k)) continue;
      // The follow brings ETA Warehouse/HUB by its own guarded step (shipmentFollow: only while the record still holds the date
      // read), so a read of the shipment older than a change pushed meanwhile never writes over it.
      if (auto && k === "etaWarehouse") continue;
      if (stamped && GATE_CHECKED.has(k) && !isBlank(m[k])) {
        differs.push(`${label}: gate ${shown(m[k])}, shipment ${shown(v)}`);
        continue;
      }
      (changes as Record<string, unknown>)[k] = v;
      names.push(label);
      details.push(`${label}: ${shown(m[k])} → ${shown(v)}`);
    }

    // Dangerous goods: the shipment's mark turns the gate's on and brings its UN numbers; it never takes a mark off.
    const dangerous = refreshedDangerous(m, copiedDangerous(shipment));
    if (dangerous) {
      changes.dangerousGoods = true;
      changes.unNumber = dangerous.unNumber;
      names.push("dangerous goods");
      details.push(`dangerous goods: ${m.dangerousGoods ? "Yes" : "—"} ${shown(m.unNumber)} → Yes ${shown(dangerous.unNumber)}`);
    }

    // The operation type by the record's own Load Type, freight mode and container where the warehouse typed them.
    const kept = (k: "loadType" | "freightMode" | "containerNumber") => (own.has(k) ? { [k]: m[k] } : {});
    const mapped = gateFieldsFromShipment({ ...shipment, tradeDirection: m.handling, ...kept("loadType"), ...kept("freightMode"), ...kept("containerNumber") });
    let customsStatus = m.customsStatus;
    if (!m.impRelease && isCustomsStatus(shipment.customsStatus) && shipment.customsStatus !== m.customsStatus) {
      customsStatus = changes.customsStatus = shipment.customsStatus;
      names.push("customs status");
      details.push(`customs status: ${shown(m.customsStatus)} → ${shown(shipment.customsStatus)}`);
    }
    let gates: GateReleaseLine[] = m.releaseGates;
    // The customs procedure is never copied again (Test Council S3-Q2, answer (b)): on a linked record it is a
    // manager's to change, with a reason (Owl Council 2, C1) - but anybody may edit it in Shipments, and Refresh
    // (any user) then put T1 on the record, where a first departure MRN passes the Customs line. A procedure that
    // differs from the shipment's is kept and said, as the gate's own figures are.
    // Kept as read for the "differs from shipment" mark (WHC-2420): bookkeeping, not named among the changes.
    const shipmentMode = customsModeOf(shipment.customsProcedure);
    if (shipmentMode !== m.shipmentCustomsMode) changes.shipmentCustomsMode = shipmentMode;
    if (procedureDiffers(m, mapped.customsMode)) differs.push(`customs procedure: gate ${shown(m.customsMode)}, shipment ${shown(mapped.customsMode)} (a manager changes it here, with a reason)`);
    if (!hasStamp(m)) {
      if (mapped.operationType !== m.operationType) {
        changes.operationType = mapped.operationType;
        names.push(`operation type ${mapped.operationType} (release gates rebuilt)`);
        details.push(`operation type: ${shown(m.operationType)} → ${shown(mapped.operationType)}`);
        const pickup = m.releaseGates.find((g) => g.g === PICKUP_PIN_GATE);
        // Linked (its new B/L line waits with the shipment's note), without a Pick-up PIN line: the stored one is kept below.
        gates = defaultReleaseGates(m.handling, mapped.operationType, customsStatus, { linked: !!m.shipmentId }).map((line) => {
          const old = m.releaseGates.find((x) => x.g === line.g);
          return old && line.g !== "Customs" ? { ...line, s: old.s, note: old.note } : line;
        });
        if (pickup) gates.push(pickup);
        // An exceptions hold stays: it follows the open exceptions, not the operation type.
        const hold = m.releaseGates.find((g) => g.g === EXCEPTION_GATE);
        if (hold) gates.push(hold);
        // So does the line of a cancelled job: the follow sets and clears it (cancelledJob).
        const cancelled = m.releaseGates.find((g) => g.g === CANCELLED_GATE);
        if (cancelled) gates.push(cancelled);
      }
    }
    if (customsStatus !== m.customsStatus && !isDomestic(m.handling)) {
      gates = gates.some((g) => g.g === "Customs") ? gates.map((g) => (g.g === "Customs" ? customsLine(customsStatus) : g)) : [...gates, customsLine(customsStatus)];
    }
    // The B/L line of an import record follows the shipment's originals / telex release / delivery order days, and
    // cleared outbound cargo takes the declaration's MRN from the shipment while none is recorded here
    // (Owl Council 2, W4 / C3: as the customs follow does, shipmentFollow.service).
    if (!m.impRelease && blFollowsShipment(m)) {
      const line = blLineFromShipment(shipment);
      if (blLineDiffers(gates.find((g) => g.g === BL_GATE), line)) {
        gates = gates.map((g) => (g.g === BL_GATE ? line : g));
        names.push(`B/L line ${line.s === "OK" ? "OK" : "back to Pending"}`);
        details.push(`B/L line: ${line.note}`);
      }
    }
    // An earlier copy follows a corrected MRN; one recorded at the gate is kept (Test Council S3-03).
    // Export cargo the same, as the automatic follow does: it is the MRN the container's gate-out asks for (CU30-2061).
    if (!m.impRelease && (m.visit === "výdej" || m.handling === "Export") && copiedMrnFollows(m, shipment.mrn) && customsStatus === CUSTOMS_CLEARED) {
      changes.departureMrn = cleanMrn(shipment.mrn);
      // A person's refresh names who cleared it, as the customs follow does (WC-1558).
      changes.departureMrnBy = auto ? MRN_FROM_SHIPMENT : await clearedBy(m.shipmentId);
      const which = m.visit === "výdej" ? "release" : "export";
      names.push(`${which} MRN`);
      details.push(`${which} MRN: ${cleanMrn(m.departureMrn) || "—"} → ${changes.departureMrn}`);
    }
    if (gates !== m.releaseGates) changes.releaseGates = gates;

    if (auto && !names.length) return null;
    const by = auto || !userId ? "Shipments" : await userName(userId);
    const t = gateMovementTable;
    // The update and the stock sync in one transaction: a new customs status, customs mode,
    // operation type or cargo figures move the stock line and bonded entry with the record.
    const row = await db.transaction(async (tx) => {
      const updated = await gateMovementRepository.conditionalUpdate(
        id,
        companyId,
        { ...changes, shipmentCheckedAt: now, ...(names.length ? { updatedBy: by } : {}) },
        [
          {
            kind: "refreshedFromShipment",
            label: auto ? `From shipment: ${names.join(", ")}` : names.length ? `Refreshed from shipment: ${names.join(", ")}` : "Refreshed from shipment: no changes",
            at: now.toISOString(),
            by,
            ...(details.length || differs.length
              ? { detail: [...details, ...differs.map((d) => `kept (differs from shipment) — ${d}`)].join("; ").slice(0, 2000) }
              : {}),
          },
        ],
        sql`date_trunc('milliseconds', ${t.updatedAt}) = ${m.updatedAt.toISOString()}::timestamptz`,
        tx,
      );
      if (updated) {
        // The update matched the record as read, so m.customer is the customer it replaced.
        if (changes.customer !== undefined) await dockSlotRepository.followCustomer(tx, companyId, id, m.customer, changes.customer);
        await syncStockForMovement(tx, companyId, id, { by, why: "refreshed from shipment" });
      }
      return updated;
    });
    if (auto) return row ?? null;
    if (!row) throw APIError.aborted("The record changed meanwhile — refresh again");
    return { movement: await gateMovementService.get(id, companyId), changed: names, differs };
  }

  // Positions of shipments that have no gate record (made before every import created one):
  // each gets its record from the shipment. Manager only. A shipment that cannot be read is
  // reported and gets no blank record.
  async repairMissingRows(companyId: string, userId: string, role: string) {
    if (!isManager(role)) throw APIError.permissionDenied("Only a manager can do this");
    const tasks = await gateMovementRepository.tasksWithoutMovement(companyId);
    const by = await userName(userId);
    const fetched = await fetchShipments([...new Set(tasks.map((t) => t.shipmentId!))]);
    let created = 0;
    const failed: { taskId: string; ref: string; reason: string }[] = [];
    for (const task of tasks) {
      const f = fetched.get(task.shipmentId!)!;
      if ("error" in f) {
        failed.push({ taskId: task.id, ref: task.taskId, reason: reasonOf(f.error) });
        continue;
      }
      const now = new Date();
      const mrnBy = await mrnByOf(f.shipment);
      const made = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`warehouse_ref:${companyId}`}))`);
        if (await gateMovementRepository.taskHasMovement(task.id, companyId, tx)) return false;
        await gateMovementRepository.create(linkedRecord(companyId, task, f.shipment, by, now, mrnBy), tx);
        return true;
      });
      if (made) created++;
    }
    return { created, failed };
  }
}

export const warehouseImportService = new WarehouseImportService();
