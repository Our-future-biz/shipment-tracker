import log from "encore.dev/log";
import { loadingPlanner, shipments } from "~encore/clients";
import { jobFreeTime } from "./jobFreeTime";
import { APIError } from "encore.dev/api";
import { sql } from "drizzle-orm";
import { db } from "../db/db";
import { containerPositionRepository, containerRepository } from "../repositories/warehouseRecords.repository";
import { gateMovementRepository, type GateMovementRow } from "../repositories/gateMovement.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { reweighRepository } from "../repositories/reweigh.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import type { Tx } from "../repositories/warehouseSection.repository";
import { gateMovementTable, type GateEvent } from "../schemas/gateMovement.schema";
import {
  warehouseContainerPositionTable,
  warehouseContainerTable,
  type ContainerPositionRecord,
  type WarehouseContainerRecord,
} from "../schemas/warehouseRecords.schema";
import type { NewShipmentOutboxRecord, ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";
import type { WarehouseReweighRecord } from "../schemas/warehouseReweigh.schema";
import type { WarehouseExceptionRecord } from "../schemas/warehouseException.schema";
import type {
  ContainerLoadingPlan,
  ContainerStampKind,
  ContainerTallyInput,
  MasterJobContainer,
  WarehouseContainerHouse,
  WarehouseContainerItem,
  MasterJobBoxStanding,
  WarehouseMasterJobBox,
} from "../interfaces/records.interfaces";
import { isUuid } from "../../../lib/uuid";
import { gateMovementService, isArmed } from "./gateMovement.service";
import {
  containerKind,
  containerStatus,
  containerTotals,
  directionFits,
  equipmentType,
  LEGACY_LINK,
  receivedForStuffing,
  secondCountDiffers,
  receivedCountRefusal,
  secondCountException,
  shortCountRefusal,
  strippingCompletedAt,
  tallyLinks,
  TALLY_LABEL,
  TALLY_OUTCOMES,
  tallyReceives,
  type TallyResult,
} from "./containerRules";
import { planningShareFor } from "./planningShare";
import { cancelledHold } from "./cancelledJob";
import {
  CLOSE_OVERRIDE_EVENT,
  closeRefusal,
  containerVgm,
  CUSTOMS_UNLOAD_LABEL,
  customsUnloadRefusal,
  DUNNAGE_MAX_KG,
  exportGateOutIssues,
  exportHouseFacts,
  exportHouseIssues,
  GATE_OUT_OVERRIDE_EVENT,
  GATE_OUT_OVERRIDE_NOTICE,
  gateOutMissingFor,
  gateOutRefusal,
  hasTransitMrn,
  importLineIssues,
  isCustomsUnloadHow,
  missingFromLine,
  notStuffedIssue,
  officeSeals,
  papersSealOf,
  sailingIssues,
  sailingOfMost,
  sealDiffers,
  sealsUnderOldNumbers,
  sealUnderOtherNumber,
  staleVgmRefusal,
  stripStartRefusal,
  TARE_MAX_KG,
  vgmSendRefusal,
  type CustomsUnloadInput,
  type HouseBooking,
} from "./containerSeam";
import type { MasterJobBox } from "../../shipments/interfaces/interfaces";
import type { ContainerMasterJob } from "../interfaces/records.interfaces";
import { containerNumberCheck, normalizeContainerNumber } from "../../../lib/containerNumber";
import { positionLifecycle } from "./lifecycle";
import { mayReweigh, needsReweigh } from "./reweigh";
import { acceptRecordedAt, checkRequestId, offlineDetail, pragueHhmm } from "./offline";
import { keptReceivedDay, pragueDate, pragueDayStart } from "./storage";
import { customsRegime } from "./warehouseStockCustoms";
import { openExceptionInTx, resolveTallyExceptionsInTx } from "./gateException.service";
import { deliverDue } from "./shipmentOutbox.service";
import { typedReceivedDay } from "./voidTakeBack";
import { voidedDayOnShipment } from "./voidTakeBack.service";
import { isManager, userName } from "./users";
import { syncStockForMovement } from "./warehouseStockSync";
import { COUNT_VOIDED } from "./warehouseStockPlan";
import { isUniqueViolation } from "../../../lib/db/errors";
import { assertMaxChars } from "../../../lib/textLength";
import { CONTAINER_GATE_OUT_STAMP, TALLY_STAMP, conditionNotGood, countedText, damageNotice } from "./positionReceipt";

// One container, many positions (houses): the stuffing plan of an export container and the
// stripping tally of an import container, with the container's own stamps. Every action runs in
// one transaction with the container row locked first, then its positions in id order (so it
// never deadlocks with a gate stamp), and is logged on the container and on each position.
//
//   import  gate-in → (start stripping) → each house ticked received (its receipt: the received
//           date and the WCZ reference go to its shipment, as the inbound receipt does), or short
//           / not arrived with a reason → gate-out once every house is accounted for.
//   export  plan from inbound positions in the warehouse → gate-in (empty at the dock) → houses
//           stuffed → close with the seal → gate-out: every stuffed position leaves the warehouse
//           (storage clock stops; the released date and the truck plate go to its shipment);
//           planned houses not stuffed stay in the warehouse and are taken out of the plan.
//
// Floor mode (phones) may send the gate-in, start of stripping, a tally tick and a stuffed mark
// later (offline queue: `recordedAt`, `clientRequestId`); the close and the gate-out need a
// connection (the gate-out releases many positions and writes to their shipments at once).

export type ContainerOutcome = "done" | "already_done" | "done_by_someone_else";

export interface ContainerActionOptions {
  recordedAt?: string;
  clientRequestId?: string;
}

/** A short or over count found at the tally, for the client to offer the OS&D exception. */
export interface TallySuggestion {
  type: "Short" | "Over";
  pieces: number;
}

const STAMP_LABEL: Record<ContainerStampKind, string> = {
  gateIn: "Container gate-in",
  strippingStart: "Stripping started",
  close: "Stuffing closed",
  gateOut: "Container gate-out",
};
const STAMP_COLUMN = { gateIn: "gateInAt", strippingStart: "strippingStartedAt", close: "closedAt", gateOut: "gateOutAt" } as const;
export const CONTAINER_STAMP_KINDS = Object.keys(STAMP_LABEL) as ContainerStampKind[];

const MAX_HOUSES = 300;
const MAX_REASON = 500;
const MAX_NOTE = 2_000;
const MAX_PIECES = 100_000;
const MANAGERS_ONLY = "Only a manager can do this";
const t = gateMovementTable;
const ct = warehouseContainerTable;
const cp = warehouseContainerPositionTable;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const DAY = 86_400_000;
const dayIndex = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);
// Today in Prague (the warehouse's day), as the gate stamps and the storage clock count it.
const todayIso = (now = new Date()) => pragueDate(now);
const ref = (m: Pick<GateMovementRow, "positionRef" | "gateRef">) => m.positionRef || m.gateRef;

function needReason(reason: string | undefined, what: string, max = MAX_REASON): string {
  const r = (reason ?? "").trim();
  if (!r) throw APIError.invalidArgument(`A reason is required to ${what}`);
  if (r.length > max) throw APIError.invalidArgument(`The reason is too long (at most ${max} characters)`);
  return r;
}

// The positions an add asks for: each once, at least one and not too many.
function housesToAdd(movementIds: string[] | undefined): string[] {
  const ids = [...new Set((movementIds ?? []).filter(Boolean))];
  if (!ids.length) throw APIError.invalidArgument("Pick at least one position");
  if (ids.length > MAX_HOUSES) throw APIError.invalidArgument(`At most ${MAX_HOUSES} positions at once`);
  return ids;
}

/**
 * What a write that adds houses throws: the one-container index refusing a position added to
 * another container at the same moment becomes a message; anything else is thrown as it was.
 */
export function houseRaceError(err: unknown): unknown {
  return isUniqueViolation(err) ? APIError.failedPrecondition("A position was added to another container at the same moment — reload and try again") : err;
}

const text = (v: string | undefined, max: number, label: string) => {
  const s = (v ?? "").trim();
  if (s.length > max) throw APIError.invalidArgument(`${label} is too long (at most ${max} characters)`);
  return s;
};

/** A Co-Loading sailing as a warehouse container names it. */
export interface ContainerSailing {
  sailingId: string;
  serviceId: string;
  /** "MSC ANNA 123E": vessel and voyage. */
  name: string;
}

/** The sailings these houses' shipments are linked to, each once, in the houses' order. Pure. */
export function sailingsOfHouses(shipmentIds: readonly (string | null)[], sailings: ReadonlyMap<string, ContainerSailing> | undefined): ContainerSailing[] {
  const out = new Map<string, ContainerSailing>();
  for (const id of shipmentIds) {
    const s = id ? sailings?.get(id) : undefined;
    if (s && !out.has(s.sailingId)) out.set(s.sailingId, s);
  }
  return [...out.values()];
}

// The Co-Loading sailing of each shipment (Owl Council 2, T14): asked of the shipments service, read
// only. Co-Loading not answering leaves the containers without a sailing; it never fails the list.
async function sailingsFor(shipmentIds: string[]): Promise<Map<string, ContainerSailing> | undefined> {
  const ids = [...new Set(shipmentIds)];
  if (!ids.length) return new Map();
  try {
    const answers = await Promise.all(chunks(ids, SAILINGS_AT_ONCE).map((part) => shipments._internalCoLoadingSailingsOf({ shipmentIds: part })));
    return new Map(answers.flatMap((a) => a.sailings).map((s) => [s.shipmentId, { sailingId: s.sailingId, serviceId: s.serviceId, name: [s.vessel, s.voyage].filter(Boolean).join(" ") }]));
  } catch (err) {
    log.warn(err, "the sailings of a container's houses could not be read from Co-Loading");
    return undefined;
  }
}

/** The container's Master Job as its item tells it: its number, and the line of this container (the houses on it, its seal). */
function masterJobOf(c: Pick<WarehouseContainerRecord, "number" | "masterJob" | "equipment">, id: string, boxes: ReadonlyMap<string, MasterJobBox> | undefined): ContainerMasterJob {
  const box = boxes?.get(id);
  const line = box?.containers.find((l) => normalizeContainerNumber(l.containerNumber) === normalizeContainerNumber(c.number));
  return {
    id,
    mczNumber: box?.mczNumber ?? c.masterJob,
    line: line ? { shipmentIds: line.shipmentIds, sealNumber: line.sealNumber, otherType: equipmentType(line.type) === equipmentType(c.equipment) ? "" : equipmentType(line.type) } : null,
    cancelledShipmentIds: [...cancelledOnMasterJob(box)],
    // The houses of the Master Job's other boxes (Test Council S5-07) and its vessel and booking as they are now (S5-10).
    otherLineShipmentIds: box ? [...new Set(box.containers.filter((l) => l !== line).flatMap((l) => l.shipmentIds))] : [],
    now: box ? { vessel: box.vessel, voyage: box.voyage, bookingNumber: box.bookingNumber, masterBolNumber: box.masterBolNumber, pod: box.pod, shippingLine: box.shippingLine, tradeDirection: box.tradeDirection } : null,
  };
}

/** How the planned and stuffed houses of an export box are booked, for sailingIssues (Test Council S5-05). */
function houseBookings(links: readonly ContainerPositionRecord[], movements: ReadonlyMap<string, GateMovementRow>, sailings: ReadonlyMap<string, ContainerSailing>): HouseBooking[] {
  const out: HouseBooking[] = [];
  for (const l of links) {
    const m = movements.get(l.movementId);
    if (!m || m.deletedAt) continue;
    const s = m.shipmentId ? sailings.get(m.shipmentId) : undefined;
    out.push({ ref: ref(m), shipmentId: m.shipmentId ?? null, stuffed: !!l.stuffedAt, sailing: s ? { sailingId: s.sailingId, name: s.name } : null });
  }
  return out;
}

/**
 * The shipments on this container's line of its Master Job; none ([]) once the Master Job no longer lists the
 * container, so no house in it is on the line. Null for a box made by hand, or when the Master Job could not be read.
 */
export function lineOf(c: Pick<WarehouseContainerRecord, "number" | "masterJobId">, boxes: ReadonlyMap<string, MasterJobBox> | undefined): string[] | null {
  const box = c.masterJobId ? boxes?.get(c.masterJobId) : undefined;
  if (!box) return null;
  return box.containers.find((l) => normalizeContainerNumber(l.containerNumber) === normalizeContainerNumber(c.number))?.shipmentIds ?? [];
}

/** The shipments a box's Master Job marks cancelled; none while it does not say (or could not be read). */
const cancelledOnMasterJob = (box: MasterJobBox | undefined): Set<string> => new Set((box?.houses ?? []).filter((h) => h.cancelled).map((h) => h.shipmentId));

/**
 * The shipments on this container's line of its Master Job, on its other lines, and what is known of each; null with no
 * line to judge by (made by hand, the Master Job could not be read). `positions`: the records of the line's shipments,
 * the newest first.
 */
function lineShipments(c: Pick<WarehouseContainerRecord, "number" | "masterJobId">, boxes: ReadonlyMap<string, MasterJobBox> | undefined, positions: readonly GateMovementRow[]) {
  const box = c.masterJobId ? boxes?.get(c.masterJobId) : undefined;
  const line = lineOf(c, boxes);
  if (!box || !line?.length) return null;
  const others = box.containers.filter((l) => normalizeContainerNumber(l.containerNumber) !== normalizeContainerNumber(c.number)).flatMap((l) => l.shipmentIds);
  const known = new Map((box.houses ?? []).map((h) => [h.shipmentId, { name: h.jobNumber ? `${h.jobNumber} (no position in the warehouse)` : "", cancelled: h.cancelled }]));
  for (const id of line) {
    const m = positions.find((p) => p.shipmentId === id);
    if (m) known.set(id, { name: ref(m), cancelled: !!known.get(id)?.cancelled || cancelledHold(m.releaseGates) });
  }
  return { mczNumber: box.mczNumber, line, others, known };
}

/** The shipments of these houses. */
const shipmentsIn = (links: readonly ContainerPositionRecord[], movements: ReadonlyMap<string, GateMovementRow>): Set<string> =>
  new Set(links.map((l) => movements.get(l.movementId)?.shipmentId).filter((x): x is string => !!x));

/** The shipments on this export box's Master Job line that are not stuffed in it, for the close (notStuffedIssue); null when none. */
function notStuffedOf(
  c: Pick<WarehouseContainerRecord, "number" | "masterJobId">,
  links: readonly ContainerPositionRecord[],
  movements: ReadonlyMap<string, GateMovementRow>,
  boxes: ReadonlyMap<string, MasterJobBox> | undefined,
  positions: readonly GateMovementRow[],
): string | null {
  const l = lineShipments(c, boxes, positions);
  return l && notStuffedIssue(l.line, l.others, shipmentsIn(links.filter((x) => x.stuffedAt), movements), l.known, l.mczNumber);
}

// Master Jobs are read 50 at a call and sailings 2,000 (the calls' own limits): a list longer than
// that used to be refused whole, on every load (Test Council S5-12).
const MASTER_JOBS_AT_ONCE = 50;
const SAILINGS_AT_ONCE = 2_000;
const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The Master Jobs of these ids, as the shipments service holds them; undefined when it could not be asked. */
async function masterJobsFor(ids: string[]): Promise<Map<string, MasterJobBox> | undefined> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  try {
    // Shipments reads each call's Master Jobs together (a few queries, however many), so the calls go at once.
    const answers = await Promise.all(chunks(unique, MASTER_JOBS_AT_ONCE).map((part) => shipments._internalMasterJobBoxes({ ids: part })));
    return new Map(answers.flatMap((a) => a.masterJobs).map((m) => [m.id, m]));
  } catch (err) {
    log.warn(err, "the Master Jobs of warehouse containers could not be read");
    return undefined;
  }
}

/** The plain fields and derived state of a container, with its houses. */
export function containerItem(
  c: WarehouseContainerRecord,
  ctx: {
    links: ContainerPositionRecord[];
    movements: Map<string, GateMovementRow>;
    reweighs: WarehouseReweighRecord[];
    exceptions: WarehouseExceptionRecord[];
    waiting: ShipmentOutboxRecord[];
    /** The share of the inside volume the company plans a box to (as Co-Loading); the table's own when left out. */
    planningShare?: number;
    /** The Co-Loading sailing each shipment is linked to, by shipment id; left out when Co-Loading could not be asked. */
    sailings?: Map<string, ContainerSailing>;
    /** The Master Jobs the containers were made from, by id; left out when Shipments could not be asked. */
    masterJobs?: Map<string, MasterJobBox>;
    /** The records of the shipments on the boxes' Master Job lines (lineShipments). */
    linePositions?: GateMovementRow[];
  },
  now = new Date(),
): WarehouseContainerItem {
  const {
    companyId: _c,
    deletedAt: _d,
    createdAt: _ca,
    updatedAt: _ua,
    gateInAt,
    strippingStartedAt,
    closedAt,
    gateOutAt,
    events,
    masterJobId,
    masterSealSent,
    dunnageKg,
    vgmSentAt,
    vgmSentBy,
    vgmSentKg,
    t1Mrn,
    sealArrived,
    customsUnloadAt,
    customsUnloadBy,
    customsUnloadHow,
    customsUnloadNote,
    sealPapersAtUnload: _sealPapersAtUnload,
    ...fields
  } = c;
  const daysOnYard = c.gatedIn ? Math.max(0, dayIndex(c.gatedOut || todayIso(now)) - dayIndex(c.gatedIn)) : null;
  const legacy = c.movementId ? ctx.movements.get(c.movementId) : undefined;
  const kind = containerKind(c.direction);
  const houses: WarehouseContainerHouse[] = [];
  const masterJobCancelled = cancelledOnMasterJob(masterJobId ? ctx.masterJobs?.get(masterJobId) : undefined);
  for (const l of ctx.links) {
    const m = ctx.movements.get(l.movementId);
    if (!m) continue;
    const rw = ctx.reweighs.find((r) => r.movementId === m.id) ?? null;
    const tallied = kind === "export" || l.addedBy !== LEGACY_LINK;
    const lc = positionLifecycle(
      m,
      isArmed(m),
      tallied ? { stuffedAt: l.stuffedAt, tickedAt: l.tickedAt, tallyOutcome: l.tallyOutcome, containerGateInAt: c.gateInAt } : null,
    );
    houses.push({
      id: l.id,
      movementId: m.id,
      taskId: m.warehouseTaskId,
      positionRef: m.positionRef ?? "",
      gateRef: m.gateRef,
      customer: m.customer,
      visit: m.visit,
      operationType: m.operationType,
      pod: m.pod,
      etd: m.etd,
      closingDate: m.closingDate,
      pieces: m.colli,
      weightKg: m.weightKg,
      cbm: m.measureCbm,
      dangerous: m.dangerousGoods === true,
      unNumber: m.dangerousGoods === true ? m.unNumber : "",
      sequence: l.sequence,
      addedBy: l.addedBy,
      stage: lc.stage,
      stageLabel: lc.label,
      stuffedAt: iso(l.stuffedAt),
      stuffedBy: l.stuffedBy,
      tallyOutcome: l.tallyOutcome,
      tallyPieces: l.tallyPieces,
      tallyCondition: l.tallyCondition,
      tallyLocation: l.tallyLocation,
      tallyNote: l.tallyNote,
      tallyReason: l.tallyReason,
      tickedAt: iso(l.tickedAt),
      tickedBy: l.tickedBy,
      needsReweigh: needsReweigh(m),
      mayReweigh: mayReweigh(m),
      reweighKg: rw ? rw.weighedKg : null,
      reweighFlagged: rw ? rw.flagged : false,
      openExceptions: ctx.exceptions.filter((e) => e.movementId === m.id && e.status === "open").length,
      overridden: !!m.overridden,
      cancelled: cancelledHold(m.releaseGates) || (!!m.shipmentId && masterJobCancelled.has(m.shipmentId)),
      archived: !!m.deletedAt,
      // What customs still asks of a house planned or stuffed in an export box: said while it can still be left out (CU30-2274).
      customsIssues: kind === "export" && !m.leftAt && !m.deletedAt ? exportHouseIssues(exportHouseFacts(ref(m), m)) : [],
    });
  }
  const linkedIds = new Set(ctx.links.map((l) => l.movementId));
  // The stuffed houses: their weights make the VGM, their customs facts decide whether the box may leave.
  const stuffedLinks = kind === "export" ? ctx.links.filter((l) => l.stuffedAt) : [];
  const stuffedRows = stuffedLinks.map((l) => ctx.movements.get(l.movementId)).filter((m): m is GateMovementRow => !!m && !m.deletedAt);
  const vgm = containerVgm(
    { tareKg: c.tareKg, dunnageKg, vgmSentAt, vgmSentBy, vgmSentKg },
    stuffedRows.map((m) => ({ movementId: m.id, ref: ref(m), gateKg: m.weightKg, reweighKg: ctx.reweighs.find((r) => r.movementId === m.id)?.weighedKg ?? null })),
  );
  const stuffedFacts = stuffedRows.map((m) => exportHouseFacts(ref(m), m));
  // Houses no longer on the box's sailing or its Master Job's line (Test Council S5-05), while the box is still here.
  const mczNumber = (masterJobId && ctx.masterJobs?.get(masterJobId)?.mczNumber) || c.masterJob;
  const bookingIssues = kind === "export" && !gateOutAt && ctx.sailings ? sailingIssues(houseBookings(ctx.links, ctx.movements, ctx.sailings), lineOf(c, ctx.masterJobs), mczNumber) : [];
  // What holds the close: a stuffed house off the sailing or the line, and a shipment on the line that is not stuffed.
  const notStuffed = kind === "export" && !closedAt && !gateOutAt ? notStuffedOf(c, ctx.links, ctx.movements, ctx.masterJobs, ctx.linePositions ?? []) : null;
  // An import box's houses taken off its Master Job since: said only.
  const importIssues =
    kind === "import" && !gateOutAt
      ? importLineIssues(
          ctx.links.flatMap((l) => {
            const m = ctx.movements.get(l.movementId);
            return m && !m.deletedAt ? [{ ref: ref(m), shipmentId: m.shipmentId }] : [];
          }),
          lineOf(c, ctx.masterJobs),
          mczNumber,
        )
      : [];
  // ... and what its line has that is not among its houses: not said while none is added yet to a box still expected.
  const importLine = kind === "import" && (gateInAt || ctx.links.length) ? lineShipments(c, ctx.masterJobs, ctx.linePositions ?? []) : null;
  return {
    ...fields,
    // How the number stands as a container number (Owl Council 2, T14): a wrong check digit is shown, not refused.
    numberCheck: containerNumberCheck(c.number),
    // The Master Job the box is (L7 / W9), its VGM from the houses (C13 / W7), the customs step (C7) and
    // what an export box may not leave without (C5).
    fromMasterJob: masterJobId ? masterJobOf(c, masterJobId, ctx.masterJobs) : null,
    masterSealSent,
    vgm,
    customs: {
      t1Mrn,
      sealArrived,
      // Judged by the papers seal as it stood at the step (Test Council S5-03): a later edit of the seal cannot turn it green.
      sealDiffers: sealDiffers(papersSealOf(c), sealArrived),
      sealOnPapers: papersSealOf(c),
      unload: customsUnloadAt
        ? { at: customsUnloadAt.toISOString(), by: customsUnloadBy, how: customsUnloadHow, label: isCustomsUnloadHow(customsUnloadHow) ? CUSTOMS_UNLOAD_LABEL[customsUnloadHow] : customsUnloadHow, note: customsUnloadNote }
        : null,
    },
    gateOutIssues: kind === "export" ? [...exportGateOutIssues(vgm, stuffedFacts), ...bookingIssues.filter((x) => x.stuffed).map((x) => x.issue)] : [],
    sailingIssues: kind === "import" ? importIssues : bookingIssues.map((x) => x.issue),
    missingFromLine: importLine ? missingFromLine(importLine.line, importLine.others, shipmentsIn(ctx.links, ctx.movements), importLine.known) : [],
    closeIssues: closedAt ? [] : [...bookingIssues.filter((x) => x.stuffed).map((x) => x.issue), ...(notStuffed ? [notStuffed] : [])],
    // The Co-Loading sailings its houses are booked on, each once (read-only, through the shipment).
    sailings: sailingsOfHouses(ctx.links.map((l) => ctx.movements.get(l.movementId)?.shipmentId ?? null), ctx.sailings),
    warehouseTaskId: legacy?.warehouseTaskId ?? null,
    positionRef: legacy?.positionRef ?? "",
    customer: legacy?.customer ?? "",
    handling: legacy?.handling ?? "",
    vgmKg: c.tareKg != null && c.cargoKg != null ? c.tareKg + c.cargoKg : null,
    daysOnYard,
    kind,
    status: containerStatus(c, ctx.links),
    gateInAt: iso(gateInAt),
    strippingStartedAt: iso(strippingStartedAt),
    strippingCompletedAt: kind === "import" ? iso(strippingCompletedAt(ctx.links)) : null,
    closedAt: iso(closedAt),
    gateOutAt: iso(gateOutAt),
    positions: houses,
    totals: containerTotals(
      c.equipment,
      // A cancelled shipment's house is not counted, unless its cargo is in the box (stuffed) or came out of it (tallied).
      houses.filter((h) => !h.cancelled || !!h.stuffedAt || tallyReceives(h.tallyOutcome, h.tallyPieces)).map((h) => ({ colli: h.pieces, weightKg: h.weightKg, measureCbm: h.cbm })),
      ctx.planningShare,
    ),
    shipmentUpdatesWaiting: ctx.waiting.filter((o) => linkedIds.has(o.movementId) && (o.stamp === TALLY_STAMP || o.stamp === CONTAINER_GATE_OUT_STAMP)).length,
    events: Array.isArray(events) ? events : [],
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

// The owed shipment update of a house.
function outboxRow(m: GateMovementRow, kind: NewShipmentOutboxRecord["kind"], stamp: string, payload: Record<string, string>, userId: string, role: string): NewShipmentOutboxRecord {
  return { companyId: m.companyId, movementId: m.id, shipmentId: m.shipmentId!, kind, stamp, payload, actingUserId: userId, actingRole: role };
}

class ContainerService {
  // ---------- read ----------

  /**
   * The containers as the screens show them. The Master Job of a box that has gone out is read only
   * when `goneOutMasterJobs` asks for it (one container's page): the Containers tab read every Master
   * Job ever used on each load, though only a box still here is judged against its line.
   */
  async items(rows: WarehouseContainerRecord[], companyId: string, now = new Date(), opts: { goneOutMasterJobs?: boolean } = {}): Promise<WarehouseContainerItem[]> {
    const links = await containerPositionRepository.listForContainers(
      rows.map((c) => c.id),
      companyId,
    );
    const ids = [...new Set([...links.map((l) => l.movementId), ...rows.map((c) => c.movementId).filter((x): x is string => !!x)])];
    const [planningShare, movements, reweighs, exceptions, waiting] = await Promise.all([
      planningShareFor(companyId),
      gateMovementRepository.findByIdsAny(ids, companyId),
      reweighRepository.listForMovements(links.map((l) => l.movementId), companyId),
      gateExceptionRepository.listForMovements(
        links.map((l) => l.movementId),
        companyId,
      ),
      shipmentOutboxRepository.openForMovements(
        links.map((l) => l.movementId),
        companyId,
      ),
    ]);
    const byId = new Map(movements.map((m) => [m.id, m]));
    const [sailings, masterJobs] = await Promise.all([
      sailingsFor(movements.map((m) => m.shipmentId).filter((x): x is string => !!x)),
      masterJobsFor(rows.filter((c) => !c.gateOutAt || opts.goneOutMasterJobs).map((c) => c.masterJobId).filter((x): x is string => !!x)),
    ]);
    const linePositions = await gateMovementRepository.listForShipments(
      rows.filter((c) => containerKind(c.direction) === "import" || (!c.closedAt && !c.gateOutAt)).flatMap((c) => lineOf(c, masterJobs) ?? []),
      companyId,
    );
    // The legacy one-position link shows only a live position (as before).
    const live = new Map(movements.filter((m) => !m.deletedAt).map((m) => [m.id, m]));
    const items = rows.map((c) =>
      containerItem(
        c,
        {
          links: links.filter((l) => l.containerId === c.id),
          movements: new Map([...byId].filter(([id]) => live.has(id) || links.some((l) => l.containerId === c.id && l.movementId === id))),
          reweighs,
          exceptions,
          waiting,
          planningShare,
          sailings,
          masterJobs,
          linePositions,
        },
        now,
      ),
    );
    // An import box's free time is the job's: read it from there, what was typed stays as the fallback.
    const fromJob = await jobFreeTime(companyId, rows.filter((c) => c.direction === "Unloading").map((c) => c.number));
    return items.map((item, i) => {
      const day = rows[i]!.direction === "Unloading" ? fromJob.get(rows[i]!.number) : undefined;
      return day ? { ...item, detentionExpiry: day, detentionFromJob: true } : item;
    });
  }

  /**
   * The export boxes made from these Master Jobs, with the VGM as sent (Test Council S5-Q4 (b)) and
   * whether the box weighs another figure now, worked out as the container page does: the desk's card
   * said "VGM sent" with no word of a weight changed since. Ids that are not uuids are left out. Read only.
   */
  async masterJobBoxes(companyId: string, masterJobIds: string[]): Promise<{ boxes: WarehouseMasterJobBox[] }> {
    const ids = [...new Set(masterJobIds.filter(isUuid))];
    if (!ids.length) return { boxes: [] };
    const rows = await containerRepository.exportBoxesOfMasterJobs(companyId, ids);
    const stuffed = (await containerPositionRepository.listForContainers(rows.map((c) => c.id), companyId)).filter((l) => l.stuffedAt);
    const [movements, reweighs] = await Promise.all([
      gateMovementRepository.findByIdsAny(stuffed.map((l) => l.movementId), companyId),
      reweighRepository.listForMovements(stuffed.map((l) => l.movementId), companyId),
    ]);
    const live = new Map(movements.filter((m) => !m.deletedAt).map((m) => [m.id, m]));
    const boxes = rows.map((c) => {
      const houses = stuffed.filter((l) => l.containerId === c.id).map((l) => live.get(l.movementId)).filter((m): m is GateMovementRow => !!m);
      const vgm = containerVgm(c, houses.map((m) => ({ movementId: m.id, ref: ref(m), gateKg: m.weightKg, reweighKg: reweighs.find((r) => r.movementId === m.id)?.weighedKg ?? null })));
      return { masterJobId: c.masterJobId!, number: c.number, vgmSent: vgm.sent, sentDiffers: vgm.sentDiffers, gateOutAt: iso(c.gateOutAt) };
    });
    return { boxes };
  }

  /** Where the containers made from a Master Job stand (Council Outlay 17, B3). Read only. */
  async boxesStanding(companyId: string, masterJobId: string): Promise<MasterJobBoxStanding[]> {
    if (!isUuid(masterJobId)) return [];
    const rows = await containerRepository.rowsOfMasterJob(companyId, masterJobId);
    const [links, { boxes }] = await Promise.all([containerPositionRepository.listForContainers(rows.map((c) => c.id), companyId), this.masterJobBoxes(companyId, [masterJobId])]);
    return rows.map((c) => {
      const own = links.filter((l) => l.containerId === c.id);
      const kind = containerKind(c.direction);
      const vgm = kind === "export" ? boxes.find((b) => b.number === c.number) : undefined;
      const differs = sealDiffers(papersSealOf(c), c.sealArrived);
      return {
        id: c.id,
        number: c.number,
        kind,
        status: containerStatus(c, own),
        gateInAt: iso(c.gateInAt),
        gateOutAt: iso(c.gateOutAt),
        houses: kind === "export" ? own.length : tallyLinks(own).length,
        housesDone: kind === "export" ? own.filter((l) => l.stuffedAt).length : tallyLinks(own).filter((l) => l.tallyOutcome).length,
        vgmSentAt: vgm?.vgmSent?.at ?? null,
        vgmDiffers: vgm?.sentDiffers ?? false,
        sealOnPapers: differs ? papersSealOf(c) : "",
        sealArrived: differs ? c.sealArrived : "",
      };
    });
  }

  /** The containers made from these Master Jobs, for Shipments to refuse deleting one of them. Read only. */
  async containersOfMasterJobs(companyId: string, masterJobIds: string[]): Promise<{ containers: MasterJobContainer[] }> {
    const rows = await containerRepository.ofMasterJobs(companyId, [...new Set(masterJobIds.filter(isUuid))]);
    return { containers: rows.map((c) => ({ id: c.id, masterJobId: c.masterJobId!, number: c.number, gateOutAt: iso(c.gateOutAt) })) };
  }

  async detail(id: string, companyId: string): Promise<WarehouseContainerItem> {
    const c = await containerRepository.findById(id, companyId);
    if (!c) throw APIError.notFound("Container not found");
    return (await this.items([c], companyId, new Date(), { goneOutMasterJobs: true }))[0]!;
  }

  /**
   * The loading plan of the box: the one saved last on the Co-Loading sailing its houses are booked on (Council Outlay 19, W7).
   * With its houses on several sailings it is the one most are on; with no such one, none is shown and that is said. Read only, for the floor too. When the sailing or the planner cannot be read, that is said, not taken for "no plan".
   */
  async loadingPlan(id: string, companyId: string): Promise<ContainerLoadingPlan> {
    const c = isUuid(id) ? await containerRepository.findById(id, companyId) : null;
    if (!c) throw APIError.notFound("Container not found");
    const links = await containerPositionRepository.listForContainers([c.id], companyId);
    const movements = await gateMovementRepository.findByIdsAny(links.map((l) => l.movementId), companyId);
    const shipmentIds = movements.filter((m) => !m.deletedAt).map((m) => m.shipmentId).filter((x): x is string => !!x);
    const sailings = await sailingsFor(shipmentIds);
    if (!sailings) throw APIError.unavailable("The sailing of this container could not be read just now. Try again in a moment.");
    // The sailing most of its houses are on, as the box itself is judged (containerSeam sailingIssues): one rolled on and still here brings no other sailing's plan.
    const sailingId = sailingOfMost([...sailings.values()].map((s) => s.sailingId));
    const about = { containerId: c.id, number: c.number, equipment: c.equipment, onSailing: sailings.size > 0, ...(sailings.size > 0 && !sailingId ? { severalSailings: true as const } : {}) };
    if (!sailingId) return { ...about, box: null };
    try {
      return { ...about, box: (await loadingPlanner._internalSailingBoxPlan({ sailingIds: [sailingId] })).box };
    } catch (err) {
      log.warn(err, "the loading plan of a container could not be read from the Loading Planner", { containerId: c.id });
      throw APIError.unavailable("The loading plan could not be read just now. Try again in a moment.");
    }
  }

  private async lockContainer(tx: Tx, id: string, companyId: string) {
    const c = await containerRepository.lock(tx, id, companyId);
    if (!c) throw APIError.notFound("Container not found");
    return c;
  }

  // Logs on the container and on each position, in the action's transaction.
  private async log(tx: Tx, c: WarehouseContainerRecord, companyId: string, containerEvents: GateEvent[], movementEvents: Map<string, GateEvent[]> = new Map()) {
    if (containerEvents.length) await containerRepository.conditionalUpdate(tx, c.id, companyId, {}, containerEvents);
    for (const [movementId, events] of movementEvents) {
      if (events.length) await gateMovementRepository.appendEvents(movementId, companyId, events, tx);
    }
  }

  // ---------- the plan: which positions are in the container ----------

  // Adds positions as houses. Export: inbound (příjem) positions in the warehouse (received, not
  // left, not on hold); import: outbound (výdej) positions not received yet - the register form's
  // position too. A position is in at most one container: one in another container is refused, naming it.
  async addPositions(id: string, companyId: string, userId: string, movementIds: string[], opts: { fromRegister?: boolean } = {}) {
    const ids = housesToAdd(movementIds);
    const by = await userName(userId);
    try {
      await db.transaction(async (tx) => {
        const c = await this.lockContainer(tx, id, companyId);
        await this.addPositionsInTx(tx, c, companyId, by, ids, opts);
      });
    } catch (err) {
      throw houseRaceError(err);
    }
    return this.detail(id, companyId);
  }

  /**
   * addPositions in the caller's transaction, which has locked the container (`c`) first: the
   * positions are locked here (in id order) and every rule is checked under those locks. The
   * register form creates or relinks a container and its house through it, in one transaction.
   * The caller answers a unique violation with houseRaceError.
   */
  async addPositionsInTx(tx: Tx, c: WarehouseContainerRecord, companyId: string, by: string, movementIds: string[], opts: { fromRegister?: boolean } = {}): Promise<void> {
    const ids = housesToAdd(movementIds);
    const id = c.id;
    const kind = containerKind(c.direction);
    if (c.gateOutAt) throw APIError.failedPrecondition(`Container ${c.number} has gone out — nothing can be added`);
    if (c.closedAt) throw APIError.failedPrecondition(`Container ${c.number} is closed — void the close first`);
    const movements = await gateMovementRepository.lockLive(tx, ids, companyId);
    if (movements.length !== ids.length) throw APIError.invalidArgument("Position not found — it may be archived");
    const current = await containerPositionRepository.listForContainers([id], companyId, tx);
    const others = await containerPositionRepository.liveForMovements(ids, companyId, tx);
    const otherContainers = await containerRepository.findByIds(
      [...new Set(others.filter((o) => o.containerId !== id).map((o) => o.containerId))],
      companyId,
      tx,
    );
    let seq = current.reduce((a, l) => Math.max(a, l.sequence), 0);
    const rows: (typeof cp.$inferInsert)[] = [];
    const at = new Date().toISOString();
    const movementEvents = new Map<string, GateEvent[]>();
    for (const m of movements.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))) {
      if (current.some((l) => l.movementId === m.id)) continue;
      const elsewhere = others.find((o) => o.movementId === m.id && o.containerId !== id);
      if (elsewhere) {
        const n = otherContainers.find((x) => x.id === elsewhere.containerId)?.number ?? "another container";
        throw APIError.failedPrecondition(`${ref(m)} is already in container ${n} — take it out there first`);
      }
      if (!directionFits(c.direction, m.visit)) {
        throw APIError.failedPrecondition(
          kind === "export"
            ? `${ref(m)} is outgoing cargo (výdej) — an export container is stuffed with inbound (příjem) cargo`
            : `${ref(m)} is inbound cargo (příjem) — an import container holds outgoing (výdej) cargo`,
        );
      }
      if (kind === "import") {
        // Checked on the register form too: an import house is received by its tick-off at the
        // tally, so a position already received (its receipt) or released would wait for a tick
        // that can never come - its WH release and the container's gate-out held for good.
        if (m.receivedAt || m.impRelease) {
          throw APIError.failedPrecondition(`${ref(m)} is already received — it cannot be added to a stripping tally`);
        }
      } else if (!opts.fromRegister) {
        if (!receivedForStuffing(m)) throw APIError.failedPrecondition(`${ref(m)} is not received in the warehouse yet (no WH receipt)`);
        if (m.impRelease || m.leftAt) throw APIError.failedPrecondition(`${ref(m)} has already left the warehouse`);
        if (m.status === "Refused") throw APIError.failedPrecondition(`${ref(m)} is refused`);
        const open = await gateExceptionRepository.openForMovement(tx, m.id, companyId);
        if (open.length && !m.overridden) throw APIError.failedPrecondition(`${ref(m)} is on hold — an open damage / short / over exception must be resolved first`);
      }
      rows.push({ companyId, containerId: id, movementId: m.id, taskId: m.warehouseTaskId, sequence: ++seq, addedBy: by || "—" });
      movementEvents.set(m.id, [
        {
          kind: "addedToContainer",
          label: `Added to container ${c.number} (${kind === "export" ? "stuffing plan" : "stripping tally"})`,
          at,
          by,
        },
      ]);
    }
    if (!rows.length) return;
    await containerPositionRepository.add(tx, rows);
    const refs = movements.filter((m) => movementEvents.has(m.id)).map(ref);
    await this.log(tx, c, companyId, [{ kind: "positionsAdded", label: `Added: ${refs.join(", ")}`.slice(0, 500), at, by }], movementEvents);
  }

  // Takes a house out (any user): refused once it is stuffed (un-stuff it first) or tallied (a
  // manager voids the tally). The link is kept as history (soft delete).
  async removePosition(id: string, companyId: string, userId: string, movementId: string) {
    const by = await userName(userId);
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      await this.removePositionInTx(tx, c, companyId, by, movementId);
    });
    return this.detail(id, companyId);
  }

  /** removePosition in the caller's transaction, which has locked the container (`c`) first. */
  async removePositionInTx(tx: Tx, c: WarehouseContainerRecord, companyId: string, by: string, movementId: string): Promise<void> {
    const link = await containerPositionRepository.findInContainer(tx, c.id, movementId, companyId);
    if (!link) throw APIError.notFound("This position is not in the container");
    if (link.stuffedAt) throw APIError.failedPrecondition("The house is stuffed — un-stuff it first");
    if (link.tallyOutcome) throw APIError.failedPrecondition("The house is tallied — a manager can void the tally first");
    await containerPositionRepository.softRemove(tx, [link.id], companyId);
    const [m] = await gateMovementRepository.findByIdsAny([movementId], companyId);
    const at = new Date().toISOString();
    await this.log(
      tx,
      c,
      companyId,
      [{ kind: "positionRemoved", label: `Taken out: ${m ? ref(m) : movementId}`, at, by }],
      new Map([[movementId, [{ kind: "removedFromContainer", label: `Taken out of container ${c.number}`, at, by }]]]),
    );
  }

  // The order of the houses (the stuffing order / the tally list): every house, in the new order.
  async reorder(id: string, companyId: string, userId: string, movementIds: string[]) {
    const by = await userName(userId);
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const links = await containerPositionRepository.listForContainers([id], companyId, tx);
      const ids = movementIds ?? [];
      if (ids.length !== links.length || new Set(ids).size !== ids.length || !links.every((l) => ids.includes(l.movementId))) {
        throw APIError.aborted("The houses changed meanwhile — reload and try again");
      }
      for (const l of links) await containerPositionRepository.update(tx, l.id, companyId, { sequence: ids.indexOf(l.movementId) + 1 });
      await this.log(tx, c, companyId, [{ kind: "reordered", label: "Order of the houses changed", at: new Date().toISOString(), by }]);
    });
    return this.detail(id, companyId);
  }

  // ---------- container stamps ----------

  /**
   * Where an export box's houses are booked now - their sailings and the box's Master Job - for the
   * close and the gate-out (Test Council S5-05). Null for an import box. What Co-Loading or the Master
   * Job does not answer is left out (undefined), and only the checks that need it go without it: the
   * warehouse's own stamp is never failed because another service could not be asked.
   */
  private async bookedNow(id: string, companyId: string): Promise<{ sailings: Map<string, ContainerSailing> | undefined; masterJobs: Map<string, MasterJobBox> | undefined; linePositions: GateMovementRow[] } | null> {
    const c = await containerRepository.findById(id, companyId);
    if (!c || containerKind(c.direction) !== "export") return null;
    const links = await containerPositionRepository.listForContainers([id], companyId);
    const movements = await gateMovementRepository.findByIdsAny(links.map((l) => l.movementId), companyId);
    const [sailings, masterJobs] = await Promise.all([sailingsFor(movements.map((m) => m.shipmentId).filter((x): x is string => !!x)), masterJobsFor(c.masterJobId ? [c.masterJobId] : [])]);
    return { sailings, masterJobs, linePositions: await gateMovementRepository.listForShipments(lineOf(c, masterJobs) ?? [], companyId) };
  }

  /** The stuffed houses of an export box still here follow their shipments now; the ids of those not read. */
  private async followStuffed(id: string, companyId: string): Promise<Set<string>> {
    const c = await containerRepository.findById(id, companyId);
    if (!c || c.gateOutAt || !c.closedAt || containerKind(c.direction) !== "export") return new Set();
    const links = await containerPositionRepository.listForContainers([id], companyId);
    return gateMovementService.followHousesBeforeGateOut(companyId, links.filter((l) => l.stuffedAt).map((l) => l.movementId));
  }

  private stampBlocked(c: WarehouseContainerRecord, links: ContainerPositionRecord[], kind: ContainerStampKind): string | null {
    const kindOf = containerKind(c.direction);
    switch (kind) {
      case "gateIn":
        return c.gateInAt ? "Container gate-in already stamped" : null;
      case "strippingStart":
        if (kindOf !== "import") return "Only an import container is stripped";
        if (!c.gateInAt) return "Stamp the container gate-in first";
        return c.strippingStartedAt ? "Stripping already started" : null;
      case "close":
        if (kindOf !== "export") return "Only an export container is closed after stuffing";
        if (!c.gateInAt) return "Stamp the container gate-in first";
        if (c.closedAt) return "Stuffing already closed";
        return links.some((l) => l.stuffedAt) ? null : "Nothing is stuffed yet — mark the stuffed houses first";
      case "gateOut":
        if (c.gateOutAt) return "Container gate-out already stamped";
        if (!c.gateInAt) return "Stamp the container gate-in first";
        if (kindOf === "export") return c.closedAt ? null : "Close the stuffing with the seal first";
        {
          // Old one-position containers (migration 0017) are not tallied: their house does not hold the gate-out.
          const open = tallyLinks(links).filter((l) => !l.tallyOutcome).length;
          if (open) return `Stripping is not complete — ${open} house${open === 1 ? "" : "s"} not accounted for (tick received, or mark short / not arrived)`;
          if (!c.strippingStartedAt && !links.some((l) => l.addedBy === LEGACY_LINK)) return "Start the stripping first (and add the houses the container brings)";
        }
        return null;
    }
  }

  // Stamps the container (gate-in, start of stripping, close with the seal, gate-out). Each is set
  // once by a conditional UPDATE (of two clerks one wins) and logged. The export gate-out releases
  // every stuffed house: its storage clock stops, it is Released, and its shipment gets the
  // released date and the container's truck plate through the outbox.
  async stamp(
    id: string,
    companyId: string,
    userId: string,
    role: string,
    kind: ContainerStampKind,
    opts: ContainerActionOptions & { seal?: string; plate?: string; overrideReason?: string; /** What the manager was shown when giving the reason (allSeen). */ issuesSeen?: string[]; /** The gate-out reads the stuffed houses' shipments first (CU30-2275). */ freshShipments?: boolean } = {},
  ): Promise<{ container: WarehouseContainerItem; outcome: ContainerOutcome; notice: string }> {
    if (!CONTAINER_STAMP_KINDS.includes(kind)) throw APIError.invalidArgument(`Unknown container stamp "${kind}"`);
    const overrideReason = (opts.overrideReason ?? "").trim();
    if (overrideReason.length > MAX_REASON) throw APIError.invalidArgument(`The reason is too long (at most ${MAX_REASON} characters)`);
    const requestId = checkRequestId(opts.clientRequestId);
    if (opts.recordedAt && (kind === "close" || kind === "gateOut")) {
      throw APIError.failedPrecondition(`${STAMP_LABEL[kind]} needs a connection — it is checked against the houses when it is stamped`);
    }
    const seal = text(opts.seal, 50, "The seal number");
    const plate = text(opts.plate, 30, "The plate");
    if (kind === "close" && !seal) throw APIError.invalidArgument("Record the seal number to close the container");
    const by = await userName(userId);
    const now = new Date();
    const col = STAMP_COLUMN[kind];
    let at = now;
    const shipmentIds = new Set<string>();
    // Where the box's houses are booked now (Test Council S5-05), asked before the locks are taken: Co-Loading is
    // another service. Null when it is not asked; what could not be read is left out of it, and the stamp then goes
    // by its other checks alone (a shipment not stuffed needs only the Master Job, the sailings only Co-Loading).
    const booked = kind === "close" || kind === "gateOut" ? await this.bookedNow(id, companyId) : null;
    // The stuffed houses follow their shipments before an export box leaves, as a position does before its WH release:
    // also before the locks. One whose shipment did not answer is among what a manager lets the box go without.
    const notRead = kind === "gateOut" && opts.freshShipments ? await this.followStuffed(id, companyId) : new Set<string>();
    // What a manager let the box leave without (S5-14): told to each house and its shipment too.
    let gateOutOverride: { issues: string[]; reason: string } | null = null;
    const result = await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const mine = requestId ? c.events.find((e) => e.requestId === requestId) : undefined;
      if (mine) return { outcome: "already_done" as const, notice: `${STAMP_LABEL[kind]} was already sent from this phone (${pragueHhmm(new Date(mine.at))})` };
      if (c[col]) {
        if (requestId) {
          const evt = [...c.events].reverse().find((e) => e.kind === kind);
          return { outcome: "done_by_someone_else" as const, notice: `${STAMP_LABEL[kind]} was already stamped ${pragueHhmm(c[col]!)}${evt?.by ? ` by ${evt.by}` : ""}` };
        }
      }
      const links = await containerPositionRepository.listForContainers([id], companyId, tx);
      const blocked = this.stampBlocked(c, links, kind);
      if (blocked) throw APIError.failedPrecondition(blocked);
      // An import box is stripped once customs let us unload it (Owl Council 2, C7).
      if (kind === "strippingStart") {
        const customs = stripStartRefusal(c);
        if (customs) throw APIError.failedPrecondition(customs);
      }
      const extraEvents: GateEvent[] = [];
      // A stuffed house that is no longer on the box's sailing, or on its Master Job's line (Test Council S5-05):
      // rolled or taken off in Co-Loading since. It holds the close and the gate-out; a manager says why it goes anyway.
      const houseRows = new Map(booked ? (await gateMovementRepository.findByIdsAny(links.map((l) => l.movementId), companyId)).map((m) => [m.id, m]) : []);
      const offSailing =
        booked?.sailings && containerKind(c.direction) === "export"
          ? sailingIssues(houseBookings(links, houseRows, booked.sailings), lineOf(c, booked.masterJobs), (c.masterJobId && booked.masterJobs?.get(c.masterJobId)?.mczNumber) || c.masterJob)
              .filter((x) => x.stuffed)
              .map((x) => x.issue)
          : [];
      if (kind === "close") {
        // A shipment on the Master Job's line that is not stuffed holds the close too: the seal is written onto it as well.
        const notStuffed = booked ? notStuffedOf(c, links, houseRows, booked.masterJobs, booked.linePositions) : null;
        const issues = notStuffed ? [...offSailing, notStuffed] : offSailing;
        const refusal = closeRefusal(issues, isManager(role), overrideReason, opts.issuesSeen);
        if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
        if (refusal) throw APIError.failedPrecondition(refusal.refused);
        if (issues.length) extraEvents.push({ kind: CLOSE_OVERRIDE_EVENT, label: `Closed with: ${issues.join("; ")}`.slice(0, 500), at: now.toISOString(), by, detail: overrideReason });
      }
      if (kind === "gateOut" && containerKind(c.direction) === "export") {
        // Cargo put on hold after it was stuffed does not leave: checked under the positions' locks
        // (after the container's), as the stuffed mark and the WH release check it.
        const stuffed = await gateMovementRepository.lockLive(
          tx,
          links.filter((l) => l.stuffedAt).map((l) => l.movementId),
          companyId,
        );
        for (const m of stuffed) {
          if (!m.overridden && (await gateExceptionRepository.openForMovement(tx, m.id, companyId)).length) {
            throw APIError.failedPrecondition(`${ref(m)} is on hold — an open damage / short / over exception; resolve it, or un-stuff the house (a manager voids the close first)`);
          }
          // Goods under customs control (T1 transit, temporary storage) leave only with their
          // transit document (Council Outlay 5, decision 16): the MRN, not customs clearance. A
          // supervisor override does not skip it: it is a customs control, and an override never
          // clears Customs (Q18 (b)).
          const regime = customsRegime(m);
          if ((regime === "Transit T1" || regime === "Temporary storage") && !hasTransitMrn(m)) {
            throw APIError.failedPrecondition(`${ref(m)} is under customs control (${regime === "Transit T1" ? "T1 transit" : "temporary storage"}) with no valid transit MRN — record the transit document on the position before the container leaves (an MRN copied from the shipment is not one)`);
          }
        }
        // The VGM sent, and an export MRN and customs clearance for each stuffed house (C13, C5): a
        // manager lets the box go anyway, with a reason kept in its history.
        const reweighs = await reweighRepository.listForMovements(stuffed.map((m) => m.id), companyId);
        const vgm = containerVgm(
          c,
          stuffed.map((m) => ({ movementId: m.id, ref: ref(m), gateKg: m.weightKg, reweighKg: reweighs.find((r) => r.movementId === m.id)?.weighedKg ?? null })),
        );
        const issues = [
          ...exportGateOutIssues(
            vgm,
            stuffed.map((m) => ({ ...exportHouseFacts(ref(m), m), notRead: notRead.has(m.id) })),
          ),
          ...offSailing,
        ];
        const refusal = gateOutRefusal(issues, isManager(role), overrideReason, opts.issuesSeen);
        if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
        if (refusal) throw APIError.failedPrecondition(refusal.refused);
        if (issues.length) {
          extraEvents.push({ kind: GATE_OUT_OVERRIDE_EVENT, label: `Gate-out with what was missing: ${issues.join("; ")}`.slice(0, 500), at: now.toISOString(), by, detail: overrideReason });
          gateOutOverride = { issues, reason: overrideReason };
        }
      }
      if (opts.recordedAt) at = acceptRecordedAt(opts.recordedAt, now, { requestId, ...(kind === "strippingStart" ? { notBefore: c.gateInAt, after: "the container gate-in" } : {}) });
      const evt: GateEvent = {
        kind,
        label: kind === "close" ? `${STAMP_LABEL.close} — seal ${seal}` : STAMP_LABEL[kind],
        at: at.toISOString(),
        by,
        ...(opts.recordedAt ? { detail: offlineDetail(at, now) } : {}),
        ...(requestId ? { requestId } : {}),
        // The register's seal before, for a void of this close.
        ...(kind === "close" ? { previous: c.seal } : {}),
      };
      const day = pragueDate(at);
      const set: Record<string, unknown> = { [col]: at, updatedBy: by };
      if (kind === "gateIn") set.gatedIn = sql`CASE WHEN ${ct.gatedIn} = '' THEN ${day} ELSE ${ct.gatedIn} END`;
      if (kind === "gateOut") {
        set.gatedOut = sql`CASE WHEN ${ct.gatedOut} = '' THEN ${day} ELSE ${ct.gatedOut} END`;
        if (plate) set.plate = plate;
      }
      if (kind === "close") {
        set.seal = seal;
        set.closedBy = by;
      }
      const columnSql = { gateIn: ct.gateInAt, strippingStart: ct.strippingStartedAt, close: ct.closedAt, gateOut: ct.gateOutAt }[kind];
      const row = await containerRepository.conditionalUpdate(tx, id, companyId, set, [evt, ...extraEvents], sql`${columnSql} IS NULL`);
      if (!row) throw APIError.aborted("The container changed meanwhile — reload and try again");
      if (kind === "gateOut" && containerKind(c.direction) === "export") {
        await this.releaseStuffed(tx, row, links, companyId, userId, role, by, at, shipmentIds, gateOutOverride);
      }
      return { outcome: "done" as const, notice: opts.recordedAt ? `${STAMP_LABEL[kind]} stamped ${pragueHhmm(at)} (recorded offline, sent ${pragueHhmm(now)})` : "" };
    });
    if (shipmentIds.size) await deliverDue({ shipmentIds: [...shipmentIds] });
    // The seal recorded at the close goes back onto the Master Job's container line (W9).
    let sealNotice = "";
    if (kind === "close" && result.outcome === "done") sealNotice = await this.sealToMasterJob(id, companyId, userId);
    return { container: await this.detail(id, companyId), ...result, notice: [result.notice, sealNotice].filter(Boolean).join(" ") };
  }

  // ---------- the seam: Master Job, customs step, VGM (Owl Council 2, step 10) ----------

  /**
   * Sends the container's seal to its Master Job's container line (and so to the houses on it), as
   * the user; logged on the container either way. Answers a notice when it could not be sent, saying
   * what to do: send it again from the container page when the master job could not be reached, else
   * what Shipments' refusal asks. Nothing to send without a Master Job or a seal.
   */
  async sealToMasterJob(id: string, companyId: string, userId: string): Promise<string> {
    return (await this.sendSeal(id, companyId, userId)).notice;
  }

  /**
   * sealToMasterJob, with whether the master job was reached. Only a master job that could not be
   * reached is worth sending to again as it is; Shipments refusing the seal (no such line, the master
   * job gone, the number or seal not taken) stays so, and the notice says what to do instead.
   */
  private async sendSeal(id: string, companyId: string, userId: string): Promise<{ notice: string; reached: boolean }> {
    const c = await containerRepository.findById(id, companyId);
    // Sent also when the same seal was sent before: the Master Job's line may have been changed or emptied since,
    // and Shipments writes nothing when it already holds it. Only the seal of an export box's close is sent.
    if (!c?.masterJobId || !c.closedAt || containerKind(c.direction) !== "export" || !c.seal.trim()) return { notice: "", reached: true };
    const by = await userName(userId);
    const at = new Date().toISOString();
    try {
      const { mczNumber, previous, onShipments } = await shipments._internalMasterJobSealBack({ masterJobId: c.masterJobId, containerNumber: c.number, seal: c.seal.trim() });
      // Its number was corrected since the last send: the seal comes off the line it was sent to by mistake.
      const old = await this.sealOffOldNumbers(c, c.masterJobId);
      const detail = [previous && previous !== c.seal.trim() ? `it held ${previous}` : "", ...old.done].filter(Boolean).join("; ");
      const row = await containerRepository.conditionalUpdate(db, id, companyId, { masterSealSent: c.seal.trim() }, [
        { kind: "sealSentBack", label: `Seal ${c.seal.trim()} sent to master job ${mczNumber}`, at, by, container: normalizeContainerNumber(c.number), ...(detail ? { detail } : {}), ...(previous ? { previous } : {}), ...(onShipments.length ? { previousOnShipments: onShipments } : {}) },
      ]);
      // The close was voided while its seal was on the way: it comes off again.
      if (row && !row.closedAt) return { notice: (await this.takeSealOff(id, companyId, userId)).problem, reached: true };
      return { notice: old.left.map((todo) => `The seal was sent to the master job, but ${todo}.`).join(" "), reached: true };
    } catch (err) {
      const code = err instanceof APIError ? err.code : "";
      // A failed_precondition is Shipments' own sentence: the master job has no such container - add it there, then send again.
      const refusal = new Map<string, [why: string, todo: string]>([
        ["failed_precondition", [err instanceof APIError ? err.message : "", ""]],
        ["not_found", ["the master job is not found (it may have been deleted)", "record the seal on the houses' shipments by hand"]],
        ["invalid_argument", ["the master job did not take this container number or seal", "type the seal on the master job's container line by hand"]],
      ]);
      const reached = refusal.has(code);
      const [why, todo] = refusal.get(code) ?? ["the master job could not be reached", "send it again from the container page"];
      log.warn(err, "the seal could not be sent back to the master job", { containerId: id });
      await containerRepository.conditionalUpdate(db, id, companyId, {}, [{ kind: "sealNotSentBack", label: `Seal not sent to the master job: ${why}`.slice(0, 300), at, by }]);
      return { notice: `The seal was not sent to the master job: ${why}${todo ? ` — ${todo}` : ""}.`, reached };
    }
  }

  /**
   * The seals sent under the numbers this container had before (sealsUnderOldNumbers), off those lines of the Master Job,
   * with what the office had there back: said in words (`done`), or what is to be done by hand (`left`). A line that holds
   * another by now stays, and so does the Master Job when it has no such line any more.
   */
  private async sealOffOldNumbers(c: WarehouseContainerRecord, masterJobId: string): Promise<{ done: string[]; left: string[] }> {
    const done: string[] = [];
    const left: string[] = [];
    for (const { number, seal, before } of sealsUnderOldNumbers(c.events, c.number)) {
      try {
        const { previous } = await shipments._internalMasterJobSealBack({ masterJobId, containerNumber: number, seal, takeOff: true, back: before });
        if (previous === seal && before.seal !== seal) done.push(before.seal ? `${before.seal} is back on container ${number}, its number before` : `taken off container ${number}, its number before`);
      } catch (err) {
        log.warn(err, "a seal could not be taken off the container's old number on the master job", { containerId: c.id });
        left.push(`${seal} may still be on container ${number}, its number before: ${before.seal ? `put ${before.seal} back there` : "clear it there"} by hand`);
      }
    }
    return { done, left };
  }

  /**
   * The close was voided: the seal it gave its Master Job's container line (and so the houses on it) comes off there, as
   * the user; logged on the container. Shipments takes it off only while the line still holds exactly that seal - one typed
   * there since stays. What the office had there before the close (officeSeals) is put back in its place, and stays as it is
   * when it was the same seal (owner's decision, 30 Dec 2026). So it is on the lines of the numbers the container had before.
   * Answers what became of it in words, as the Master Job answered (`done`), or that it could not be done and what to do
   * (`problem`) - so also while the line of another number holds it. Neither when no seal was sent, or the box is closed again by now.
   */
  private async takeSealOff(id: string, companyId: string, userId: string): Promise<{ done: string; problem: string }> {
    const c = await containerRepository.findById(id, companyId);
    const seal = c?.masterSealSent.trim();
    if (!c?.masterJobId || !seal || c.closedAt || containerKind(c.direction) !== "export") return { done: "", problem: "" };
    const by = await userName(userId);
    const at = new Date().toISOString();
    const before = officeSeals(c.events);
    // Closed again meanwhile: with the same seal, what was just taken off is that close's.
    const closedAgain = async () => ({ done: "", problem: await this.sealToMasterJob(id, companyId, userId) });
    const notTaken = async (why: string, todo: string) => {
      await containerRepository.conditionalUpdate(db, id, companyId, {}, [{ kind: "sealNotTakenOff", label: `Seal ${seal} not taken off the master job: ${why}`.slice(0, 300), at, by }]);
      return { done: "", problem: `The seal ${seal} was not taken off the master job: ${why} — ${todo}.` };
    };
    const byHand =
      before.seal === seal ? "it was there before the close, so it can stay" : before.seal ? `put ${before.seal} back on the master job's container line by hand` : "clear it on the master job's container line by hand";
    try {
      const back = before.seal || before.onShipments.length ? { back: before } : {};
      const { mczNumber, previous, onShipments } = await shipments._internalMasterJobSealBack({ masterJobId: c.masterJobId, containerNumber: c.number, seal, takeOff: true, ...back });
      const old = await this.sealOffOldNumbers(c, c.masterJobId);
      if (old.left.length) return await notTaken("the master job could not be reached for the container's number before", old.left.join("; "));
      // Not on this container's line: its number was changed since on the master job, and the seal may be there under the other one.
      const other = previous === seal || old.done.length ? null : sealUnderOtherNumber((await masterJobsFor([c.masterJobId]))?.get(c.masterJobId)?.containers ?? [], c.number, seal);
      if (other) return await notTaken(`it is there under container ${other}`, byHand);
      const theirs = onShipments.filter((s) => s.seal).length;
      const own = [theirs === 0 ? "" : theirs === 1 ? "one shipment has its own seal back" : `${theirs} shipments have their own seals back`, ...old.done].filter(Boolean).join("; ");
      const [label, detail] =
        previous !== seal
          ? old.done.length
            ? [`Seal ${seal} taken off master job ${mczNumber}`, old.done.join("; ")]
            : previous
            ? [`Seal ${seal} is no longer on master job ${mczNumber}`, `it holds ${previous}, which stays`]
            : [`Seal ${seal} is not on container ${c.number} of master job ${mczNumber}`, ""]
          : before.seal === seal
            ? [`Seal ${seal} stays on master job ${mczNumber}`, ["it was there before the close, which was voided", own].filter(Boolean).join("; ")]
            : before.seal
              ? [`Seal ${seal} taken off master job ${mczNumber}`, [`${before.seal}, there before the close, is back`, own].filter(Boolean).join("; ")]
              : [`Seal ${seal} taken off master job ${mczNumber}`, ["the close was voided", own].filter(Boolean).join("; ")];
      const event: GateEvent = { kind: "sealTakenOff", label, at, by, ...(detail ? { detail } : {}) };
      const row = await containerRepository.conditionalUpdate(db, id, companyId, { masterSealSent: "" }, [event], sql`${ct.closedAt} IS NULL`);
      return row ? { done: `${label}${detail ? `: ${detail}` : ""}.`, problem: "" } : await closedAgain();
    } catch (err) {
      const code = err instanceof APIError ? err.code : "";
      const refusal = new Map<string, [why: string, todo: string]>([
        ["failed_precondition", [err instanceof APIError ? err.message : "", byHand]],
        ["not_found", ["the master job is not found (it may have been deleted)", "clear it on the houses' shipments by hand"]],
      ]);
      const [why, todo] = refusal.get(code) ?? ["the master job could not be reached", byHand];
      log.warn(err, "the seal of a voided close could not be taken off the master job", { containerId: id });
      return await notTaken(why, todo);
    }
  }

  /** "Send the seal to the Master Job" again, from the container page. */
  async sendSealBack(id: string, companyId: string, userId: string): Promise<{ container: WarehouseContainerItem; notice: string }> {
    const c = await containerRepository.findById(id, companyId);
    if (!c) throw APIError.notFound("Container not found");
    if (!c.masterJobId) throw APIError.failedPrecondition("This container was not made from a master job");
    if (containerKind(c.direction) !== "export") throw APIError.failedPrecondition("The seal of an import container is the master job's own (the seal on the papers) — only the seal of an export container's close is sent");
    if (!c.closedAt) throw APIError.failedPrecondition("The container is not closed yet — the seal recorded at its close is the one sent");
    if (!c.seal.trim()) throw APIError.failedPrecondition("The container has no seal yet");
    const { notice, reached } = await this.sendSeal(id, companyId, userId);
    // "Unavailable" only when the master job could not be reached; a refusal is a precondition, and the notice says what to do.
    if (notice) throw reached ? APIError.failedPrecondition(notice) : APIError.unavailable(notice);
    return { container: await this.detail(id, companyId), notice: "" };
  }

  /** The seal the container's Master Job line names now; "" for a box made by hand, a line with no seal, or when it could not be read. */
  async masterJobLineSeal(c: Pick<WarehouseContainerRecord, "number" | "masterJob" | "masterJobId" | "equipment">): Promise<string> {
    return c.masterJobId ? (masterJobOf(c, c.masterJobId, await masterJobsFor([c.masterJobId])).line?.sealNumber ?? "").trim() : "";
  }

  /**
   * The customs step before an import box is stripped (C7): how customs let us unload it, the T1 it
   * came under and the seal as it arrived on the door - who and when. Recorded once, before the
   * stripping starts; a manager clears a wrong one (voidCustomsUnload) while stripping has not begun.
   */
  async recordCustomsUnload(id: string, companyId: string, userId: string, input: CustomsUnloadInput): Promise<WarehouseContainerItem> {
    assertMaxChars(input.note, 500, "The note");
    const by = await userName(userId);
    const at = new Date();
    // A box made from a Master Job: the seal on the papers is its line's, as the desk holds it now (Test Council
    // S5-03: the box compared against the copy taken the day it was made). Read before the lock; when the Master
    // Job cannot be read, or its line names no seal, the box's own copy counts.
    const before = await containerRepository.findById(id, companyId);
    const lineSeal = before ? await this.masterJobLineSeal(before) : "";
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      if (c.customsUnloadAt) throw APIError.failedPrecondition(`The customs step was recorded ${pragueHhmm(c.customsUnloadAt)} by ${c.customsUnloadBy || "someone"} — a manager can clear it before the stripping starts`);
      const papers = lineSeal || c.seal;
      const checked = customsUnloadRefusal({ ...c, seal: papers }, input);
      if ("refused" in checked) throw APIError.invalidArgument(checked.refused);
      const v = checked.values;
      const differs = sealDiffers(papers, v.sealArrived);
      await containerRepository.conditionalUpdate(
        tx,
        id,
        companyId,
        // The papers seal is kept as it stood now: the "Seal differs" mark is judged by this copy from here on.
        { customsUnloadAt: at, customsUnloadBy: by, customsUnloadHow: v.how, customsUnloadNote: v.note, sealArrived: v.sealArrived, t1Mrn: v.t1Mrn, sealPapersAtUnload: papers, ...(papers !== c.seal ? { seal: papers } : {}) },
        [
          ...(papers !== c.seal ? [{ kind: "papersSealChanged", label: `Seal on the papers from the master job: ${papers}`, at: at.toISOString(), by: "Shipments", detail: `was ${c.seal || "—"}` }] : []),
          {
            kind: "customsUnload",
            // The papers seal is always named, the same or not: the line is the record of what was compared.
            label: `${CUSTOMS_UNLOAD_LABEL[v.how]} — seal as arrived ${v.sealArrived} (papers: ${papers || "none"}${differs ? ", differs" : ""})${v.t1Mrn ? ` · T1 ${v.t1Mrn}` : ""}`.slice(0, 500),
            at: at.toISOString(),
            by,
            ...(v.note ? { detail: v.note } : {}),
          },
        ],
        sql`${ct.customsUnloadAt} IS NULL`,
      );
    });
    return this.detail(id, companyId);
  }

  /** A manager clears a wrong customs step, with a reason, while the stripping has not started. */
  async voidCustomsUnload(id: string, companyId: string, userId: string, role: string, reason: string): Promise<WarehouseContainerItem> {
    if (!isManager(role)) throw APIError.permissionDenied(MANAGERS_ONLY);
    const why = needReason(reason, "clear the customs step");
    const by = await userName(userId);
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      if (!c.customsUnloadAt) throw APIError.failedPrecondition("No customs step is recorded");
      if (c.strippingStartedAt) throw APIError.failedPrecondition("The stripping has started — void its stamp first");
      await containerRepository.conditionalUpdate(
        tx,
        id,
        companyId,
        { customsUnloadAt: null, customsUnloadBy: "", customsUnloadHow: "", customsUnloadNote: "", sealPapersAtUnload: "" },
        [{ kind: "customsUnloadVoided", label: `Customs step cleared (was: ${c.customsUnloadBy}, ${pragueHhmm(c.customsUnloadAt)})`, at: new Date().toISOString(), by, detail: why }],
      );
    });
    return this.detail(id, companyId);
  }

  /**
   * "VGM sent" for an export container (C13 / W7): the gross weight is worked out here - the stuffed
   * houses' re-weighs (the gate record's weight for one not re-weighed) with the dunnage and the
   * tare - never typed. A tare or dunnage given is saved with it. Sent again after a change. One sent
   * since the page was read (`expectedSentAt`) is shown, not overwritten.
   */
  async sendVgm(id: string, companyId: string, userId: string, input: { tareKg?: number | null; dunnageKg?: number | null; expectedSentAt?: string }): Promise<WarehouseContainerItem> {
    const kg = (v: number | null | undefined, max: number, label: string) => {
      if (v === undefined || v === null) return undefined;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw APIError.invalidArgument(`${label} must be a weight from 0 to ${max.toLocaleString("en-GB")} kg`);
      return Math.round(v * 10) / 10;
    };
    const tare = kg(input.tareKg, TARE_MAX_KG, "The tare");
    const dunnage = kg(input.dunnageKg, DUNNAGE_MAX_KG, "The dunnage");
    const by = await userName(userId);
    const at = new Date();
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const stale = staleVgmRefusal(c, input.expectedSentAt);
      if (stale) throw APIError.aborted(stale);
      const links = await containerPositionRepository.listForContainers([id], companyId, tx);
      const stuffed = await gateMovementRepository.findByIdsAny(links.filter((l) => l.stuffedAt).map((l) => l.movementId), companyId);
      const reweighs = await reweighRepository.listForMovements(stuffed.map((m) => m.id), companyId);
      const vgm = containerVgm(
        { tareKg: tare ?? c.tareKg, dunnageKg: dunnage ?? c.dunnageKg, vgmSentAt: null, vgmSentBy: "", vgmSentKg: null },
        stuffed.filter((m) => !m.deletedAt).map((m) => ({ movementId: m.id, ref: ref(m), gateKg: m.weightKg, reweighKg: reweighs.find((r) => r.movementId === m.id)?.weighedKg ?? null })),
      );
      const refusal = vgmSendRefusal(c, vgm);
      if (refusal) throw APIError.failedPrecondition(refusal);
      const stamp = pragueDate(at) + "T" + pragueHhmm(at);
      await containerRepository.conditionalUpdate(
        tx,
        id,
        companyId,
        {
          ...(tare !== undefined ? { tareKg: tare } : {}),
          ...(dunnage !== undefined ? { dunnageKg: dunnage } : {}),
          cargoKg: Math.round((vgm.cargoKg + vgm.dunnageKg) * 10) / 10,
          vgmSentAt: at,
          vgmSentBy: by,
          vgmSentKg: vgm.vgmKg,
          vgmStatus: "Submitted",
          vgmMethod: "Method 2 — calculated",
          vgmDeclaredBy: by,
          vgmDeclaredAt: stamp,
        },
        [
          {
            kind: "vgmSent",
            label: `VGM sent: ${vgm.vgmKg!.toLocaleString("en-GB")} kg (tare ${vgm.tareKg!.toLocaleString("en-GB")} + cargo ${vgm.cargoKg.toLocaleString("en-GB")} + dunnage ${vgm.dunnageKg.toLocaleString("en-GB")})`,
            at: at.toISOString(),
            by,
            ...(vgm.notReweighed ? { detail: `${vgm.notReweighed} house${vgm.notReweighed === 1 ? "" : "s"} counted at the gate record's weight (not re-weighed)` } : {}),
          },
        ],
      );
    });
    return this.detail(id, companyId);
  }

  // The export gate-out, in its transaction: every stuffed house leaves the warehouse; planned
  // houses not stuffed stay and are taken out of the plan.
  private async releaseStuffed(
    tx: Tx,
    c: WarehouseContainerRecord,
    links: ContainerPositionRecord[],
    companyId: string,
    userId: string,
    role: string,
    by: string,
    at: Date,
    shipmentIds: Set<string>,
    override: { issues: string[]; reason: string } | null = null,
  ) {
    const stuffed = links.filter((l) => l.stuffedAt);
    const notLoaded = links.filter((l) => !l.stuffedAt);
    const movements = await gateMovementRepository.lockLive(
      tx,
      stuffed.map((l) => l.movementId),
      companyId,
    );
    const date = pragueDate(at);
    const owed: NewShipmentOutboxRecord[] = [];
    const left: string[] = [];
    for (const m of movements) {
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { leftAt: at, leftContainerId: c.id, status: "Released" },
        [{ kind: "leftInContainer", label: `Left in container ${c.number}${c.seal ? ` (seal ${c.seal})` : ""}`, at: at.toISOString(), by, ...(c.plate ? { detail: `truck ${c.plate}` } : {}) }],
        sql`${t.leftAt} IS NULL AND ${t.impRelease} IS NULL`,
        tx,
      );
      if (!row) continue;
      // The stock line closes (Load) and a bonded entry is discharged, in this transaction.
      await syncStockForMovement(tx, companyId, m.id, { by, at, why: `left in container ${c.number}` });
      left.push(ref(m));
      // Let out by a manager with something missing (Test Council S5-14): the reason stayed on the box only. What
      // concerns this house - its own lines, and the box's (the VGM) - goes onto its record and to its shipment's people.
      const missing = override ? gateOutMissingFor(ref(m), override.issues) : [];
      if (override && missing.length) {
        await gateMovementRepository.appendEvents(m.id, companyId, [{ kind: GATE_OUT_OVERRIDE_EVENT, label: `Left in container ${c.number} on a manager's word, with what was missing: ${missing.join("; ")}`.slice(0, 500), at: at.toISOString(), by, detail: override.reason }], tx);
      }
      if (m.shipmentId) {
        if (override && missing.length) {
          owed.push(outboxRow(m, "exception", CONTAINER_GATE_OUT_STAMP, { type: GATE_OUT_OVERRIDE_NOTICE, pieces: "0", note: `${missing.join("; ")} — reason: ${override.reason}`.slice(0, 1000), container: c.number, ref: ref(m), held: "false" }, userId, role));
        }
        owed.push(outboxRow(m, "released", CONTAINER_GATE_OUT_STAMP, { warehouseReleasedDate: date, ...(c.plate ? { plateNumber: c.plate } : {}) }, userId, role));
        shipmentIds.add(m.shipmentId);
      }
    }
    await shipmentOutboxRepository.enqueue(tx, owed);
    const events: GateEvent[] = [{ kind: "positionsLeft", label: `Left the warehouse: ${left.join(", ") || "—"}`.slice(0, 500), at: at.toISOString(), by }];
    if (notLoaded.length) {
      await containerPositionRepository.softRemove(
        tx,
        notLoaded.map((l) => l.id),
        companyId,
      );
      const rest = await gateMovementRepository.findByIdsAny(
        notLoaded.map((l) => l.movementId),
        companyId,
      );
      events.push({ kind: "notLoaded", label: `Not loaded — stay in the warehouse: ${rest.map(ref).join(", ")}`.slice(0, 500), at: at.toISOString(), by });
      for (const l of notLoaded) {
        await gateMovementRepository.appendEvents(l.movementId, companyId, [{ kind: "notLoaded", label: `Not loaded in container ${c.number} — stays in the warehouse`, at: at.toISOString(), by }], tx);
      }
    }
    await containerRepository.conditionalUpdate(tx, c.id, companyId, {}, events);
  }

  // ---------- export: stuffed ----------

  // Marks a house stuffed (or back to not stuffed until the close). Needs the container gated in
  // and the cargo still in the warehouse, not on hold.
  async setStuffed(
    id: string,
    companyId: string,
    userId: string,
    movementId: string,
    stuffed: boolean,
    opts: ContainerActionOptions = {},
  ): Promise<{ container: WarehouseContainerItem; outcome: ContainerOutcome; notice: string }> {
    const requestId = checkRequestId(opts.clientRequestId);
    const by = await userName(userId);
    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const link = await containerPositionRepository.findInContainer(tx, id, movementId, companyId);
      if (!link) throw APIError.notFound("This position is not in the container");
      if (requestId && link.clientRequestId === requestId) return { outcome: "already_done" as const, notice: "Already sent from this phone" };
      if (containerKind(c.direction) !== "export") throw APIError.failedPrecondition("Only an export container is stuffed");
      if (c.gateOutAt) throw APIError.failedPrecondition(`Container ${c.number} has gone out`);
      if (c.closedAt) throw APIError.failedPrecondition(`Container ${c.number} is closed — a manager can void the close first`);
      if (!c.gateInAt) throw APIError.failedPrecondition("Stamp the container gate-in first (the empty container at the dock)");
      if (!!link.stuffedAt === stuffed) {
        if (requestId) {
          return {
            outcome: "done_by_someone_else" as const,
            notice: stuffed ? `Already stuffed ${pragueHhmm(link.stuffedAt!)}${link.stuffedBy ? ` by ${link.stuffedBy}` : ""}` : "Already not stuffed",
          };
        }
        throw APIError.failedPrecondition(stuffed ? "The house is already stuffed" : "The house is not stuffed");
      }
      const [m] = await gateMovementRepository.lockLive(tx, [movementId], companyId);
      if (!m) throw APIError.failedPrecondition("The position is archived");
      const at = opts.recordedAt ? acceptRecordedAt(opts.recordedAt, now, { notBefore: c.gateInAt, after: "the container gate-in", requestId }) : now;
      if (stuffed && !directionFits(c.direction, m.visit)) {
        throw APIError.failedPrecondition(`${ref(m)} is outgoing cargo (výdej) — an export container is stuffed with inbound (příjem) cargo; take it out of this container`);
      }
      if (stuffed) {
        if (!receivedForStuffing(m)) throw APIError.failedPrecondition(`${ref(m)} is not received in the warehouse (no WH receipt)`);
        if (m.impRelease || m.leftAt) throw APIError.failedPrecondition(`${ref(m)} has already left the warehouse`);
        if (m.status === "Refused") throw APIError.failedPrecondition(`${ref(m)} is refused`);
        if (!m.overridden && (await gateExceptionRepository.openForMovement(tx, m.id, companyId)).length) {
          throw APIError.failedPrecondition(`${ref(m)} is on hold — an open damage / short / over exception must be resolved first`);
        }
      }
      const row = await containerPositionRepository.update(
        tx,
        link.id,
        companyId,
        stuffed ? { stuffedAt: at, stuffedBy: by, clientRequestId: requestId ?? null } : { stuffedAt: null, stuffedBy: "", clientRequestId: requestId ?? null },
        stuffed ? sql`${cp.stuffedAt} IS NULL` : sql`${cp.stuffedAt} IS NOT NULL`,
      );
      if (!row) throw APIError.aborted("The house changed meanwhile — reload and try again");
      // Stuffed: the stock line is Allocated to the container; un-stuffed: Available again.
      await syncStockForMovement(tx, companyId, m.id, { by, at, why: stuffed ? `stuffed in container ${c.number}` : `un-stuffed from container ${c.number}` });
      const detail = opts.recordedAt ? { detail: offlineDetail(at, now) } : {};
      const label = stuffed ? `Stuffed in container ${c.number}` : `Un-stuffed — back out of container ${c.number}`;
      await this.log(
        tx,
        c,
        companyId,
        [{ kind: stuffed ? "stuffed" : "unstuffed", label: `${stuffed ? "Stuffed" : "Un-stuffed"}: ${ref(m)}`, at: at.toISOString(), by, ...detail, ...(requestId ? { requestId } : {}) }],
        new Map([[m.id, [{ kind: stuffed ? "stuffed" : "unstuffed", label, at: at.toISOString(), by, ...detail }]]]),
      );
      return { outcome: "done" as const, notice: opts.recordedAt ? `${stuffed ? "Stuffed" : "Un-stuffed"} — recorded offline at ${pragueHhmm(at)}` : "" };
    });
    return { container: await this.detail(id, companyId), ...result };
  }

  // ---------- import: stripping tally ----------

  // Tallies one house. "received" ticks it off: the house is received (its "Received in warehouse"
  // date, which starts its free time), and its shipment gets the received date and the WCZ
  // reference through the outbox — as the inbound receipt does. A tallied house is outgoing (výdej)
  // cargo, which is not held for a re-weigh (W6: only LCL coming in for export is). Short / not
  // arrived need a reason; the position is not received. A count that differs from the expected
  // pieces is answered with a suggestion for the OS&D exception.
  async tally(
    id: string,
    companyId: string,
    userId: string,
    role: string,
    movementId: string,
    input: ContainerTallyInput,
    opts: ContainerActionOptions = {},
  ): Promise<{ container: WarehouseContainerItem; outcome: ContainerOutcome; notice: string; suggestException: TallySuggestion | null }> {
    const outcome = (input?.outcome ?? "").trim() as TallyResult;
    if (!(TALLY_OUTCOMES as readonly string[]).includes(outcome)) throw APIError.invalidArgument(`Outcome must be one of: ${TALLY_OUTCOMES.join(", ")}`);
    const pieces = input.pieces ?? null;
    if (pieces !== null && (!Number.isInteger(pieces) || pieces < 0 || pieces > MAX_PIECES)) throw APIError.invalidArgument("Colli counted must be a whole number from 0");
    const condition = text(input.condition, 200, "The condition");
    const location = text(input.location, 100, "The location");
    const note = text(input.note, MAX_NOTE, "The note");
    const reason = outcome === "received" ? text(input.reason, MAX_REASON, "The reason") : needReason(input.reason, `mark the house ${TALLY_LABEL[outcome].toLowerCase()}`);
    const requestId = checkRequestId(opts.clientRequestId);
    const by = await userName(userId);
    const now = new Date();
    let delivered = false;
    let suggestException: TallySuggestion | null = null;
    // The exception the tally opened itself (short / not arrived): nothing is left to suggest.
    let autoException: TallySuggestion | null = null;
    const result = await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const link = await containerPositionRepository.findInContainer(tx, id, movementId, companyId);
      if (!link) throw APIError.notFound("This position is not in the container");
      if (requestId && link.clientRequestId === requestId) return { outcome: "already_done" as const, notice: "This tally was already sent from this phone" };
      if (containerKind(c.direction) !== "import") throw APIError.failedPrecondition("Only an import container is stripped and tallied");
      if (!c.gateInAt) throw APIError.failedPrecondition("Stamp the container gate-in first — the house is tallied when the container is stripped");
      // The first tick starts the stripping: it waits for the customs step as the stamp does (Owl Council 2, C7).
      if (!c.strippingStartedAt) {
        const customs = stripStartRefusal(c);
        if (customs) throw APIError.failedPrecondition(customs);
      }
      if (link.tallyOutcome) {
        const what = `already tallied (${TALLY_LABEL[link.tallyOutcome as TallyResult] ?? link.tallyOutcome}) ${link.tickedAt ? pragueHhmm(link.tickedAt) : ""}${link.tickedBy ? ` by ${link.tickedBy}` : ""}`.trim();
        // A second count that says something else is kept beside the first, with an exception that
        // holds the cargo until somebody settles it (T7) - it is not thrown away.
        const [held] = await gateMovementRepository.lockLive(tx, [movementId], companyId);
        if (held && secondCountDiffers({ outcome: link.tallyOutcome, pieces: link.tallyPieces }, { outcome, pieces }, held.colli)) {
          // (A second "Short" is a count too: with the colli that came.)
          const refusal = outcome === "short" ? shortCountRefusal(pieces, held.colli) : null;
          if (refusal) throw APIError.invalidArgument(refusal);
          const second = await this.keepSecondCount(tx, c, held, link, { outcome, pieces, condition, location, reason, by, at: now, requestId: requestId ?? null, actor: { userId, role } });
          if (held.shipmentId) delivered = true;
          return { outcome: "done_by_someone_else" as const, notice: `The house was ${what}. ${second}` };
        }
        if (requestId) return { outcome: "done_by_someone_else" as const, notice: `The house was ${what}` };
        throw APIError.failedPrecondition(`The house was ${what} — a manager can void the tally`);
      }
      const at = opts.recordedAt ? acceptRecordedAt(opts.recordedAt, now, { notBefore: c.gateInAt, after: "the container gate-in", requestId }) : now;
      const [m] = await gateMovementRepository.lockLive(tx, [movementId], companyId);
      if (!m) throw APIError.failedPrecondition("The position is archived");
      // Only outgoing (výdej) houses added for the tally are tallied: an old one-position container
      // (migration 0017) may hold inbound cargo, whose receipt is the WH receipt at the gate.
      if (!directionFits(c.direction, m.visit)) {
        throw APIError.failedPrecondition(`${ref(m)} is inbound cargo (příjem) — only outgoing (výdej) cargo is tallied at the stripping; take it out of this container`);
      }
      if (link.addedBy === LEGACY_LINK) {
        throw APIError.failedPrecondition(`${ref(m)} comes from the old container register and keeps its typed received date — to tally it, take it out of the container and add it again`);
      }
      const atIso = at.toISOString();
      const offline = opts.recordedAt ? offlineDetail(at, now) : "";
      const counted = countedText(pieces, m.colli, condition, location);
      const movementEvents: GateEvent[] = [];
      // Short is received with the colli that came, and a Short exception for the rest (W2).
      if (outcome === "short") {
        const refusal = shortCountRefusal(pieces, m.colli);
        if (refusal) throw APIError.invalidArgument(refusal);
      }
      // Received is the whole house, counted - asked here too, not only by the screens (Test Council S3-05).
      if (outcome === "received") {
        const refusal = receivedCountRefusal(pieces, m.colli);
        if (refusal) throw APIError.invalidArgument(refusal);
      }
      if (outcome !== "not_arrived") {
        if (m.receivedAt || m.impRelease) throw APIError.failedPrecondition(`${ref(m)} is already received`);
        // A typed "Received in warehouse" day earlier than the tick stays (as the receipt keeps it,
        // positionReceipt.service): moving it later is storage given away, a manager's call.
        const kept = keptReceivedDay(m.loadInDate, pragueDate(at));
        const day = kept ?? pragueDate(at);
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          { receivedAt: kept ? pragueDayStart(kept) : at, loadInDate: day, status: sql`CASE WHEN ${t.status} = 'Expected' THEN 'In Warehouse' ELSE ${t.status} END`, updatedBy: by },
          [
            {
              kind: "tallyReceived",
              label:
                outcome === "short"
                  ? `Received short — ${pieces} of ${m.colli || "?"} colli at the stripping tally of container ${c.number}`
                  : `Received — ticked off at the stripping tally of container ${c.number}`,
              at: atIso,
              by,
              detail:
                [outcome === "short" ? reason : "", counted, kept ? `Received in warehouse ${kept} kept` : m.loadInDate && m.loadInDate !== day ? `Received in warehouse was ${m.loadInDate}` : "", offline]
                  .filter(Boolean)
                  .join(" · ") || undefined,
              // The typed received date the tick replaces, restored if the tally is voided.
              ...(m.loadInDate ? { previous: m.loadInDate } : {}),
            },
          ],
          sql`${t.receivedAt} IS NULL AND ${t.impRelease} IS NULL`,
          tx,
        );
        if (!row) throw APIError.aborted("The position changed meanwhile — reload and try again");
        if (m.shipmentId) {
          await shipmentOutboxRepository.enqueue(tx, [
            outboxRow(m, "received", TALLY_STAMP, { warehouseReceivedDate: day, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) }, userId, role),
          ]);
          delivered = true;
        }
      } else {
        movementEvents.push({
          kind: "tallyNotArrived",
          label: `${TALLY_LABEL[outcome]} at the stripping tally of container ${c.number}`,
          at: atIso,
          by,
          detail: [reason, counted, offline].filter(Boolean).join(" · "),
        });
      }
      if (outcome !== "received") {
        // A house short or not arrived opens its Short exception here, with the reason as the
        // note (Council Outlay 5, decision 11): the shortage is a claim, not a choice to make later.
        // Not arrived: every piece is missing; short: the pieces counted tell how many (a house
        // whose expected colli are not known opens nothing — the shortage is not known).
        const missing = outcome === "not_arrived" ? m.colli : pieces !== null && m.colli > pieces ? m.colli - pieces : 0;
        if (missing > 0) {
          await openExceptionInTx(tx, m.id, companyId, by, {
            actor: { userId, role },
            type: "Short",
            pieces: missing,
            note: reason,
            container: c.number,
            source: "tally",
            createdAt: at,
            detail: [`${TALLY_LABEL[outcome]} at the stripping tally of container ${c.number}`, reason, offline].filter(Boolean).join(" · "),
          });
          autoException = { type: "Short", pieces: missing };
          if (m.shipmentId) delivered = true;
        }
      }
      const updated = await containerPositionRepository.update(
        tx,
        link.id,
        companyId,
        {
          tallyOutcome: outcome,
          tallyPieces: pieces,
          tallyCondition: condition,
          tallyLocation: location,
          tallyNote: note,
          tallyReason: reason,
          tickedAt: at,
          tickedBy: by,
          clientRequestId: requestId ?? null,
        },
        sql`${cp.tallyOutcome} = ''`,
      );
      if (!updated) throw APIError.aborted("The house changed meanwhile — reload and try again");
      // Ticked received (also short): the stock line opens with the counted pieces and the tally location.
      if (outcome !== "not_arrived") await syncStockForMovement(tx, companyId, m.id, { by, at, why: `stripping tally of container ${c.number}` });
      const containerEvents: GateEvent[] = [];
      if (!c.strippingStartedAt) {
        await containerRepository.conditionalUpdate(tx, id, companyId, { strippingStartedAt: at }, [], sql`${ct.strippingStartedAt} IS NULL`);
        containerEvents.push({ kind: "strippingStart", label: "Stripping started (first house tallied)", at: atIso, by });
      }
      containerEvents.push({
        kind: "tally",
        label: `${TALLY_LABEL[outcome]}: ${ref(m)}${counted ? ` — ${counted}` : ""}`.slice(0, 500),
        at: atIso,
        by,
        ...(reason || offline ? { detail: [reason, offline].filter(Boolean).join(" · ") } : {}),
        ...(requestId ? { requestId } : {}),
      });
      await this.log(tx, c, companyId, containerEvents, new Map([[m.id, movementEvents]]));
      if (!autoException && pieces !== null && m.colli > 0 && pieces !== m.colli) {
        suggestException = { type: pieces < m.colli ? "Short" : "Over", pieces: Math.abs(m.colli - pieces) };
      }
      const auto = autoException as TallySuggestion | null;
      const notice = [
        opts.recordedAt ? `Tallied — recorded offline at ${pragueHhmm(at)}` : "",
        outcome === "short" ? `Received with ${pieces} colli` : "",
        auto ? `Exception recorded: Short ${auto.pieces} colli — the cargo is on hold until it is resolved` : "",
        suggestException ? `${suggestException.type} ${suggestException.pieces} colli against the expected ${m.colli} — record an exception?` : "",
        // A damaged tick gets the same question a count difference gets (Q20 of the User Council,
        // 20 Nov). Nothing opens by itself: how many pieces are damaged is the person's to say.
        // Not for a house not arrived — nothing of it was there to be damaged.
        outcome !== "not_arrived" && conditionNotGood(condition) ? damageNotice(condition) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return { outcome: "done" as const, notice };
    });
    if (delivered) await deliverDue(movementId);
    return { container: await this.detail(id, companyId), ...result, suggestException };
  }

  // A second, different count of a house already tallied (T7): kept in the house's and the
  // container's history beside the first, with an exception for the difference that holds the
  // cargo until the Shipment Owner or a manager settles it. The first tally stands as it is - what
  // it received stays received. Returns the words for the second counter.
  private async keepSecondCount(
    tx: Tx,
    c: WarehouseContainerRecord,
    m: GateMovementRow,
    link: { tallyOutcome: string; tallyPieces: number | null; tickedAt: Date | null; tickedBy: string },
    second: { outcome: TallyResult; pieces: number | null; condition: string; location: string; reason: string; by: string; at: Date; requestId: string | null; actor: { userId: string; role: string } },
  ): Promise<string> {
    const words = (outcome: string, pieces: number | null, by: string, at: Date | null) =>
      `${TALLY_LABEL[outcome as TallyResult] ?? outcome}${pieces !== null ? `, ${pieces} colli` : ""}${by ? ` by ${by}` : ""}${at ? ` at ${pragueHhmm(at)}` : ""}`;
    const first = words(link.tallyOutcome, link.tallyPieces, link.tickedBy, link.tickedAt);
    const now2 = words(second.outcome, second.pieces, second.by, second.at);
    const detail = [`first count: ${first}`, `second count: ${now2}`, second.reason, countedText(null, m.colli, second.condition, second.location)].filter(Boolean).join(" · ");
    const atIso = second.at.toISOString();
    // The same second count sent again (a retry from the phone) is kept once.
    if (second.requestId && m.events.some((e) => e.kind === "tallySecondCount" && e.requestId === second.requestId)) return "Your count was kept beside it";
    // Fewer than the first count is a Short, more than the expected an Over; a count back up to the expected
    // opens nothing - the first tally's own Short holds the cargo for those colli (Test Council S3-06).
    const dispute = secondCountException({ outcome: link.tallyOutcome, pieces: link.tallyPieces }, second, m.colli);
    if (dispute) {
      await openExceptionInTx(tx, m.id, m.companyId, second.by, {
        actor: second.actor,
        type: dispute.type,
        pieces: dispute.pieces,
        note: `Two counts of this house differ — ${first}; ${now2}`.slice(0, MAX_NOTE),
        container: c.number,
        source: "tally",
        createdAt: second.at,
        detail: `Two counts differ at the stripping tally of container ${c.number}`,
      });
    }
    const event = (label: string): GateEvent => ({ kind: "tallySecondCount", label, at: atIso, by: second.by, detail, ...(second.requestId ? { requestId: second.requestId } : {}) });
    await this.log(tx, c, m.companyId, [event(`Second count differs: ${ref(m)}`)], new Map([[m.id, [event(`A second count at the stripping tally of container ${c.number} differs`)]]]));
    return dispute
      ? `Your count differs (${now2}): both are kept, and ${dispute.type === "Over" ? "an Over" : "a Short"} exception of ${dispute.pieces} colli holds the cargo until it is settled`
      : `Your count differs (${now2}): both are kept in the history`;
  }

  // ---------- manager voids ----------

  // Voids the tally of a house (manager, with reason). A tick-off is undone: the house is not
  // received any more (its received date set by the tally is cleared) and what the tick still owed
  // the shipment is cancelled. A day it already gave the shipment is taken back by the gate
  // (voidTakeBack.service) - unless that day is the typed one the house has again, which stays (sent
  // again when the tick wrote another).
  async voidTally(id: string, companyId: string, userId: string, role: string, movementId: string, reason: string) {
    if (!isManager(role)) throw APIError.permissionDenied(MANAGERS_ONLY);
    const why = needReason(reason, "void a tally");
    const by = await userName(userId);
    let notice = "";
    let takesBackFor = "";
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const link = await containerPositionRepository.findInContainer(tx, id, movementId, companyId);
      if (!link) throw APIError.notFound("This position is not in the container");
      if (!link.tallyOutcome) throw APIError.failedPrecondition("The house is not tallied");
      if (c.gateOutAt) throw APIError.failedPrecondition(`Container ${c.number} has gone out — void its gate-out first`);
      const [m] = await gateMovementRepository.lockLive(tx, [movementId], companyId);
      if (!m) throw APIError.failedPrecondition("The position is archived");
      if (m.impRelease) throw APIError.failedPrecondition("The cargo is already released — void the WH release first");
      const at = new Date().toISOString();
      const was = `${TALLY_LABEL[link.tallyOutcome as TallyResult] ?? link.tallyOutcome}${link.tickedAt ? ` ${pragueHhmm(link.tickedAt)}` : ""}${link.tickedBy ? ` by ${link.tickedBy}` : ""}`;
      const events: GateEvent[] = [{ kind: "tallyVoided", label: `Tally voided (container ${c.number})`, at, by, detail: `${why} · was ${was}` }];
      // What the tally received (a tick, or a short with its count) is not received any more.
      const received = tallyReceives(link.tallyOutcome, link.tallyPieces) && !!m.receivedAt;
      if (received) {
        const tallyDay = link.tickedAt ? pragueDate(link.tickedAt) : "";
        // The typed "Received in warehouse" date the tick replaced comes back (free time starts there again).
        const previous = [...m.events].reverse().find((e) => e.kind === "tallyReceived")?.previous ?? "";
        const owed = m.shipmentId ? await shipmentOutboxRepository.cancelForStamps(tx, m.id, companyId, [TALLY_STAMP]) : [];
        const inFlight = (r: (typeof owed)[number]) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > Date.now();
        if (owed.some((r) => (r.status === "pending" && !inFlight(r)) || r.status === "failed")) {
          events.push({ kind: "shipmentUpdateCancelled", label: "Shipment update cancelled — the tally was voided", at, by, detail: "warehouse received date" });
        }
        // The day this tally wrote to the shipment is taken back by the gate itself (Test Council S3-04, voidTakeBack);
        // one on its way at this moment is taken back when it lands (shipmentOutbox.service).
        // The typed day it gives back (the CASE below), when that day is the shipment's too: it stays there (WHC-2477).
        const typedDay = typedReceivedDay({ visit: m.visit, loadInDate: m.loadInDate === tallyDay ? previous : m.loadInDate });
        const day = await voidedDayOnShipment(tx, m, owed, { userId, role }, "received", "this tally", at, by, typedDay);
        events.push(...day.events);
        notice = day.notice;
        if (day.takesBack) takesBackFor = m.id;
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          {
            receivedAt: null,
            loadInDate: sql`CASE WHEN ${t.loadInDate} = ${tallyDay} THEN ${previous} ELSE ${t.loadInDate} END`,
            status: sql`CASE WHEN ${t.status} = 'In Warehouse' AND ${t.gateIn} IS NULL AND ${t.expDraft} IS NULL AND ${t.expReceipt} IS NULL THEN 'Expected' ELSE ${t.status} END`,
            updatedBy: by,
          },
          events,
          sql`${t.impRelease} IS NULL`,
          tx,
        );
        if (!row) throw APIError.aborted("The position changed meanwhile — reload and try again");
      } else {
        await gateMovementRepository.appendEvents(m.id, companyId, events, tx);
      }
      await containerPositionRepository.update(tx, link.id, companyId, {
        tallyOutcome: "",
        tallyPieces: null,
        tallyCondition: "",
        tallyLocation: "",
        tallyNote: "",
        tallyReason: "",
        tickedAt: null,
        tickedBy: "",
        clientRequestId: null,
      });
      // A voided short / not arrived takes back the Short exception that tally opened.
      // Only that one: a Damaged hold recorded at the tally and a second count's dispute stay for whoever decides them (Test Council S3-07).
      if (link.tallyOutcome !== "received") await resolveTallyExceptionsInTx(tx, m.id, companyId, by, { container: c.number, tickedAt: link.tickedAt }, `Tally voided: ${why}`);
      // A voided tick-off voids the stock line (and bonded entry); a new tick opens the same rows.
      await syncStockForMovement(tx, companyId, m.id, { by, why: `${COUNT_VOIDED.tally}: ${why}`, countVoided: received });
      await this.log(tx, c, companyId, [{ kind: "tallyVoided", label: `Tally voided: ${ref(m)}`, at, by, detail: `${why} · was ${was}` }]);
    });
    // The day goes back at once; what fails is retried by the outbox and shown on the record.
    if (takesBackFor) await deliverDue(takesBackFor).catch(() => undefined);
    return { container: await this.detail(id, companyId), notice };
  }

  // Voids a container stamp (manager, with reason); later steps go first. Voiding the export
  // gate-out brings the positions that left with it back into the warehouse (In Warehouse, the
  // clock runs again) and cancels what it still owed their shipments; shipments already updated
  // are NOT changed back (logged). Houses taken out of the plan at the gate-out stay out.
  async voidStamp(id: string, companyId: string, userId: string, role: string, kind: ContainerStampKind, reason: string) {
    if (!isManager(role)) throw APIError.permissionDenied(MANAGERS_ONLY);
    if (!CONTAINER_STAMP_KINDS.includes(kind)) throw APIError.invalidArgument(`Unknown container stamp "${kind}"`);
    const why = needReason(reason, "void a stamp");
    const by = await userName(userId);
    let notice = "";
    // The shipments whose released day this void takes back (Test Council S3-04).
    const takesBack = new Set<string>();
    await db.transaction(async (tx) => {
      const c = await this.lockContainer(tx, id, companyId);
      const col = STAMP_COLUMN[kind];
      const value = c[col];
      if (!value) throw APIError.failedPrecondition(`${STAMP_LABEL[kind]} is not stamped`);
      const links = await containerPositionRepository.listForContainers([id], companyId, tx);
      if (kind !== "gateOut" && c.gateOutAt) throw APIError.failedPrecondition("Void the container gate-out first");
      if (kind === "gateIn") {
        if (c.closedAt) throw APIError.failedPrecondition("Void the close first");
        if (c.strippingStartedAt) throw APIError.failedPrecondition("Void the start of stripping first");
        if (links.some((l) => l.stuffedAt)) throw APIError.failedPrecondition("Un-stuff the houses first");
      }
      if (kind === "strippingStart" && links.some((l) => l.tallyOutcome)) throw APIError.failedPrecondition("Void the tallies first");
      // Back in the warehouse, the box is live again: refused while another live container holds its number
      // (made once this one had gated out) - one box, one warehouse container (Owl Council 2, T14). The number's
      // lock is taken after the container's, as a save of the register form takes them.
      if (kind === "gateOut") {
        const other = await containerRepository.otherWithNumber(tx, companyId, normalizeContainerNumber(c.number), c.id);
        if (other) throw APIError.failedPrecondition(`Container ${other.number} is in the warehouse again as another container — gate that one out or delete it before this gate-out is voided`);
      }
      const at = new Date().toISOString();
      const stampedBy = [...c.events].reverse().find((e) => e.kind === kind)?.by || "—";
      const events: GateEvent[] = [{ kind: "stampVoided", label: `${STAMP_LABEL[kind]} voided`, at, by, detail: `${why} · was ${pragueDate(value)} ${pragueHhmm(value)} by ${stampedBy}` }];
      const set: Record<string, unknown> = { [col]: null, updatedBy: by };
      if (kind === "gateIn") set.gatedIn = sql`CASE WHEN ${ct.gatedIn} = ${pragueDate(value)} THEN '' ELSE ${ct.gatedIn} END`;
      if (kind === "gateOut") set.gatedOut = sql`CASE WHEN ${ct.gatedOut} = ${pragueDate(value)} THEN '' ELSE ${ct.gatedOut} END`;
      if (kind === "close") {
        set.closedBy = "";
        // The seal goes with the close that put it on, unless another was typed since.
        const closing = [...c.events].reverse().find((e) => e.kind === kind);
        if (closing?.previous !== undefined && closing.label === `${STAMP_LABEL.close} — seal ${c.seal}`) set.seal = closing.previous;
      }
      if (kind === "gateOut" && containerKind(c.direction) === "export") {
        // The positions that left with this gate-out (same container, same time).
        const left = await this.leftWith(tx, c, companyId);
        let takenBack = false;
        for (const m of left) {
          const owed = m.shipmentId ? await shipmentOutboxRepository.cancelForStamps(tx, m.id, companyId, [CONTAINER_GATE_OUT_STAMP]) : [];
          const inFlight = (r: (typeof owed)[number]) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > Date.now();
          const mEvents: GateEvent[] = [{ kind: "leftInContainerVoided", label: `Back in the warehouse — gate-out of container ${c.number} voided`, at, by, detail: why }];
          if (owed.some((r) => (r.status === "pending" && !inFlight(r)) || r.status === "failed")) {
            mEvents.push({ kind: "shipmentUpdateCancelled", label: "Shipment update cancelled — the container gate-out was voided", at, by, detail: "warehouse released date" });
          }
          // The day this gate-out wrote to the shipment is taken back by the gate itself (Test Council S3-04,
          // voidTakeBack); one on its way at this moment is taken back when it lands (shipmentOutbox.service).
          const day = await voidedDayOnShipment(tx, m, owed, { userId, role }, "released", "the container gate-out", at, by);
          mEvents.push(...day.events);
          if (day.takesBack) takesBack.add(m.shipmentId!);
          if (day.events.length) takenBack = true;
          const row = await gateMovementRepository.conditionalUpdate(
            m.id,
            companyId,
            { leftAt: null, leftContainerId: null, status: sql`CASE WHEN ${t.status} = 'Released' AND ${t.impRelease} IS NULL THEN 'In Warehouse' ELSE ${t.status} END` },
            mEvents,
            sql`${t.leftContainerId} = ${c.id}`,
            tx,
          );
          if (!row) throw APIError.aborted("A position changed meanwhile — reload and try again");
          // Back in the warehouse: the stock line (and bonded entry) open again.
          await syncStockForMovement(tx, companyId, m.id, { by, why: `gate-out of container ${c.number} voided: ${why}` });
        }
        if (takenBack) {
          notice = "The warehouse released date this gate-out set on the houses' shipments is taken back by the gate — nothing to correct in Shipments.";
          events.push({ kind: "shipmentDayTakeBack", label: "Shipments' warehouse released date is taken back", at, by, detail: "the released dates this gate-out sent are emptied on the shipments, unless a shipment holds another day by now" });
        }
      }
      const columnSql = { gateIn: ct.gateInAt, strippingStart: ct.strippingStartedAt, close: ct.closedAt, gateOut: ct.gateOutAt }[kind];
      const row = await containerRepository.conditionalUpdate(tx, id, companyId, set, events, sql`date_trunc('milliseconds', ${columnSql}) = ${value.toISOString()}::timestamptz`);
      if (!row) throw APIError.aborted("The container changed meanwhile — reload and try again");
    });
    // The days go back at once; what fails is retried by the outbox and shown on the records.
    if (takesBack.size) await deliverDue({ shipmentIds: [...takesBack] }).catch(() => undefined);
    // The seal of a voided close comes off its Master Job, as the close put it there: said either way.
    if (kind === "close") {
      const { done, problem } = await this.takeSealOff(id, companyId, userId);
      notice = problem || done;
    }
    return { container: await this.detail(id, companyId), notice };
  }

  // Live positions that left in this container at its gate-out, locked (after the container).
  private async leftWith(tx: Tx, c: WarehouseContainerRecord, companyId: string) {
    const rows = await tx
      .select({ id: t.id })
      .from(t)
      .where(sql`${t.companyId} = ${companyId} AND ${t.leftContainerId} = ${c.id} AND ${t.deletedAt} IS NULL`);
    return gateMovementRepository.lockLive(
      tx,
      rows.map((r) => r.id),
      companyId,
    );
  }

  // ---------- register form ----------

  // A plate entered after the export container went out goes to the shipments of the positions
  // that left in it (as a plate after a WH release does). In the register form's transaction,
  // which has locked the container (`c`, as stored before the save) first; answers the shipments
  // owed an update, for the caller to deliver once the transaction is committed.
  async plateChangedInTx(tx: Tx, c: WarehouseContainerRecord, plate: string, companyId: string, userId: string, role: string): Promise<string[]> {
    const p = plate.trim();
    if (!p || p === c.plate || !c.gateOutAt || containerKind(c.direction) !== "export") return [];
    const shipmentIds = new Set<string>();
    const owed: NewShipmentOutboxRecord[] = [];
    for (const m of await this.leftWith(tx, c, companyId)) {
      if (!m.shipmentId) continue;
      owed.push(outboxRow(m, "plate", CONTAINER_GATE_OUT_STAMP, { plateNumber: p }, userId, role));
      shipmentIds.add(m.shipmentId);
    }
    await shipmentOutboxRepository.enqueue(tx, owed);
    return [...shipmentIds];
  }

  // Why the container may not be deleted, or null: nothing stuffed or tallied, no stamp. Read from
  // the locked container and its houses read in the same transaction, so a stamp or a tally made
  // at the same moment is either seen here or waits for the delete (and then finds no container).
  deleteBlocked(c: WarehouseContainerRecord, links: ContainerPositionRecord[]): string | null {
    if (c.gateInAt || c.gateOutAt || c.closedAt || c.strippingStartedAt) return "The container has stamps — a manager can void them first";
    if (links.some((l) => l.stuffedAt || l.tallyOutcome)) return "Houses of this container are stuffed or tallied";
    return null;
  }
}

export const containerService = new ContainerService();
