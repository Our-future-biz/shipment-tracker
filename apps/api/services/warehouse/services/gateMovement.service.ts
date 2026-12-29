import { randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { hash, verify } from "@node-rs/argon2";
import { sql, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementRepository, hasStamp, hasStampSql, overrideClearedWithLine, type GateMovementRow } from "../repositories/gateMovement.repository";
import { containerRepository, dockSlotRepository } from "../repositories/warehouseRecords.repository";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { gateMovementTable, type GateChecklist, type GateEvent, type GateMovementRecord, type GateOverrideRequest, type GateReleaseLine, type GateSubPosition, type GateSurvey, type GateSurveyLine, type GateTransportLeg, type NewGateMovementRecord } from "../schemas/gateMovement.schema";
import type { NewShipmentOutboxRecord, ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import type { WarehouseExceptionRecord } from "../schemas/warehouseException.schema";
import { cargoLeg, DOMESTIC, isDomestic, releasePlate, visitOfHandling } from "./direction";
import { nextWalkInRef, WALK_IN_DIRECTIONS, WALK_IN_STATUS, walkInDirection, walkInNote, walkInRefPrefix, type WalkInDirection } from "./walkIn";
import type { Tx } from "../repositories/warehouseSection.repository";
import type { GateDockSlot, GateExceptionItem, GateMovementInput, GateMovementItem, GatePickupInfo, GateReweighItem, GateSurveyInput } from "../interfaces/gate.interfaces";
import { EXCEPTION_GATE, exceptionHold, noOpenExceptionSql } from "./osd";
import { CANCELLED_FROM_SHIPMENT, CANCELLED_GATE, cancelledHold, JOB_CANCELLED } from "./cancelledJob";
import { DEFAULT_FREE_DAYS, isIsoDate, movementStorage, pragueDate, pragueDayStart, storageNote, type StorageInfo } from "./storage";
import { reopenStorageLine } from "./storageSettled.service";
import { isStorageGrewNote, STORAGE_SETTLED_GATE } from "./storageSettled";
import { remeasureTotals, type RemeasureTotals } from "./remeasure";
import { warehouseSectionTable } from "../schemas/warehouseSection.schema";
import { CUSTOMS_CLEARED, CUSTOMS_FROM_SHIPMENT, CUSTOMS_STATUSES, customsLine, setCustomsLineSql } from "./customs";
import { deliverDue, shipmentUpdateState } from "./shipmentOutbox.service";
import { voidedDayOnShipment } from "./voidTakeBack.service";
import { DAY_STAMPS, relinkedDay, relinkedFrom, relinkedPlate, stampDayRow, stampDaysOnRelink, stampOf, typedDayOnSave, typedDayRow, typedReceivedDay } from "./voidTakeBack";
import { dueForListFollow, FOLLOW_ALL_HELD_LIST, FOLLOW_LIST_LIMIT, FOLLOW_ON_GET_MS, FOLLOW_ON_LIST_MS, followAll, followCustoms, type FollowAllResult } from "./shipmentFollow.service";
import { userName } from "./users";
import {
  gateOverrideEvent,
  gateReleasePass,
  gateReleaseVerdict,
  giveBackPass,
  overrideOutboxPayload,
  passBackPayload,
  paymentUncheckedEvent,
  releasedInShipments,
  releasedInShipmentsEvent,
  uncheckedOutboxPayload,
  type GateReleaseOverride,
  type ReleasedInShipments,
  type UncheckedCause,
} from "./releasePayment";
import { OLD_WALK_IN_OWNER, ownerFromRequest } from "./shipmentOwner";
import { gateEditedEvent, gateEditedKeys } from "./shipmentCopy";
import { companyUsers } from "../../../lib/companyUsers";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { shipmentReader } from "./shipmentReader";
import { comparesShipmentProcedure } from "./shipmentProcedure";
import { pickupPinKey } from "./pinKey";
import { inputMessage } from "./inputError";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { isUuid } from "../../../lib/uuid";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import { receivedDateRefusal } from "../../../lib/warehouseReceivedRule";
import { acceptRecordedAt, checkRequestId, latest, offlineDetail, pragueHhmm, type StampOutcome, type SurveyOutcome } from "./offline";
import { assertMaxChars } from "../../../lib/textLength";
import { dockSlotsOf } from "./dockSlots";
import { deliverGateEvents, enqueueGateEvents } from "./gateEvents.service";
import { arrivesOnPickupRun, gateInIsArrival, gateInLabel, stampDeparts } from "./gateEvents";
import { fromTrip, protectTripLegs, tripFiguresOf } from "./tripSource";
import {
  ARRIVAL_MRN_REUSED,
  arrivalMrnReused,
  cleanMrn,
  customsChangeRefusal,
  customsHolds,
  CUSTOMS_GATE,
  HELD_BY_CUSTOMS,
  linkCarriesTypedRefusal,
  linkedCreateCustomsRefusal,
  MRN_BLANKS,
  MRN_FORMAT_SQL,
  mrnFormatRefusal,
  NO_MRN_MODES,
  releaseGatesFor,
  reusedMrnRefusal,
  MRN_FROM_SHIPMENT,
  MRN_FROM_SHIPMENT_LIKE,
  transitPassesCustoms,
  TRANSIT_MODES,
  type OverrideEvent,
  type TransitInputs,
} from "./overrideCustoms";
import { pickupCollection, pickupWaitingFor, withPayment, type PickupPayment } from "./pickupReady";
import { pickupPayment } from "./pickupPayment.service";
import { dangerousChange, dangerousNoticePayload, dangerousToTell, DG_NOTICE_STAMP, unNumberTold } from "./gateDangerous";
import { announcedPlates, notedPlates, handoverOf, handoverRefusal, handoverWords, liveOverrideRequest, overrideClearedByLine, overrideStep, TWO_PERSON_LINES, twoPersonLinesOf, type HandoverInput } from "./releaseProof";
import { checkChangeProblem, legChangeProblem, mergeLegChange, TRIP_LEG_READ_ONLY, type GateCheckChange, type GateLegChange } from "./gateLegChange";
import { reweighRepository } from "../repositories/reweigh.repository";
import type { WarehouseReweighRecord } from "../schemas/warehouseReweigh.schema";
import { mayReweigh, needsReweigh, REWEIGH_FIRST, reweighOkSql } from "./reweigh";
import { positionLifecycle } from "./lifecycle";
import { countedText, exportReceiptFacts, exportReceiptShort, NOT_ARRIVED_NO_RELEASE, notArrived, RECEIPT_SHORT_NOTE, RECEIPT_FIRST, RECEIPT_STAMP, receiptDateMoveRefusal, TYPED_DAY_STAMP, receiptMissing, receiptSuggestions, suggestionsNotice, tallyFirst, tallyMissing, type ReceiptFacts } from "./positionReceipt";
import { correctionNeeded } from "./correction";
import { checkEditEvents, customsEditEvents, legEditEvents } from "./gateEditEvents";
import { BL_FROM_SHIPMENT, BL_GATE, blPendingNote, blFollowsShipment, ownerChangeEvent, ownerChangeRefusal, setBlLineSql } from "./releaseLines";
import { evidenceLocked, evidenceLockRefusal, positionSurveyOf, SURVEY_REPLACED_EVENT } from "./evidenceLock";
import {
  backToPendingLabel,
  isSettlementNote,
  isSettledGate,
  isWaiverNote,
  settlementLabel,
  settlementNote,
  settlementOf,
  waiverEvent,
  waiverTakeBackDenied,
  waivedStanding,
  waiverTakenBackDetail,
  typedReferenceRefusal,
  storageLineShortRefusal,
  otherRecordLineRefusal,
  WAIVER_EVENT,
  type SettledTickEvent,
  type Settlement,
  type SettlementInput,
} from "./lineSettlement";
import { jobSellingLineCount, pickedSellingLine } from "./settledLine";
import { chargeRef, storageDaysCovered } from "./chargesToBill";

/** A waiver stands on this line of the record: made since a person last set the line back to Pending (an amount of 0 counts). */
const waivedOnLine = (events: readonly GateEvent[], gate: string): boolean => {
  let stands = false;
  for (const e of events as readonly (GateEvent & { gate?: string })[]) {
    if (e.kind === "releaseGate" && e.label === backToPendingLabel(gate)) stands = false;
    else if (e.kind === WAIVER_EVENT && e.gate === gate) stands = true;
  }
  return stands;
};
import { syncStockForMovement, syncStockForMovements } from "./warehouseStockSync";
import { stuffedBlocksGateOut, houseBlocksRelease, houseContexts, houseReleaseOkSql, isExportContainer, lockHouse, looseReceivedOkSql, positionContainer, releaseHousesForArchive, tallyRequired, type HouseCtx } from "./houses";
import {
  isLinkedOutbound,
  linkedOutboundCond,
  linkedToShipmentCond,
  newPickupPin,
  PICKUP_PIN_GATE,
  pickupLineOkSql,
  pickupPinLine,
  hashPickupPin,
  hasPickupPin,
  pickupPinMatches,
  pinMadeMeanwhile,
  readPickup,
  setPickupLineSql,
  type PickupData,
} from "./pickupPin";

export const MAX_PIN_TRIES = 3;

// Every check starts pending; the gate clicks each one to done, problem or n/a.
export const DEFAULT_CHECKLIST: GateChecklist = { ht: "a", photos: "a", measure: "a", vgm: "a", seal: "a", dg: "a" };

const isFcl = (operationType: string) => /^FCL|Container yard/.test(operationType);

// Domestic cargo (Trucking's LTL through our hub): see direction.ts. Never "needs attention" for a
// missing MRN - only when it is in and cannot be released (needsAttention).
export { DOMESTIC, isDomestic, visitOfHandling } from "./direction";

export { CUSTOMS_CLEARED, CUSTOMS_MODES, CUSTOMS_STATUSES } from "./customs";
export const MAX_SUB_POSITIONS = 10;
export const MAX_FREE_DAYS = 365;
// Labels in one print of one movement (one per piece at most).
export const MAX_LABEL_COPIES = 500;
const LEGS: GateTransportLeg["leg"][] = ["IN", "OUT", "CFS"];

const numOrNull = (v: unknown) => (typeof v === "number" && isFinite(v) ? Math.max(0, v) : null);

// Each container is surveyed once on receipt and once on release; the two passes are kept
// apart. Surveys stored with the old "Both" phase count as the receipt pass.
export const SURVEY_PHASES = ["Receipt — survey on gate in", "Release — survey on gate out"];
export const surveyPhaseKey = (phase: string): "receipt" | "release" => (/^Release/.test(phase) ? "release" : "receipt");

const blankLine = (): GateSurveyLine => ({ qty: null, outerPacking: "", visual: [], inner: [] });

// Surveys stored before survey lines existed kept one packing / condition set on the record.
type StoredSurvey = GateSurvey & { outerPacking?: string; visual?: string[]; inner?: string[] };
export const normalizeSurvey = (s: StoredSurvey): GateSurvey => {
  const lines = Array.isArray(s.lines)
    ? s.lines
    : [{ qty: null, outerPacking: s.outerPacking ?? "", visual: s.visual ?? [], inner: s.inner ?? [] }];
  return {
    container: s.container,
    phase: s.phase,
    damaged: s.damaged,
    lost: s.lost,
    lines: (lines.length ? lines : [blankLine()]).map((l) => ({
      qty: numOrNull(l.qty),
      outerPacking: l.outerPacking ?? "",
      visual: l.visual ?? [],
      inner: l.inner ?? [],
    })),
    driverNote: s.driverNote,
    warehouseNote: s.warehouseNote,
    surveyedAt: s.surveyedAt,
    surveyedBy: s.surveyedBy,
  };
};

// Drops stored before the width / length / height columns had free-text dimensions.
export const normalizeDrop = (p: Partial<GateSubPosition>): GateSubPosition => ({
  etw: /^\d{4}-\d{2}-\d{2}$/.test(p.etw ?? "") ? p.etw! : "",
  qty: numOrNull(p.qty),
  packing: p.packing ?? "",
  width: numOrNull(p.width),
  length: numOrNull(p.length),
  height: numOrNull(p.height),
  description: p.description ?? "",
  weight: numOrNull(p.weight),
  measure: numOrNull(p.measure),
  totalGross: numOrNull(p.totalGross),
  plate: p.plate ?? "",
  driver: p.driver ?? "",
  transport: p.transport ?? "",
  vgm: !!p.vgm,
  vgmDate: p.vgm ? (p.vgmDate ?? "") : "",
  storageDays: numOrNull(p.storageDays),
});

// Always the three legs in order, whatever was stored.
export const normalizeLegs = (legs: GateTransportLeg[] | null | undefined): GateTransportLeg[] =>
  LEGS.map((leg) => ({ leg, company: "", plate: "", driver: "", phone: "", gateTime: "", ...(legs ?? []).find((l) => l.leg === leg) }));

// Release-gate set by operation type, as on the warehouse position (LCL vs FCL).
// The Customs line follows the customs status: cargo is blocked by customs until cleared.
// Outbound cargo of a position linked to a shipment also waits for the pick-up PIN
// (`pickupPin`): that line is set only by the PIN check at the gate.
// `linked`: the record is linked to a shipment. Apart from `pickupPin`, because a rebuild of the gates (a new
// direction, a new operation type) keeps the stored Pick-up PIN line itself, yet its new B/L line still follows
// the shipment.
export function defaultReleaseGates(
  handling: string,
  operationType: string,
  customsStatus: string,
  opts: { pickupPin?: boolean; linked?: boolean } = {},
): GateReleaseLine[] {
  const pickupPin = opts.pickupPin ?? false;
  const gates = baseReleaseGates(handling, operationType, customsStatus, opts.linked ?? pickupPin);
  return pickupPin && !isDomestic(handling) ? [...gates, pickupPinLine()] : gates;
}

// `linked`: a record linked to a shipment. An import one's B/L line follows the shipment (blFollowsShipment), so
// it is born with the shipment's note (blPendingNote): a waiting line is not rewritten by the follow (blLineDiffers).
function baseReleaseGates(handling: string, operationType: string, customsStatus: string, linked = false): GateReleaseLine[] {
  // Domestic: nothing customs-related (no Customs, B/L, MRN or VGM line); the exceptions hold is
  // added by the exceptions themselves, as for every position.
  if (isDomestic(handling)) {
    return [
      { g: "Charges", s: "OK", note: "nothing disputed" },
      { g: "Storage settled", s: "OK", note: "within free time" },
    ];
  }
  if (!isFcl(operationType)) {
    return [
      { g: "B/L / release order", s: handling === "Import" ? "Pending" : "OK", note: handling === "Import" ? blPendingNote(linked) : "export — n/a" },
      customsLine(customsStatus),
      { g: "Charges", s: "OK", note: "nothing disputed" },
      { g: "Storage settled", s: "OK", note: "within free time" },
    ];
  }
  return [
    { g: handling === "Import" ? "Delivery order + PIN from carrier" : "Booking confirmation", s: "Pending", note: "—" },
    customsLine(customsStatus),
    { g: "Charges", s: "OK", note: "—" },
    { g: handling === "Export" ? "VGM submitted" : "Storage settled", s: "Pending", note: "—" },
    { g: "Interchange signed", s: "Pending", note: `gate ${handling === "Import" ? "out" : "in"} pass` },
    { g: "Empty return planned", s: "Pending", note: "depot slot + receipt stops the detention clock" },
  ];
}

// The release tick is a view of the release gates, never set by hand; the empty-return
// line does not hold cargo release. A refusal disarms, a supervisor override (with reason)
// arms. An open damage / short / over exception holds the cargo until resolved, unless a
// supervisor overrides (the override wins, as for every other release line) - except Customs:
// an override never clears the Customs line (owner's answer Q18 (b), 20 Nov 2026; overrideCustoms).
// Outbound transit cargo (T1) with its departure MRN recorded passes the Customs line, override or
// not (mock council C1 / R27); cleared outbound cargo with no release MRN does not (Owl Council 2,
// C1 / C3: releaseGatesFor).
// The old hand-set release status is no longer read (migration 0013 cleared it).
export function isArmed(m: Pick<GateMovementRow, "status" | "overridden" | "releaseGates"> & { pickupShipmentId?: string | null } & TransitInputs): boolean {
  if (m.status === "Refused") return false;
  const gates = releaseGatesFor(m, m.releaseGates);
  if (m.overridden) return !customsHolds(gates);
  if (exceptionHold(gates)) return false;
  // Cargo of a shipment released against its pick-up PIN needs the PIN line OK, even if the line is gone.
  if (m.pickupShipmentId && !gates.some((x) => x.g === PICKUP_PIN_GATE && x.s === "OK")) return false;
  return !gates.some((x) => x.s !== "OK" && !/empty return/i.test(x.g));
}

/** Why the release box is not armed: the lines still open, by name, and what can be done about them. */
function notArmed(m: Parameters<typeof isArmed>[0]): string {
  const gates = releaseGatesFor(m, m.releaseGates);
  const open = gates.filter((x) => x.s !== "OK" && !/empty return/i.test(x.g)).map((x) => x.g);
  const lines = open.length ? `: still open ${open.join(", ")}` : "";
  // An override never clears Customs: sending someone to it would be a dead end.
  const way = customsHolds(gates) ? "Customs must clear the cargo first; a supervisor override does not clear Customs." : "Use supervisor override only with reason.";
  return `Release box NOT armed${lines} — gate must refuse. ${way}`;
}

// Need attention = outgoing cargo (výdej) that cannot be released yet, or outgoing cargo
// still under customs (not cleared) with no MRN recorded; and Domestic cargo that is in and
// cannot be released. Incoming cargo and cleared cargo
// never need an MRN here, and cargo already released or gone out no longer needs attention.
export function needsAttention(
  m: Pick<GateMovementRow, "visit" | "mrn" | "customsStatus" | "status" | "overridden" | "releaseGates" | "impRelease" | "gateOut"> & { handling?: string; gateIn?: Date | string | null } & TransitInputs,
): boolean {
  // Domestic cargo has no customs and is always příjem (its gate-in is the receipt, its WH release lets
  // it go): cargo that is in and cannot be released counts. Asked before the výdej test, which it never passes.
  if (isDomestic(m.handling)) return !m.impRelease && !m.gateOut && !!m.gateIn && !isArmed(m);
  if (m.visit !== "výdej" || m.impRelease || m.gateOut) return false;
  const noMrn = !m.mrn.trim() || m.mrn === "—";
  // Cargo leaving under its onward transit document has its Customs line passed: it waits for no arrival MRN
  // (Test Council S3-10: such a T1 house was flagged for good).
  return !isArmed(m) || (m.customsStatus !== CUSTOMS_CLEARED && noMrn && !transitPassesCustoms(m));
}

/** The status a typed "Received in warehouse" day leaves: set, as the receipt; cleared, as a voided receipt. */
const typedDayStatusSql = (set: boolean) =>
  set
    ? sql`CASE WHEN ${t.status} = 'Expected' THEN 'In Warehouse' ELSE ${t.status} END`
    : sql`CASE WHEN ${t.status} = 'In Warehouse' AND ${t.receivedAt} IS NULL AND ${t.gateIn} IS NULL AND ${t.expDraft} IS NULL AND ${t.expReceipt} IS NULL THEN 'Expected' ELSE ${t.status} END`;

/** The archive reason of a record deleted before any gate stamp ("" read as "Deleted before archiving existed"). */
export const DELETED_NO_STAMPS = "Deleted (no gate stamps)";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

// The next WALKIN-YYMMDD-NNN of the company, in the creating transaction: a per-company lock keeps two
// walk-ins of the same minute apart; archived records keep their refs, so they are counted too.
async function allocateWalkInRef(tx: Tx, companyId: string, at: Date): Promise<string> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`walkin_ref:${companyId}`}))`);
  const prefix = walkInRefPrefix(at);
  const taken = await tx
    .select({ ref: t.gateRef })
    .from(t)
    .where(sql`${t.companyId} = ${companyId} AND ${t.gateRef} LIKE ${`${prefix}%`}`);
  return nextWalkInRef(prefix, taken.map((r) => r.ref));
}

type ContainerRef = { id: string; number: string; equipment: string };

export const reweighItem = (r: WarehouseReweighRecord): GateReweighItem => ({
  id: r.id,
  movementId: r.movementId,
  weighedKg: r.weighedKg,
  declaredKg: r.declaredKg,
  declaredSource: r.declaredSource,
  variancePct: r.variancePct,
  flagged: r.flagged,
  weighedBy: r.weighedBy,
  weighedAt: r.weighedAt.toISOString(),
  fileIds: Array.isArray(r.fileIds) ? r.fileIds : [],
  note: r.note,
  createdAt: r.createdAt.toISOString(),
});

/** The container house and re-weighings of a record, read with it. */
export interface MovementExtras {
  house?: HouseCtx | null;
  /** Latest first. */
  reweighs?: WarehouseReweighRecord[];
  /** The release's prepayment stop as a plain user would meet it (Test Council S5-01); asked for one record, never for a list. */
  payment?: PickupPayment | null;
  /** A list item: the driver's signature picture is left out (S5-18) - it is read with the single record. */
  list?: boolean;
}

/** A Trucking trip is planned to take the cargo: the record's OUT leg, or a pick-up row, is the trip's (S5-02). */
const takenByTrip = (m: Pick<GateMovementRow, "transportLegs">, pickup?: PickupData): boolean =>
  (m.transportLegs ?? []).some((l) => l.leg === "OUT" && fromTrip(l)) || (pickup?.rows ?? []).some((r) => fromTrip(r));

// What the gate shows of the shipment's pick-up: status, tries and the haulier rows to compare
// with the truck. Never the PIN itself, so the check at the gate is a real check.
const pickupInfo = (p: PickupData): GatePickupInfo => ({
  pinSet: hasPickupPin(p),
  tries: p.pinTries,
  locked: hasPickupPin(p) && p.pinTries >= MAX_PIN_TRIES,
  pinCreatedAt: p.pinCreatedAt,
  pinCreatedBy: p.pinCreatedBy,
  rows: p.rows,
});

export const exceptionItem = (e: WarehouseExceptionRecord): GateExceptionItem => ({
  id: e.id,
  movementId: e.movementId,
  taskId: e.taskId ?? null,
  type: e.type,
  pieces: e.pieces,
  note: e.note,
  container: e.container,
  surveyPhase: e.surveyPhase,
  source: e.source,
  fileIds: Array.isArray(e.fileIds) ? e.fileIds : [],
  status: e.status,
  createdBy: e.createdBy,
  createdAt: e.createdAt.toISOString(),
  resolvedAt: iso(e.resolvedAt),
  resolvedBy: e.resolvedBy,
  resolutionNote: e.resolutionNote,
});

// The "Storage settled" line shows the storage clock in its note (display only: the stored
// gates keep their own note, and the line stays a manual tick).
const withStorageNote = (gates: GateMovementRow["releaseGates"], storage: StorageInfo) =>
  // A line settled by a person keeps what they said (invoiced on ... / waived ...), before the clock.
  // So does a line the clock set back because the days grew (review B-M4): "storage grew to 23 chargeable days —
  // 9 settled (invoiced: FV2026001)" stays in front, so what is already settled is seen where the rest is ticked.
  gates.map((g) => (g.g === "Storage settled" ? { ...g, note: isSettlementNote(g.note) || isStorageGrewNote(g.note) ? `${g.note} · ${storageNote(storage)}` : storageNote(storage) } : g));

// `pickup` is the shipment's pick-up section; it is read only for linked outbound rows, whose
// PIN state then comes from it instead of the gate row's own PIN. `outbox` are the record's
// shipment updates not delivered yet; `exceptions` its damage / short / over exceptions.
function toItem(
  m: GateMovementRow,
  containers: ContainerRef[] = [],
  pickup?: PickupData,
  outbox: ShipmentOutboxRecord[] = [],
  exceptions: WarehouseExceptionRecord[] = [],
  now = new Date(),
  dockSlots: GateDockSlot[] = [],
  extras: MovementExtras = {},
): GateMovementItem {
  const { pinHash, companyId: _companyId, deletedAt, releaseStatus: _releaseStatus, shipmentCheckedAt, receivedAt, leftAt, handover, overrideRequest, ...rest } = m;
  const pick = isLinkedOutbound(m) ? pickupInfo(pickup ?? readPickup(null)) : null;
  const liveRequest = liveOverrideRequest(overrideRequest, now);
  const storage = movementStorage(m, now);
  const house = extras.house ?? null;
  const reweighs = (extras.reweighs ?? []).map(reweighItem);
  const armed = isArmed(m);
  return {
    ...rest,
    receivedAt: iso(receivedAt),
    leftAt: iso(leftAt),
    leftContainerId: m.leftContainerId ?? null,
    lifecycle: positionLifecycle(
      m,
      armed,
      // An old one-position import container keeps the received date typed by hand.
      house && (isExportContainer(house.container) || tallyRequired(house))
        ? { stuffedAt: house.link.stuffedAt, tickedAt: house.link.tickedAt, tallyOutcome: house.link.tallyOutcome, containerGateInAt: house.container.gateInAt }
        : null,
    ),
    container: house ? positionContainer(house) : null,
    needsReweigh: needsReweigh(m),
    mayReweigh: mayReweigh(m),
    reweigh: reweighs[0] ?? null,
    reweighs,
    // As the release reads them: a transit Customs line passed by its MRN shows OK (mock council C1).
    releaseGates: withStorageNote(releaseGatesFor(m, m.releaseGates), storage),
    storage,
    exceptions: exceptions.map(exceptionItem),
    openExceptions: exceptions.filter((e) => e.status === "open").length,
    dockSlots,
    containers: containers.map((c) => ({ id: c.id, number: c.number, type: c.equipment })),
    transportLegs: normalizeLegs(m.transportLegs),
    tripFigures: tripFiguresOf(m.transportLegs),
    surveys: m.surveys.map(normalizeSurvey),
    subPositions: m.subPositions.map(normalizeDrop),
    positionRef: m.positionRef ?? "",
    shipmentId: m.shipmentId ?? null,
    hasPin: pick ? pick.pinSet : !!pinHash,
    pinTries: pick ? pick.tries : m.pinTries,
    pinLocked: pick ? pick.locked : m.pinTries >= MAX_PIN_TRIES,
    pickup: pick,
    armed,
    // With the money as the release would judge it, where it was asked (S5-01).
    pickupWaitingFor: withPayment(pickupWaitingFor({ ...m, tallyDue: tallyRequired(house) }), extras.payment ?? null),
    // Who collects (S5-02): said on the shipment's Pick-up section, or by a Trucking trip; null with no shipment to say it on.
    pickupCollection: m.shipmentId ? pickupCollection(pickup?.collection, takenByTrip(m, pickup)) : null,
    // The trucks announced for the pick-up, as the WH release will compare them (S5-Q2 (b)): the screens ask the
    // reason by this list, record by record (S5-17), not by a rule of their own.
    announcedPlates: announcedPlates(m, pickup?.rows ?? []),
    notedPlates: notedPlates(m, announcedPlates(m, pickup?.rows ?? [])),
    handover: handover ? { ...handover, signature: extras.list ? "" : handover.signature, signed: !!handover.signature } : null,
    // Only while it is live (S5-19): a request gone stale is no longer there to confirm - the next manager asks again.
    // `askedByMe` is the caller's: set for each answer by the module's guard (encore.service, services/readerView).
    overrideRequest: liveRequest ? { by: liveRequest.by, byUserId: liveRequest.byUserId, askedByMe: false, at: liveRequest.at, reason: liveRequest.reason, lines: liveRequest.lines } : null,
    needsAttention: needsAttention(m),
    gateIn: iso(m.gateIn),
    gateOut: iso(m.gateOut),
    impRelease: iso(m.impRelease),
    expDraft: iso(m.expDraft),
    expReceipt: iso(m.expReceipt),
    archivedAt: iso(deletedAt),
    shipmentCheckedAt: iso(shipmentCheckedAt),
    // The shipment's procedure as the gate last read it (mock test WHC-2420), from the row: no live call per read.
    shipmentCustomsMode: comparesShipmentProcedure(m) ? (m.shipmentCustomsMode ?? null) : null,
    shipmentUpdate: shipmentUpdateState(outbox),
    correctionNeeded: correctionNeeded(m.events),
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

// HH:MM in the warehouse's local time, for the human-readable log lines.
const hhmm = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" }).format(d);
// DD.MM.YYYY HH:mm in Prague time, as the app shows times elsewhere (user council W17: the
// override log had an ISO date).
const stampText = (d: Date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
};

// Fields the general update never writes: status and release follow the stamps, the release
// gates, Refuse and the supervisor override, each logged through its own endpoint. Dropped
// even if a client sends them (the request type no longer has them).
const NOT_EDITABLE = ["pickupShipmentId", "etaWarehouse", "status", "releaseGates", "releaseStatus", "overridden", "refusalLog", "overrideLog", "gateIn", "gateOut", "impRelease", "expDraft", "expReceipt", "events", "pinTries", "pinHash", "surveys"];

const t = gateMovementTable;
const DIRECTION_LOCKED = "Direction cannot change once a gate stamp is recorded";
const LEFT_NO_RELEASE = "The cargo has left in its container — there is nothing to release";
const LEFT_NO_MRN = "The cargo has left — its MRN is no longer asked for here";
// The release gates of a position whose direction changes (before any stamp): the defaults of the
// new handling, keeping the lines that follow something else — the "No open exceptions" hold of an
// open exception, the line of a cancelled job and the Pick-up PIN line (dropped or added right after, as the link says).
// Built on the stored gates in SQL, so an exception opened meanwhile keeps its hold. `linked`: the
// record is linked to a shipment after the save (its B/L line follows the shipment's note).
export const rebuiltGatesSql = (handling: string, operationType: string, customsStatus: string, linked: boolean) =>
  sql`${JSON.stringify(defaultReleaseGates(handling, operationType, customsStatus, { linked }))}::jsonb || COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(${t.releaseGates}) x
    WHERE x->>'g' IN (${EXCEPTION_GATE}, ${PICKUP_PIN_GATE}, ${CANCELLED_GATE})), '[]'::jsonb)`;
// Short waits (30 ms each) a PIN check makes for a try held by a parallel right PIN.
const PIN_BUSY_WAITS = 10;
const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;
const sameTime = (a: Date | null, b: Date) => !!a && a.getTime() === b.getTime();
// isArmed in SQL, so the release checks the gates as they are at the moment of the UPDATE
// (customs can change between loading the row and stamping it).
// Safety net: a linked outbound row is released only with its Pick-up PIN line OK, even if the
// line went missing from the gates (a supervisor override still clears it). An open damage /
// short / over exception holds the cargo unless a supervisor overrides. A Customs line not OK holds
// it even then (Q18 (b)) - unless it is outbound transit cargo (T1) with its departure MRN recorded,
// which leaves under its transit document (transitPassesCustoms; mock council C1 / R27). A Customs
// line that is OK holds outbound cargo all the same while no release MRN is recorded
// (clearedNeedsMrn; Owl Council 2, C3). MRNs are stored clean (cleanMrn), so the format is all SQL reads.
const departureMrnOkSql = sql`${t.departureMrn} ~ ${MRN_FORMAT_SQL}`;
const inList = (values: readonly string[]) => sql.join(values.map((x) => sql`${x}`), sql`, `);
// An MRN copied from the shipment's clearance is no onward transit document (Test Council S3-03): the twin of
// mrnCopiedFromShipment, read from who recorded it.
const mrnFromShipmentSql = sql`(btrim(${t.departureMrnBy}) = ${MRN_FROM_SHIPMENT} OR btrim(${t.departureMrnBy}) LIKE ${MRN_FROM_SHIPMENT_LIKE})`;
// The twin of arrivalMrnReused: a T1's departure MRN typed at the gate that is the number the goods arrived under.
// The arrival MRN of an older record may be stored with blanks or small letters, so it is cleaned here as cleanMrn does.
const mrnReusedSql = sql`(${t.customsMode} IN (${inList(TRANSIT_MODES)}) AND ${departureMrnOkSql} AND upper(translate(${t.mrn}, ${MRN_BLANKS}, '')) = ${t.departureMrn} AND NOT ${mrnFromShipmentSql})`;
const transitPassesSql = sql`(${t.visit} = 'výdej' AND ${t.customsMode} IN (${inList(TRANSIT_MODES)}) AND ${departureMrnOkSql} AND NOT ${mrnFromShipmentSql} AND NOT ${mrnReusedSql})`;
const clearedNeedsMrnSql = sql`(${t.visit} = 'výdej' AND ${t.customsMode} NOT IN (${inList(NO_MRN_MODES)}) AND (NOT ${departureMrnOkSql} OR ${mrnReusedSql}) AND EXISTS (
  SELECT 1 FROM jsonb_array_elements(${t.releaseGates}) x
  WHERE COALESCE(x->>'g', '') = 'Customs' AND COALESCE(x->>'s', '') = 'OK'))`;
/** Exported for the database tests only: the release's own check, the twin of isArmed. */
export const armedSql = sql`${t.status} <> 'Refused' AND NOT ${clearedNeedsMrnSql} AND (${transitPassesSql} OR NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(${t.releaseGates}) x
  WHERE COALESCE(x->>'g', '') = 'Customs' AND COALESCE(x->>'s', '') <> 'OK'))
  AND (${t.overridden} OR NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(${t.releaseGates}) x
  WHERE COALESCE(x->>'s', '') <> 'OK' AND COALESCE(x->>'g', '') !~* 'empty return'
    AND NOT (COALESCE(x->>'g', '') = 'Customs' AND ${transitPassesSql})))
  AND (${t.overridden} OR NOT ${linkedOutboundCond} OR ${pickupLineOkSql})
  AND (${t.overridden} OR ${t.pickupShipmentId} IS NULL OR ${pickupLineOkSql})
  AND (${t.overridden} OR ${noOpenExceptionSql})`;
/** A record whose cargo has left stays in the Gate Log's live list this many days after its last change (T4). */
export const LIVE_LIST_DAYS = 30;
/** A record still Expected, with no stamp at all and no ETA still to come, leaves the live list this many days after its last change (Test Council S3-14). */
export const NEVER_CAME_DAYS = 60;
const PICKUP_PIN_FROM_SHIPMENTS = "This movement uses the pick-up PIN from Shipments";

const MRN_FIELDS = [
  { key: "mrn", label: "MRN" },
  { key: "departureMrn", label: "Release / departure MRN" },
] as const;

/**
 * The MRNs a save sends, checked and made clean in place (Owl Council 2, C1): each has an MRN's
 * format or is empty. One sent back as it is stored is taken out of the save - so an older record's
 * number, typed before the check, is not refused when a client sends the record back whole.
 */
function checkedMrns(patch: { mrn?: string; departureMrn?: string }, stored: { mrn: string; departureMrn: string } | null): void {
  for (const { key, label } of MRN_FIELDS) {
    const sent = patch[key];
    if (sent === undefined) continue;
    if (stored && (sent === stored[key] || cleanMrn(sent) === cleanMrn(stored[key]))) {
      delete patch[key];
      continue;
    }
    const refusal = mrnFormatRefusal(label, sent);
    if (refusal) throw APIError.invalidArgument(refusal);
    patch[key] = cleanMrn(sent);
  }
}

/** A T1 record is not saved with its arrival MRN as the release / departure MRN, whichever field the save changes. `by`: who records a departure MRN sent now. */
function refuseReusedMrn(before: { visit: string; customsMode: string; mrn: string; departureMrn: string; departureMrnBy: string; handling: string }, patch: { visit?: string; customsMode?: string; mrn?: string; departureMrn?: string; handling?: string }, by: string): void {
  if (isDomestic(patch.handling ?? before.handling)) return;
  const refusal = reusedMrnRefusal(before, {
    visit: patch.visit ?? before.visit,
    customsMode: patch.customsMode ?? before.customsMode,
    mrn: patch.mrn ?? before.mrn,
    departureMrn: patch.departureMrn ?? before.departureMrn,
    departureMrnBy: patch.departureMrn !== undefined ? by : before.departureMrnBy,
  });
  if (refusal) throw APIError.invalidArgument(refusal);
}

function refuseCustomsChange(refusal: ReturnType<typeof customsChangeRefusal>): void {
  if (!refusal) return;
  throw "denied" in refusal ? APIError.permissionDenied(refusal.denied) : APIError.invalidArgument(refusal.refused);
}
/** The answer of a WH release whose shipment did not answer just before it (as the bulk release leaves such a record out). */
export const SHIPMENT_NOT_READ = "The shipment could not be read just now, so customs and the B/L were not checked again — try again in a moment";
/** What a manager's release of such a record needs: a reason, as an export box with a house not read does (containerSeam gateOutRefusal). */
const UNREAD_REASON_MIN = 3;
/** The WH release a manager let go though its shipment could not be read: said on the record's history, with the reason. */
export const SHIPMENT_NOT_READ_EVENT = "shipmentNotRead";
const NOT_RECEIVED_YET = "The cargo has not arrived yet — stamp the gate-in or the WH receipt before the WH release";
const isManagerRole = (role: string) => role === "manager" || role === "admin" || role === "superadmin";
// Free days above the default are storage given away: only a manager gives them (Council Outlay 5,
// decision 19). Setting the default or fewer, or clearing back to the default, is anyone's.
function assertFreeDaysAllowed(freeDays: number | null | undefined, role: string) {
  if (typeof freeDays === "number" && freeDays > DEFAULT_FREE_DAYS && !isManagerRole(role)) {
    throw APIError.permissionDenied(`Only a manager gives more than ${DEFAULT_FREE_DAYS} free days`);
  }
}
// "Received in warehouse" starts the storage clock of outbound cargo (lib/warehouseReceivedRule,
// the rule the shipment's own Warehouse Received field keeps too).
function assertReceivedDateAllowed(before: string | null | undefined, after: string | null | undefined, released: boolean, role: string, today: string) {
  const refusal = receivedDateRefusal(before, after, released, role, today);
  if (refusal) throw APIError.permissionDenied(refusal);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Outgoing cargo (výdej) leaves only through WH release, which stamps the gate-out too; a
// gate-out of its own would skip the release gates.
const OUT_NEEDS_RELEASE = "Outgoing cargo leaves through WH release (it stamps the gate-out too) — stamp WH release first";
const DOMESTIC_OUT_NEEDS_RELEASE = "Domestic cargo leaves through WH release (it stamps the gate-out too) — stamp WH release first";
// Domestic cargo: the gate-in is the receipt (owner decision 16 Oct 2026).
const DOMESTIC_NO_RECEIPT = "Domestic cargo has no draft receipt or receipt — its gate-in is the receipt";

/** What a stamp check reads besides the row: the container house and whether it is re-weighed. */
export interface StampContext {
  house?: HouseCtx | null;
  reweighed?: boolean;
}

// Why a stamp cannot be taken on the row as it is now; null when it can.
function stampBlocked(m: GateMovementRow, kind: StampKind, ctx: StampContext = {}): string | null {
  switch (kind) {
    case "gateIn":
      if (m.gateIn) return "Gate-in already stamped";
      // Loose import cargo: the pick-up truck waits for the receipt, as the web's steps show it (Q19).
      // A Trucking pick-up run bringing the cargo in on the IN leg is the cargo arriving: no wait.
      return receiptMissing(m, !!ctx.house) && !arrivesOnPickupRun(m) ? RECEIPT_FIRST : null;
    case "gateOut":
      if (m.gateOut) return "Gate-out already stamped";
      {
        const stuffed = stuffedBlocksGateOut(ctx.house);
        if (stuffed) return stuffed;
      }
      if (isDomestic(m.handling) && !m.impRelease) return DOMESTIC_OUT_NEEDS_RELEASE;
      return m.visit === "výdej" && !m.impRelease ? OUT_NEEDS_RELEASE : null;
    case "impRelease":
      if (m.impRelease) return "WH release already stamped";
      // Inbound cargo (příjem) is released only after it arrived.
      if (m.visit === "příjem" && !m.gateIn && !m.expReceipt && !m.receivedAt) return NOT_RECEIVED_YET;
      {
        const house = houseBlocksRelease(m, ctx.house);
        if (house) return house;
      }
      // Loose import cargo (no container) came by truck: its receipt receives it, not a tally (Q19).
      if (receiptMissing(m, !!ctx.house)) return RECEIPT_FIRST;
      // A consol box's house nobody built as one: its container number is no receipt (Owl Council 2, W1).
      if (tallyMissing(m, !!ctx.house)) return tallyFirst(m.containerNumber);
      if (!m.overridden && exceptionHold(m.releaseGates)) return "On hold — an open damage / short / over exception must be resolved before the WH release";
      if (!m.overridden && cancelledHold(m.releaseGates)) return JOB_CANCELLED;
      if (customsHolds(releaseGatesFor(m, m.releaseGates)) && arrivalMrnReused(m)) return ARRIVAL_MRN_REUSED;
      if (m.overridden && customsHolds(releaseGatesFor(m, m.releaseGates))) return HELD_BY_CUSTOMS;
      return isArmed(m) ? null : notArmed(m);
    case "expDraft":
      if (m.expDraft) return "Draft receipt already created";
      return isDomestic(m.handling) ? DOMESTIC_NO_RECEIPT : null;
    case "expReceipt":
      if (isDomestic(m.handling) && !m.expReceipt) return DOMESTIC_NO_RECEIPT;
      if (!m.expDraft) return "Create the draft receipt first";
      if (m.expReceipt) return "WH receipt already confirmed";
      return needsReweigh(m) && !ctx.reweighed ? REWEIGH_FIRST : null;
  }
}

const STAMP_LABEL: Record<StampKind, string> = {
  gateIn: "Gate-in",
  gateOut: "Gate-out",
  impRelease: "WH release",
  expDraft: "WH draft receipt",
  expReceipt: "WH receipt",
};
// The stamp's name on this record: an outbound gate-in is the pick-up truck coming in (gateInLabel).
const stampLabel = (m: Pick<GateMovementRow, "visit" | "transportLegs">, kind: StampKind) => (kind === "gateIn" ? gateInLabel(m) : STAMP_LABEL[kind]);

/** Floor mode (phones): the time the stamp was made on the phone and the id of the request. */
export interface StampOptions {
  recordedAt?: string;
  clientRequestId?: string;
  /** A manager's reason to WH-release a job on prepayment that is not paid (services/releasePayment). */
  paymentOverrideReason?: string;
  /** The WH receipt of inbound cargo: what was counted, its condition and where it was put (Owl Council 2, W5). */
  receipt?: { pieces?: number | null; condition?: string | null; location?: string | null };
  /**
   * Who takes the cargo at the WH release (Owl Council 2, C12): the driver, the plate, the last digits of the ID and the
   * signature. `requireHandover` makes it a must - the Gate Log and floor mode always ask it.
   */
  handover?: HandoverInput;
  requireHandover?: boolean;
  /**
   * The WH release of a linked record reads its shipment first, as the bulk release does (CU30-2194): customs taken
   * back a moment ago held nothing until the 5-minute follow. A shipment that cannot be read stops the release, unless
   * a manager gives the reason it goes on (`shipmentUnreadReason`), kept in the record's history.
   */
  freshShipment?: boolean;
  shipmentUnreadReason?: string;
  /** A survey save: the saving person's role, and a manager's reason to save over a pass of cargo that has left (services/evidenceLock). */
  role?: string;
  evidenceReason?: string;
}

/** What the prepayment stop decided of a WH release (services/releasePayment): both null for any other stamp. */
interface ReleaseDecision {
  /** The trucks announced for the pick-up, the WH release's plate is compared with (C12); [] for other stamps. */
  announced?: string[];
  /** The plates noted on the record by hand while none was announced (Review 5, M4); [] otherwise. */
  noted?: string[];
  /** Let through on unpaid prepayment, by a manager's reason or an approved request: recorded with the release. */
  paymentOverride: GateReleaseOverride | null;
  /** The job's Warehouse Released set in Shipments already (Y6): said on the record, and its day not sent. */
  released: ReleasedInShipments | null;
  /**
   * Let through while whether the job is paid could not be checked, and why (Invoicing not asked, the customer not on
   * prepayment, P17; the work not invoiced yet not checked, the Customer Database not answering, P10): said on the
   * record, and as "Prepayment not checked" on the shipment.
   */
  unchecked?: UncheckedCause | null;
  /** Let go by a manager though the shipment could not be read just before it, and why; "" otherwise. */
  unread?: string;
}

// A stamp request with an id that finds its stamp already there: the same request came before
// (its event carries the id — even if a manager voided the stamp since, it is not stamped again),
// or another clerk stamped first. Null when the column is still empty and the id is new.
function stampConflict(m: GateMovementRow, kind: StampKind, requestId: string): { outcome: StampOutcome; notice: string } | null {
  const mine = m.events.find((e) => e.requestId === requestId);
  if (mine) {
    return { outcome: "already_stamped", notice: `${stampLabel(m, kind)} was already sent from this phone (stamped ${pragueHhmm(new Date(mine.at))})` };
  }
  const value = m[kind];
  if (!value) return null;
  const evt = [...m.events].reverse().find((e) => e.kind === kind);
  const who = evt?.by ? ` by ${evt.by}` : "";
  return { outcome: "stamped_by_someone_else", notice: `${stampLabel(m, kind)} was already stamped ${pragueHhmm(value)}${who}` };
}

// The step a stamp made offline must not come before: a WH receipt after its draft, a gate-out
// after the arrival (gate-in, receipt) and the WH release.
function stampNotBefore(m: GateMovementRow, kind: StampKind): { notBefore: Date | null; after: string } {
  switch (kind) {
    case "expDraft":
      // An export arrival may set the gate-in itself; one stamped before stays first.
      return { notBefore: m.gateIn, after: "the gate-in" };
    case "expReceipt": {
      const notBefore = latest(m.gateIn, m.expDraft);
      const afterDraft = !!m.expDraft && notBefore?.getTime() === m.expDraft.getTime();
      return { notBefore, after: afterDraft ? "the draft receipt" : "the gate-in" };
    }
    case "gateOut":
      return { notBefore: latest(m.gateIn, m.expReceipt, m.impRelease), after: "the arrival / release" };
    default:
      return { notBefore: null, after: "" };
  }
}


// One shipment update owed by a stamp of `m`, sent later as `userId` with `role`.
function outboxRow(
  m: GateMovementRow,
  kind: NewShipmentOutboxRecord["kind"],
  stamp: StampKind,
  payload: Record<string, string>,
  userId: string,
  role: string,
): NewShipmentOutboxRecord {
  return { companyId: m.companyId, movementId: m.id, shipmentId: m.shipmentId!, kind, stamp, payload, actingUserId: userId, actingRole: role };
}

/** Rows by the movement they belong to. */
function groupByMovement<R extends { movementId: string | null }>(rows: R[]): Map<string, R[]> {
  const byMovement = new Map<string, R[]>();
  for (const row of rows) {
    if (!row.movementId) continue;
    const list = byMovement.get(row.movementId);
    if (list) list.push(row);
    else byMovement.set(row.movementId, [row]);
  }
  return byMovement;
}

class GateMovementService {
  // The Gate Log. `archived` lists archived records only. Reads only — the customs status of
  // linked records is brought up to date by followShipments (its own POST endpoint).
  // Every record, with its related rows read for exactly those ids (itemsFor): a full read, kept
  // as it is - the Gate Log is one list the client filters, searches and counts as a whole (its
  // chips and totals), so a page of it would show other numbers. Paging it is a change of screen.
  // The Gate Log's list: the records whose cargo has not left plus those changed in the last
  // LIVE_LIST_DAYS days (T4); `all` reads every record (history), `archived` the archive.
  async list(companyId: string, opts: { archived?: boolean; all?: boolean } = {}) {
    const movements = opts.archived
      ? await gateMovementRepository.listArchived(companyId)
      : opts.all
        ? await gateMovementRepository.listAll(companyId)
        : await gateMovementRepository.listLive(companyId, new Date(Date.now() - LIVE_LIST_DAYS * 86_400_000), {
            // Refused trucks unchanged for 30 days and cargo that never came for 60 leave the list too (Test Council S3-14).
            neverCameBefore: new Date(Date.now() - NEVER_CAME_DAYS * 86_400_000),
            today: pragueDate(new Date()),
          });
    return this.itemsFor(movements, companyId);
  }

  // The gate records as the Gate Log shows them, with their related rows (containers, shipment
  // updates, exceptions, dock slots, houses, re-weighs, pick-up). Also the managers' cockpit,
  // for the records that still matter.
  async itemsFor(movements: GateMovementRow[], companyId: string): Promise<GateMovementItem[]> {
    if (!movements.length) return [];
    const ids = movements.map((m) => m.id);
    const linked = [...new Set(movements.filter(isLinkedOutbound).map((m) => m.shipmentId!))];
    // The related rows of every listed movement, read at the same time (none depends on another).
    const [containers, outbox, exceptions, slots, houses, reweighs, sections] = await Promise.all([
      containerRepository.listForMovements(ids, companyId),
      shipmentOutboxRepository.openForMovements(ids, companyId),
      gateExceptionRepository.listForMovements(ids, companyId),
      dockSlotRepository.listForMovements(ids, companyId),
      houseContexts(ids, companyId),
      reweighRepository.listForMovements(ids, companyId),
      warehouseSectionRepository.findPickupForShipments(linked, companyId),
    ]);
    // Grouped once by movement, instead of looking through all of them for every movement.
    const containersOf = groupByMovement(containers);
    const outboxOf = groupByMovement(outbox);
    const exceptionsOf = groupByMovement(exceptions);
    const slotsOf = groupByMovement(slots);
    const reweighsOf = groupByMovement(reweighs);
    const sectionOf = new Map(sections.map((x) => [x.shipmentId, x]));
    const pickupOf = (shipmentId: string | null) => readPickup(shipmentId ? sectionOf.get(shipmentId)?.data : undefined);
    const now = new Date();
    return movements.map((m) =>
      toItem(
        m,
        containersOf.get(m.id) ?? [],
        isLinkedOutbound(m) ? pickupOf(m.shipmentId) : undefined,
        outboxOf.get(m.id) ?? [],
        exceptionsOf.get(m.id) ?? [],
        now,
        dockSlotsOf(slotsOf.get(m.id) ?? [], m.id),
        { house: houses.get(m.id), reweighs: reweighsOf.get(m.id) ?? [], list: true },
      ),
    );
  }

  // A customs status read from the shipment can open or discharge the position's bonded entry
  // (Stock / Bonded register). Logged, never fails the read: "Build stock from gate records" repairs.
  private async stockAfterFollow(companyId: string, ids: string[]) {
    if (!ids.length) return;
    try {
      await syncStockForMovements(companyId, ids, { by: "Shipments", why: "customs status from the shipment" });
    } catch (err) {
      log.warn("warehouse: stock sync after the customs follow failed", { error: String(err) });
    }
  }

  // Before any action on a record (load): a linked outbound row without the Pick-up PIN line gets
  // it, and a row that stopped being linked outbound other than through update() (the task was
  // deleted or unlinked elsewhere) loses it. Rows made before the line existed got it from
  // migration 0020. Reads never write.
  private async ensurePickupLine(companyId: string, id: string) {
    const at = new Date().toISOString();
    await gateMovementRepository.dropPickupLine(
      companyId,
      { kind: "pickupPinLine", label: `${PICKUP_PIN_GATE} line removed — no longer a linked outbound movement`, at, by: "" },
      id,
    );
    await gateMovementRepository.ensurePickupLine(
      companyId,
      { kind: "pickupPinLine", label: `${PICKUP_PIN_GATE} line added — release waits for the pick-up PIN`, at, by: "" },
      id,
    );
  }

  // Reads the linked shipments' customs status into their gate records (a limited number of
  // records not read lately; with `id`, that record — when not read in the last half minute, or
  // always with `force`, "Refresh"). The only place gate records follow their shipments, so the
  // read endpoints never write. Returns how many records changed.
  // `asService`: no user is calling (the customs follow cron) — Shipments is read as the company's
  // service identity.
  async followShipments(companyId: string, opts: { id?: string; force?: boolean; asService?: boolean } = {}): Promise<number> {
    // A list call reads only the records due (picked in SQL); followCustoms checks them again.
    const movements = opts.id ? [await this.load(opts.id, companyId)] : await dueForListFollow(companyId);
    // A warehouse account's own read of Shipments is refused there: the gate reads for it (Test Council B2).
    const authData = opts.asService ? await serviceActor(companyId) : await shipmentReader(companyId);
    const changed = opts.id
      ? // The record opened follows its job's number even once released (mock council S11-6).
        await followCustoms(movements, companyId, { maxAgeMs: FOLLOW_ON_GET_MS, limit: 1, force: opts.force, authData, releasedToo: true })
      : await followCustoms(movements, companyId, { maxAgeMs: FOLLOW_ON_LIST_MS, limit: FOLLOW_LIST_LIMIT, authData });
    await this.stockAfterFollow(companyId, [...changed.keys()]);
    return changed.size;
  }

  /**
   * One record follows its shipment now (always read, as "Refresh" does), and says whether Shipments answered
   * (Test Council S3-Q6, answer (b)): the Gate Log's bulk WH release asks this of every linked record it is about
   * to release, and leaves out those it could not read - the release checks the Customs and B/L lines as last
   * copied, and a status set back or a telex date removed in Shipments reached the list only with the 5-minute
   * run. `read` is true for a record with nothing to read (not linked, or released already).
   */
  async followBeforeRelease(companyId: string, id: string): Promise<{ changed: number; read: boolean }> {
    const m = await this.load(id, companyId);
    const authData = await shipmentReader(companyId);
    const notRead = new Set<string>();
    const changed = await followCustoms([m], companyId, { maxAgeMs: FOLLOW_ON_GET_MS, limit: 1, force: true, authData, releasedToo: true, notRead });
    await this.stockAfterFollow(companyId, [...changed.keys()]);
    return { changed: changed.size, read: !notRead.has(id) };
  }

  /**
   * The houses of an export container about to leave follow their shipments now, as a record does before its WH
   * release (CU30-2275: customs taken back after the close let the box out). Returns the ids of the records whose
   * shipment could not be read.
   */
  async followHousesBeforeGateOut(companyId: string, ids: string[]): Promise<Set<string>> {
    const notRead = new Set<string>();
    const rows = (await gateMovementRepository.findByIdsAny(ids, companyId)).filter((m) => !m.deletedAt && m.shipmentId);
    if (!rows.length) return notRead;
    const authData = await shipmentReader(companyId);
    const changed = await followCustoms(rows, companyId, { maxAgeMs: 0, limit: rows.length, force: true, budgetMs: 10_000, authData, notRead });
    await this.stockAfterFollow(companyId, [...changed.keys()]);
    return notRead;
  }

  /**
   * A manager's catch-up of every linked open record with its shipment, and the records the Customs or the B/L
   * line still holds after it (Test Council S3-Q4, answer (b): run once right after a deploy that changes what
   * those lines read; the held list is what the Persons in Charge check - a release MRN, or the originals /
   * telex release / delivery order day in Shipments).
   */
  async followAllNow(companyId: string): Promise<FollowAllResult & { held: { id: string; ref: string; jobNumber: string; customer: string; lines: string[] }[]; heldCount: number }> {
    const result = await followAll(companyId, await serviceActor(companyId), (ids) => this.stockAfterFollow(companyId, ids));
    const open = (await gateMovementRepository.listLive(companyId, new Date())).filter((m) => m.shipmentId && m.visit === "výdej" && !m.impRelease && !m.leftAt && !isDomestic(m.handling));
    // Only records the "Need attention" filter lists: a supervisor override clears the B/L line, so
    // an overridden record is held by its Customs line alone, or not at all (WC-0245).
    const held = open
      .filter((m) => needsAttention(m))
      .map((m) => ({
        id: m.id,
        ref: m.positionRef || m.gateRef,
        jobNumber: m.jobNumber,
        customer: m.customer,
        lines: releaseGatesFor(m, m.releaseGates)
          .filter((g) => (g.g === CUSTOMS_GATE || (g.g === BL_GATE && !m.overridden)) && g.s !== "OK")
          .map((g) => `${g.g}: ${g.note || g.s}`),
      }))
      .filter((h) => h.lines.length);
    return { ...result, held: held.slice(0, FOLLOW_ALL_HELD_LIST), heldCount: held.length };
  }

  // The gate record of one position, live or archived (Remeasurement / Release): null when it has none. Reads only.
  async getByTask(taskId: string, companyId: string) {
    const id = await gateMovementRepository.idForTaskAny(taskId, companyId);
    return id ? this.get(id, companyId) : null;
  }

  // One record, live or archived. Reads only.
  async get(id: string, companyId: string) {
    const m = (await gateMovementRepository.findById(id, companyId)) ?? (await gateMovementRepository.findByIdAny(id, companyId));
    if (!m) throw APIError.notFound("Gate movement not found");
    const containers = await containerRepository.listForMovements([m.id], companyId);
    const pickup = isLinkedOutbound(m) ? readPickup((await warehouseSectionRepository.findPickup(m.shipmentId!, companyId))?.data) : undefined;
    const outbox = await shipmentOutboxRepository.openForMovements([m.id], companyId);
    const exceptions = await gateExceptionRepository.listForMovements([m.id], companyId);
    const slots = await dockSlotRepository.listForMovements([m.id], companyId);
    const house = (await houseContexts([m.id], companyId)).get(m.id);
    const reweighs = await reweighRepository.listForMovements([m.id], companyId);
    // Cargo the lines call ready is ready only when the release's prepayment stop would let it go (Test Council S5-01).
    const payment = m.shipmentId && pickupWaitingFor({ ...m, tallyDue: tallyRequired(house) })?.length === 0 ? await pickupPayment({ id: m.id, shipmentId: m.shipmentId, companyId }) : null;
    return toItem(m, containers, pickup, outbox, exceptions, new Date(), dockSlotsOf(slots, m.id), { house, reweighs, payment });
  }

  // Every action reads the row through here, so it always sees the Pick-up PIN line when the
  // row is linked outbound.
  private async load(id: string, companyId: string) {
    await this.ensurePickupLine(companyId, id);
    const m = await gateMovementRepository.findById(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    return m;
  }

  // What the stamp checks read besides the row: its container house and its re-weighing.
  private async stampContext(m: GateMovementRow, companyId: string): Promise<StampContext> {
    const house = (await houseContexts([m.id], companyId)).get(m.id) ?? null;
    const reweighed = needsReweigh(m) ? !!(await reweighRepository.latestForMovement(m.id, companyId)) : true;
    return { house, reweighed };
  }

  // Display name of the acting user for the gate log. Users live in the auth service.
  private async userName(userId: string): Promise<string> {
    return userName(userId);
  }

  // `current`: the stored record of an update (null for a new one).
  private async fields(input: GateMovementInput, companyId: string, current: Pick<GateMovementRecord, "shipmentOwner"> | null = null): Promise<Partial<NewGateMovementRecord>> {
    // (`dangerousReason` is a word for the History, not a field of the record: Test Council S5-04.)
    const { pin, warehouseTaskId, transportLegs, subPositions, dangerousReason: _dangerousReason, ...rest } = input;
    const out: Partial<NewGateMovementRecord> = { ...rest };
    for (const key of NOT_EDITABLE) delete (out as Record<string, unknown>)[key];
    // The Shipment Owner is picked from the company's users (stored by e-mail); the stored value
    // may be sent back unchanged.
    if (out.shipmentOwner !== undefined) out.shipmentOwner = await ownerFromRequest(out.shipmentOwner, current?.shipmentOwner ?? null, companyUsers);
    // Only a Trucking trip marks a leg (expect-arrival / expect-departure); a client's marker is dropped.
    if (transportLegs !== undefined) out.transportLegs = normalizeLegs(transportLegs).map(({ source: _source, figures: _figures, ...leg }) => leg);
    if (subPositions !== undefined) {
      if (subPositions.length > MAX_SUB_POSITIONS) throw APIError.invalidArgument(`At most ${MAX_SUB_POSITIONS} sub-positions (drops)`);
      out.subPositions = subPositions.map(normalizeDrop);
    }
    if (warehouseTaskId !== undefined) {
      if (warehouseTaskId && !(await gateMovementRepository.findTask(warehouseTaskId, companyId))) {
        throw APIError.invalidArgument("Warehouse task not found");
      }
      out.warehouseTaskId = warehouseTaskId || null;
    }
    if (out.loadInDate !== undefined) {
      out.loadInDate = out.loadInDate.trim();
      if (out.loadInDate && !isIsoDate(out.loadInDate)) throw APIError.invalidArgument("Received in warehouse must be a date (YYYY-MM-DD)");
    }
    if (out.freeDays !== undefined && out.freeDays !== null && (!Number.isInteger(out.freeDays) || out.freeDays < 0 || out.freeDays > MAX_FREE_DAYS)) {
      throw APIError.invalidArgument(`Free days must be a whole number from 0 to ${MAX_FREE_DAYS} (empty = the default)`);
    }
    if (pin !== undefined) {
      if (pin && !/^\d{4}$/.test(pin)) throw APIError.invalidArgument("PIN must be 4 digits");
      out.pinHash = pin ? await hash(pin) : null;
      out.pinTries = 0;
    }
    return out;
  }

  // The new record as it will be stored (checked and filled in), not saved yet — so callers can
  // insert it in a transaction of their own (a new position and its gate row together).
  // Every new record is built here (a gate record, a position of its own): the storage rules -
  // free days above the default, a received date still to come - are checked on the values as
  // they will be stored (trimmed and parsed), for whatever path creates it.
  // `walkIn`: an unannounced truck (createWalkIn) — its ref is given in create's transaction.
  async buildRecord(companyId: string, userId: string, input: GateMovementInput, role = "user", walkIn: WalkInDirection | null = null): Promise<NewGateMovementRecord> {
    // A `walkIn` flag sent to the plain create (the old way) is not a field of the record: walk-ins go through createWalkIn.
    const { walkIn: _sent, ...rest } = input as GateMovementInput & { walkIn?: unknown };
    const data = await this.fields(rest, companyId);
    assertFreeDaysAllowed(data.freeDays, role);
    if (data.loadInDate) assertReceivedDateAllowed("", data.loadInDate, false, role, pragueDate(new Date()));
    const handling = data.handling ?? "Import";
    const operationType = data.operationType ?? "LCL consolidation";
    const customsMode = data.customsMode ?? "SCP";
    const customsStatus = data.customsStatus ?? CUSTOMS_STATUSES[0]!;
    const now = new Date();
    checkedMrns(data, null);
    refuseReusedMrn({ visit: data.visit ?? "příjem", customsMode: "", mrn: "", departureMrn: "", departureMrnBy: "", handling }, { customsMode, mrn: data.mrn, departureMrn: data.departureMrn }, "");

    let gateRef = data.gateRef?.trim() ?? "";
    if (!gateRef && data.warehouseTaskId) {
      gateRef = (await gateMovementRepository.findTask(data.warehouseTaskId, companyId))?.taskId ?? "";
    }
    if (walkIn) gateRef = "";
    else if (!gateRef) throw APIError.invalidArgument("Gate ref is required unless a warehouse task is linked");
    // Outbound cargo of a position linked to a shipment is released against the pick-up PIN.
    const task = data.warehouseTaskId ? await gateMovementRepository.findTask(data.warehouseTaskId, companyId) : null;
    const pickupPin = (data.visit ?? "příjem") === "výdej" && !!task?.shipmentId;
    if (pickupPin && rest.pin) throw APIError.invalidArgument(PICKUP_PIN_FROM_SHIPMENTS);
    if (task?.shipmentId && !isDomestic(handling)) {
      // A record linked to a shipment is not born with typed customs data (Test Council S3-08) ...
      const typedCustoms = linkedCreateCustomsRefusal(rest, { customsStatus: CUSTOMS_STATUSES[0]!, customsMode: "SCP" });
      if (typedCustoms) throw APIError.failedPrecondition(typedCustoms);
      // ... nor with a Shipment Owner picked by whoever makes it: the owner resolves its holds (Test Council S3-02).
      const typedOwner = data.shipmentOwner ? ownerChangeRefusal({ isManager: isManagerRole(role), linked: true, openHold: false }) : null;
      if (typedOwner) throw APIError.permissionDenied(typedOwner);
    }

    const by = await this.userName(userId);
    const events: GateEvent[] = [
      {
        kind: walkIn ? "walkIn" : "created",
        label: walkIn ? `Walk-in at the gate (${walkIn === "Out" ? "truck collects cargo" : "truck brings cargo"}) — unlinked, ops notified` : "Movement created",
        at: now.toISOString(),
        by,
      },
    ];
    return {
      ...data,
      companyId,
      gateRef,
      handling,
      operationType,
      customsMode,
      customsStatus,
      transportLegs: data.transportLegs ?? normalizeLegs([]),
      updatedBy: by,
      ...(data.departureMrn ? { departureMrnBy: by } : {}),
      checklist: { ...DEFAULT_CHECKLIST, ...(data.checklist ?? {}) },
      releaseGates: defaultReleaseGates(handling, operationType, customsStatus, { pickupPin, linked: !!task?.shipmentId }),
      pickupShipmentId: pickupPin ? task!.shipmentId : null,
      events,
      ...(walkIn
        ? {
            status: WALK_IN_STATUS,
            customer: data.customer || "(unknown — no pre-advice)",
            customsDocs: data.customsDocs || "None",
            gateIn: now,
          }
        : {}),
    };
  }

  /**
   * An unannounced truck at the gate (walk-in; owner decisions D3 / D4): asked In or Out, its plate
   * kept in `plate` (search and scans find it), on the leg the truck is on and in the note, a
   * WALKIN-YYMMDD-NNN ref, the gate-in stamped now. The only create a warehouse account may call
   * (gateMovementWalkIn).
   */
  async createWalkIn(companyId: string, userId: string, input: { direction: WalkInDirection; plate?: string; note?: string }, role = "user") {
    assertMaxChars(input.note, 2000, "The note");
    if (!WALK_IN_DIRECTIONS.includes(input.direction)) throw APIError.invalidArgument("Say whether the truck brings cargo (In) or collects it (Out)");
    const plate = (input.plate ?? "").trim();
    const note = walkInNote(plate, (input.note ?? "").trim());
    const direction = walkInDirection(input.direction);
    // The grid's plate follows the cargo's leg (an edit of the leg sets it from there), so the plate goes on that leg too.
    const transportLegs = normalizeLegs([]).map((l) => (l.leg === cargoLeg(direction) ? { ...l, plate } : l));
    return this.create(companyId, userId, { ...direction, plate, note, transportLegs }, role, input.direction);
  }

  async create(companyId: string, userId: string, input: GateMovementInput, role = "user", walkIn: WalkInDirection | null = null) {
    // A warehouse account records the truck that came with no pre-advice, from floor mode's scan box (review of
    // Test Council system-26) - nothing else: the records of announced cargo are the office's. Walk-ins come
    // through createWalkIn only; a `walkIn` flag sent to the plain create is not one.
    if (role === WAREHOUSE_ROLE && !walkIn) throw APIError.permissionDenied("A warehouse account records walk-ins only — the office makes the other gate records");
    // The storage rules are checked on the record as built (buildRecord).
    const record = await this.buildRecord(companyId, userId, input, role, walkIn);
    // A record made for a job and marked dangerous goods in the same form (Review 5, M5: the clerk sees the labels
    // while making it): the job's people are told, as when the mark is set later. Read before the transaction.
    const task = record.warehouseTaskId ? await gateMovementRepository.findTask(record.warehouseTaskId, companyId) : null;
    const madeFor = record.dangerousGoods === true ? task : null;
    const tellShipment = dangerousToTell(null, { dangerousGoods: record.dangerousGoods ?? null, shipmentId: madeFor?.shipmentId ?? null });
    // A record made for a job with a typed "Received in warehouse" day: the day goes to the shipment as on a save
    // (review of system-29: a record created already linked never sent it, and under D6 nobody types it in Shipments).
    const typed = typedDayOnSave(
      { shipmentId: null, visit: record.visit ?? "příjem", loadInDate: "", receivedAt: record.receivedAt ?? null },
      { shipmentId: task?.shipmentId ?? null, loadInDate: record.loadInDate ?? "" },
      false,
    );
    const id = await db.transaction(async (tx) => {
      // The ref's day is the day of the gate-in stamped on the record, not the clock read again here.
      if (walkIn) record.gateRef = await allocateWalkInRef(tx, companyId, record.gateIn as Date);
      const row = await gateMovementRepository.create(record, tx);
      if (tellShipment) {
        await shipmentOutboxRepository.enqueue(tx, [
          { companyId, movementId: row.id, shipmentId: tellShipment, kind: "exception", stamp: DG_NOTICE_STAMP, payload: dangerousNoticePayload(madeFor?.taskId || row.gateRef, row.unNumber), actingUserId: userId, actingRole: role },
        ]);
      }
      if (typed.sendTo) await shipmentOutboxRepository.enqueue(tx, [typedDayRow({ companyId, id: row.id, positionRef: task?.taskId ?? null }, typed.sendTo, typed.day, userId, role)]);
      // A record saved as already received (an outbound record with a typed received date and no
      // container tally) gets its stock line and bonded entry now; otherwise this does nothing.
      await syncStockForMovement(tx, companyId, row.id, { by: record.updatedBy ?? "", why: "gate record created" });
      return row.id;
    });
    if (tellShipment || typed.sendTo) await deliverDue(id);
    return this.get(id, companyId);
  }

  // `linkChangeReason`: a manager changing the task link or direction of a position linked to a
  // shipment (before its release) must give one; it is logged.
  // `receivedDateReason`: a manager moving the "Received in warehouse" day a receipt set earlier
  // gives one (R28); it is logged.
  async update(id: string, companyId: string, userId: string, input: GateMovementInput, role = "user", linkChangeReason = "", receivedDateReason = "", customsChangeReason = "") {
    for (const why of [linkChangeReason, receivedDateReason, customsChangeReason, input.dangerousReason]) assertMaxChars(why, 500, "The reason");
    const m = await this.load(id, companyId);
    const patch = await this.fields(input, companyId, m);
    // MRNs are stored clean, in an MRN's format (Owl Council 2, C1); one sent back as stored is not a change.
    checkedMrns(patch, m);
    // A leg filled by a Trucking trip is read-only here: it stays as the trip set it.
    if (patch.transportLegs) patch.transportLegs = protectTripLegs(m.transportLegs, patch.transportLegs);

    // Direction is held twice — handling (Import / Export / Domestic) and the gate visit (výdej /
    // příjem) the gate rules follow — so they change together, and only before any stamp (owner
    // decision 16 Oct 2026, also into or out of Domestic). The release gates are then rebuilt with
    // the defaults of the new handling (see rebuiltGatesSql), in the save's transaction.
    const handlingChanged = input.handling !== undefined && input.handling !== m.handling;
    const visitChanged = input.visit !== undefined && input.visit !== m.visit;
    const house = (await houseContexts([id], companyId)).get(id) ?? null;
    if (handlingChanged || visitChanged) {
      if (hasStamp(m)) throw APIError.failedPrecondition(DIRECTION_LOCKED);
      if (house) throw APIError.failedPrecondition(`Direction cannot change while the position is in container ${house.container.number}`);
      if (handlingChanged && input.visit === undefined) patch.visit = visitOfHandling(input.handling!);
      if (visitChanged && input.handling === undefined) patch.handling = input.visit === "výdej" ? "Import" : "Export";
    }
    const directionChanged = (patch.handling ?? m.handling) !== m.handling || (patch.visit ?? m.visit) !== m.visit;

    // The UN number only exists for dangerous goods.
    if (input.dangerousGoods === false) patch.unNumber = "";
    // Customs status drives the Customs line of the release gate. It is set in SQL on the stored
    // gates (as the customs follow does), so a line changed meanwhile — the "No open exceptions"
    // hold of an exception created or resolved since the load, or the Pick-up PIN line — is kept.
    // (Domestic positions have no Customs line: setCustomsLineSql leaves them as they are.)
    // Judged here on the record loaded, for the refusal below; the line itself is rewritten by the status as
    // stored under the row lock (see the transaction).
    const customsChanged = input.customsStatus !== undefined && input.customsStatus !== m.customsStatus;
    // The grid's carrier / driver / plate follow the leg the cargo moves on at this gate.
    if (patch.transportLegs) {
      const now = { visit: patch.visit ?? m.visit, handling: patch.handling ?? m.handling, gateIn: m.gateIn };
      const leg = patch.transportLegs.find((l) => l.leg === cargoLeg(now))!;
      patch.carrier = leg.company;
      patch.driver = leg.driver;
      patch.plate = leg.plate;
    }
    // A linked outbound row uses the pick-up PIN from Shipments, judged on the row as it will be
    // after this update (direction and task link may change in the same save).
    const taskAfter = patch.warehouseTaskId ? await gateMovementRepository.findTask(patch.warehouseTaskId, companyId) : null;
    const shipmentAfter = patch.warehouseTaskId === undefined ? m.shipmentId : (taskAfter?.shipmentId ?? null);
    const linkedAfter = isLinkedOutbound({ shipmentId: shipmentAfter, visit: patch.visit ?? m.visit });
    if (input.pin && linkedAfter) throw APIError.invalidArgument(PICKUP_PIN_FROM_SHIPMENTS);
    // Customs clears the Customs line, no one else (Q18 (b)): a supervisor's override never does,
    // and neither does a status typed here. A linked record's status follows its shipment
    // (shipmentFollow: Shipments works it out from its documents); typed here it would clear the
    // line before customs did, until the next read put it back. So it is typed only on a record of
    // its own (no shipment, as it will be after this save); a Domestic record has no Customs line.
    if (customsChanged && shipmentAfter && !isDomestic(patch.handling ?? m.handling)) throw APIError.failedPrecondition(CUSTOMS_FROM_SHIPMENT);
    patch.updatedBy = await this.userName(userId);
    // On a record linked to a shipment the customs procedure, and an MRN already recorded, are a
    // manager's to change, with a reason (Owl Council 2, C1): they decide whether the Customs line passes.
    // Linked as it is, or as it will be after this save (review of Test Council system-26): a T1 and its MRN
    // typed in the very save that links a record of its own were judged as a record of its own's.
    const linkedNow = (shipmentId: string | null | undefined, handling: string) => !!shipmentId && !isDomestic(handling);
    const customsContext = { linked: linkedNow(m.shipmentId, m.handling) || linkedNow(shipmentAfter, patch.handling ?? m.handling), isManager: isManagerRole(role), reason: customsChangeReason };
    refuseCustomsChange(customsChangeRefusal(m, patch, customsContext));
    refuseReusedMrn(m, patch, patch.updatedBy ?? "");
    if (patch.departureMrn !== undefined) patch.departureMrnBy = patch.departureMrn ? patch.updatedBy : "";
    // Unlinking the position, linking it elsewhere or flipping its direction would take a
    // shipment's cargo out of the pick-up PIN check (and out of the shipment's updates). Before the
    // release that is a manager's call, with a reason, logged.
    const taskChanged = patch.warehouseTaskId !== undefined && (patch.warehouseTaskId ?? null) !== (m.warehouseTaskId ?? null);
    const linkEvents: GateEvent[] = [];
    // After the release too, when the save takes the days the record gave its shipment to another job or off it - a
    // stamp's received or released day, or a typed received day (re-review 2 of system-29): under D6 nobody can put
    // either job's dates right in Shipments, as only a manager's void takes a stamp's day back.
    const movesDays =
      !!m.shipmentId && taskChanged && shipmentAfter !== m.shipmentId && (!!stampDaysOnRelink(m, shipmentAfter ?? null, pragueDate)?.takeBackFrom || !!typedReceivedDay(m));
    const linkChange = (m.shipmentId || m.pickupShipmentId) && (taskChanged || handlingChanged || visitChanged);
    if (linkChange && (!m.impRelease || movesDays)) {
      const reason = linkChangeReason.trim();
      if (!isManagerRole(role)) {
        throw APIError.permissionDenied("This position is linked to a shipment — only a manager can change its link or direction (with a reason)");
      }
      if (!reason) throw APIError.invalidArgument("Give a reason for changing the link or direction of a position linked to a shipment");
      linkEvents.push({
        kind: "shipmentLinkChanged",
        label: taskChanged ? "Warehouse position link changed by a manager" : "Direction changed by a manager",
        at: new Date().toISOString(),
        by: patch.updatedBy,
        detail: reason,
      });
    }
    if (linkChange && !m.impRelease) {
      patch.pickupShipmentId = linkedAfter ? shipmentAfter : null;
    } else if (linkedAfter && !m.pickupShipmentId) {
      patch.pickupShipmentId = shipmentAfter;
    }
    // A plate entered (or corrected) after the cargo of a linked record was released goes to the
    // shipment too, through the outbox like the release itself.
    // (Domestic cargo left on its OUT leg: that leg's plate.)
    const plateAfter = releasePlate({ handling: m.handling, plate: patch.plate ?? m.plate, transportLegs: patch.transportLegs ?? m.transportLegs });
    const plateLater = !!m.shipmentId && !!m.impRelease && !!plateAfter.trim() && plateAfter !== releasePlate(m);
    // The storage clock's inputs are logged (History): the received date of outbound cargo and the
    // position's own free days.
    const clockEvents: GateEvent[] = [];
    const clockAt = new Date().toISOString();
    // The receipt's day moved earlier by a manager (R28): what the shipment is told, else null.
    let receiptDayMoved: string | null = null;
    // The typed day of a record not received yet changes (the desk's way to receive it).
    let typedDayChanged = false;
    // Sent back unchanged, the day is not written: a receipt or a tally tick landing meanwhile set its own.
    if (patch.loadInDate !== undefined && patch.loadInDate === m.loadInDate) delete patch.loadInDate;
    // "Move the receipt's day earlier" was opened on a received position: a receipt voided (or the
    // position put in a container) meanwhile leaves nothing to move, and the day must not land as a
    // typed day of a position with no receipt (group recheck S22-030).
    if (patch.loadInDate !== undefined && receivedDateReason.trim() && (!m.receivedAt || house)) {
      throw APIError.aborted("The position changed meanwhile — reload and try again");
    }
    // The other way round: a plain typed day (no reason - the "Move earlier" dialog always sends one) on
    // a position a receipt received meanwhile comes from a page read before that receipt (S22-028).
    if (patch.loadInDate !== undefined && patch.loadInDate !== m.loadInDate && !receivedDateReason.trim() && m.receivedAt && !house) {
      throw APIError.aborted("The position changed meanwhile — reload and try again");
    }
    if (patch.loadInDate !== undefined && patch.loadInDate !== m.loadInDate && m.receivedAt && !house) {
      // Loose import cargo (no container) received by its receipt: the receipt set the date (Q19).
      // A manager may move it earlier with a reason (owner's answer R28, mock council 20 Nov 2026);
      // the counted facts stay, the storage clock starts on the new day, the shipment is told.
      const refusal = receiptDateMoveRefusal(m.loadInDate, patch.loadInDate, role, receivedDateReason);
      if (refusal) throw isManagerRole(role) ? APIError.failedPrecondition(refusal) : APIError.permissionDenied(refusal);
      receiptDayMoved = patch.loadInDate;
      patch.receivedAt = pragueDayStart(patch.loadInDate);
      clockEvents.push({
        kind: "storageClockChanged",
        label: `Received in warehouse: ${patch.loadInDate} (the receipt's day, moved earlier by a manager)`,
        at: clockAt,
        by: patch.updatedBy,
        detail: `was ${m.loadInDate || "—"} · reason: ${receivedDateReason.trim()}`,
      });
    } else if (patch.loadInDate !== undefined && patch.loadInDate !== m.loadInDate) {
      if (m.receivedAt || tallyRequired(house)) {
        throw APIError.failedPrecondition(
          `Received in warehouse is set by the stripping tally${house ? ` of container ${house.container.number}` : ""} — tick the house off there`,
        );
      }
      assertReceivedDateAllowed(m.loadInDate, patch.loadInDate, !!m.impRelease, role, pragueDate(new Date()));
      typedDayChanged = true;
      clockEvents.push({ kind: "storageClockChanged", label: `Received in warehouse: ${patch.loadInDate || "cleared"}`, at: clockAt, by: patch.updatedBy, detail: `was ${m.loadInDate || "—"}` });
    }
    if (patch.freeDays !== undefined && patch.freeDays !== m.freeDays) {
      assertFreeDaysAllowed(patch.freeDays, role);
      clockEvents.push({
        kind: "storageClockChanged",
        label: `Free days: ${patch.freeDays ?? "default"}`,
        at: clockAt,
        by: patch.updatedBy,
        detail: `was ${m.freeDays ?? "default"}`,
      });
    }
    const editBy = patch.updatedBy ?? "";
    let dangerousTold = false;
    // Whether the typed received day gave this save rows for the shipment (sent or taken back) - delivered after it.
    let dayOwed = false;
    await db.transaction(async (tx) => {
      // The row as stored now, under the row lock: a save landing since the load above is what this one changes.
      const [locked] = await gateMovementRepository.lockLive(tx, [id], companyId);
      // The customer as stored now (one taken from the shipment since the load counts): the dock slots
      // that show it follow the new one.
      const customerBefore = patch.customer !== undefined ? locked?.customer : undefined;
      // The customs procedure, MRN and customs status, the transport legs and the checklist, as a save
      // changes them, field by field with what they were (mock test: History logged none of them) - as
      // stored under the lock, not as loaded before it (mock test run F3, m3).
      const before = locked ?? m;
      // The Customs line is rewritten against the same stored status as its History line (review of system-22:
      // judged on the load, a status released meanwhile and sent back as loaded was logged as changed, and its
      // OK line kept).
      const customsLineChanged = input.customsStatus !== undefined && input.customsStatus !== before.customsStatus;
      // A linked record's status follows its shipment (CUSTOMS_FROM_SHIPMENT above), judged again on the row as stored:
      // one the shipment set between the load and the lock is not typed back over by a status sent as loaded
      // (security review of system-22).
      const shipmentLocked = patch.warehouseTaskId === undefined ? before.shipmentId : shipmentAfter;
      if (customsLineChanged && shipmentLocked && !isDomestic(patch.handling ?? before.handling)) throw APIError.failedPrecondition(CUSTOMS_FROM_SHIPMENT);
      // Judged again on the row as stored: an MRN a colleague recorded since the load is not typed over by a plain user.
      const linkedBefore = linkedNow(before.shipmentId, before.handling);
      const linksNow = !linkedBefore && linkedNow(shipmentLocked, patch.handling ?? before.handling);
      refuseCustomsChange(customsChangeRefusal(before, patch, { ...customsContext, linked: linkedBefore || linksNow }));
      refuseReusedMrn(before, patch, editBy);
      // A record of its own linked in this save carries what was typed on it while it had none (review of Test Council
      // system-26): a procedure, a status or an owner only a manager sets on a linked record makes the link a manager's.
      if (linksNow && !isManagerRole(role)) {
        const owner = (patch.shipmentOwner ?? before.shipmentOwner ?? "").trim();
        const after = { customsStatus: before.customsStatus, customsMode: patch.customsMode ?? before.customsMode };
        const carried = linkCarriesTypedRefusal(after, owner !== "" && owner !== OLD_WALK_IN_OWNER, { customsStatus: CUSTOMS_STATUSES[0]!, customsMode: "SCP" });
        if (carried) throw APIError.permissionDenied(carried);
      }
      // Who may change the Shipment Owner, judged on the row as stored and the holds open now (Test Council S3-02):
      // the owner resolves an exception hold, so it is not for whoever stands at the gate to pick. Linked as it will
      // be after this save, too.
      const ownerChanged = patch.shipmentOwner !== undefined && patch.shipmentOwner !== before.shipmentOwner;
      if (ownerChanged && !isManagerRole(role)) {
        const openHold = (await gateExceptionRepository.openForMovement(tx, id, companyId)).length > 0;
        const refusal = ownerChangeRefusal({ isManager: false, linked: !!before.shipmentId || !!shipmentLocked, openHold });
        if (refusal) throw APIError.permissionDenied(refusal);
      }
      const editEvents: GateEvent[] = [
        ...(ownerChanged ? [ownerChangeEvent(before.shipmentOwner, patch.shipmentOwner, clockAt, editBy)] : []),
        ...customsEditEvents(before, patch, clockAt, editBy, customsContext.linked ? customsChangeReason : ""),
        ...(patch.transportLegs ? legEditEvents(normalizeLegs(before.transportLegs), patch.transportLegs, clockAt, editBy) : []),
        ...(patch.checklist ? checkEditEvents(before.checklist ?? {}, DEFAULT_CHECKLIST, patch.checklist, clockAt, editBy) : []),
      ];
      // Copies of the shipment typed over here: the warehouse's own from now on, passed by when the shipment changes
      // (shipmentCopy). Only on a record linked to a shipment - one of its own has nothing to follow.
      const ownKeys = (shipmentLocked ?? before.shipmentId) ? gateEditedKeys(before as unknown as Record<string, unknown>, patch as Record<string, unknown>) : [];
      if (ownKeys.length) editEvents.push(gateEditedEvent(ownKeys, clockAt, editBy));
      // The dangerous-goods mark (Test Council S5-04), judged on the row as stored: set at the gate it is logged and
      // told to the shipment's people; on a linked record only a manager takes it off, with a reason.
      const dangerous = dangerousChange(before, patch, { linked: !!before.shipmentId, isManager: isManagerRole(role), reason: input.dangerousReason ?? "", at: clockAt, by: editBy });
      if (dangerous.refusal) throw "denied" in dangerous.refusal ? APIError.permissionDenied(dangerous.refusal.denied) : APIError.invalidArgument(dangerous.refusal.refused);
      editEvents.push(...dangerous.events);
      // Told to the shipment the record belongs to after this save - also when a record already marked gets its
      // shipment link in it (Review 5, M5: a walk-in marked DG and linked the next day told nobody) or its UN number (SHP-2575). Once.
      const dangerousAfter = { dangerousGoods: patch.dangerousGoods === undefined ? before.dangerousGoods : patch.dangerousGoods, shipmentId: shipmentLocked ?? null, unNumber: patch.unNumber ?? before.unNumber };
      const tellShipment = dangerousToTell(before, dangerousAfter);
      if (tellShipment) {
        await shipmentOutboxRepository.enqueue(tx, [
          {
            companyId,
            movementId: id,
            shipmentId: tellShipment,
            kind: "exception",
            stamp: DG_NOTICE_STAMP,
            payload: dangerousNoticePayload(before.positionRef || before.gateRef, unNumberTold(before, dangerousAfter)),
            actingUserId: userId,
            actingRole: role,
          },
        ]);
        dangerousTold = true;
      }
      if (directionChanged) {
        // First, under the row lock: still no stamp (one taken meanwhile refuses the change).
        const rebuilt = await gateMovementRepository.conditionalUpdate(
          id,
          companyId,
          { releaseGates: rebuiltGatesSql(patch.handling ?? m.handling, patch.operationType ?? m.operationType, patch.customsStatus ?? m.customsStatus, !!shipmentLocked) },
          [{ kind: "releaseGatesRebuilt", label: `Release gates set for ${patch.handling ?? m.handling}`, at: new Date().toISOString(), by: patch.updatedBy ?? "", detail: `was ${m.handling}` }],
          sql`NOT ${hasStampSql}`,
          tx,
        );
        if (!rebuilt) throw APIError.failedPrecondition(DIRECTION_LOCKED);
      } else if (linksNow && (patch.handling ?? before.handling) === "Import" && before.releaseGates.some((g) => g.g === BL_GATE && g.s === "Pending")) {
        // A record of its own linked now: its waiting B/L line says what a linked one's says (WHC-1259). The follow leaves
        // a waiting line as it is (blLineDiffers), so the generic note would stay. One that is OK is judged by the follow.
        await gateMovementRepository.conditionalUpdate(id, companyId, { releaseGates: setBlLineSql({ g: BL_GATE, s: "Pending", note: blPendingNote(true) }) }, undefined, undefined, tx);
      }
      if (receiptDayMoved || typedDayChanged) {
        // Still the record read, under the row lock: for a move of the receipt's day, the receipt (a
        // void or another move meanwhile refuses this one); for a typed day, not received yet - a
        // phone receipt or a tally tick at the same moment set the day itself, and the clock it
        // started and what the shipment was told are not written over.
        const [cur] = await gateMovementRepository.lockLive(tx, [id], companyId);
        const asRead = !!cur && (receiptDayMoved ? !!cur.receivedAt : !cur.receivedAt) && cur.loadInDate === m.loadInDate;
        if (!asRead) throw APIError.aborted("The position changed meanwhile — reload and try again");
      }
      await gateMovementRepository.update(id, companyId, patch, tx);
      // A typed received day puts the position in the warehouse as a receipt does; cleared, the position
      // nothing else received (no stamp, no receipt) is Expected again, as a voided receipt leaves it.
      if (typedDayChanged) await gateMovementRepository.conditionalUpdate(id, companyId, { status: typedDayStatusSql(!!patch.loadInDate) }, undefined, undefined, tx);
      // A typed day of linked outbound cargo is its receipt for the shipment too: it goes there as Warehouse Received,
      // through the outbox as a receipt's day does, so a release request is not refused as not received (owner's
      // decision, run 5). Judged on the row as stored and as it is after this save: a day typed or changed, and one the
      // record carries into a link made or moved here (review of system-29: under D6 nobody can type it in Shipments).
      // A changed day replaces what the old one still owed; a cleared one, or one on a shipment the record leaves, is
      // taken back from that shipment.
      const typed = directionChanged
        ? null
        : typedDayOnSave(
            { shipmentId: before.shipmentId, visit: before.visit, loadInDate: before.loadInDate, receivedAt: before.receivedAt },
            { shipmentId: shipmentLocked ?? null, loadInDate: patch.loadInDate ?? before.loadInDate },
            typedDayChanged,
          );
      if (typed?.cancel) {
        const from = typed.takeBackFrom;
        // A day the record takes to another job, or off its job, is marked so: one still on its way is told as such.
        const moved = !!from && from !== shipmentLocked;
        const owed = await shipmentOutboxRepository.cancelForStamps(tx, m.id, companyId, [TYPED_DAY_STAMP], moved ? { kinds: ["received"] } : undefined);
        if (from) {
          // As a voided receipt's is - only the rows that went to that shipment.
          const what = moved ? "the typed Received in warehouse date, sent to the job the position was linked to before" : "the typed Received in warehouse date";
          const day = await voidedDayOnShipment(tx, { companyId: m.companyId, id: m.id, shipmentId: from }, owed.filter((r) => r.shipmentId === from), { userId, role }, "received", what, clockAt, editBy, "", moved ? "relink" : "cleared");
          clockEvents.push(...day.events);
        }
        dayOwed = true;
      }
      if (typed?.sendTo) {
        const positionRef = patch.warehouseTaskId === undefined ? before.positionRef : (taskAfter?.taskId ?? null);
        await shipmentOutboxRepository.enqueue(tx, [typedDayRow({ companyId: m.companyId, id: m.id, positionRef }, typed.sendTo, typed.day, userId, role)]);
        dayOwed = true;
      }
      // The days the record's own stamps gave the shipment - its receipt's, tally's or inbound gate-in's received day,
      // its WH release's or container's released day - move with its link as the typed day does (review of system-29;
      // D6: only the warehouse writes them): taken back from the shipment it leaves, given to the one it joins under
      // the stamp that wrote it, so a later void of the stamp takes it back there. The new job gets the day the old one
      // held from those stamps (a gate-out stamped again wrote another than the release's), else the record's own; a
      // receipt's day moved in the same save, as moved. Only the rows of those days are cancelled: an override's line,
      // a notice or a plate still goes to the job it was for (re-review 2 of system-29).
      const relink = directionChanged ? null : stampDaysOnRelink({ ...before, receivedAt: patch.receivedAt ?? before.receivedAt }, shipmentLocked ?? null, pragueDate);
      if (relink) {
        const positionRef = patch.warehouseTaskId === undefined ? before.positionRef : (taskAfter?.taskId ?? null);
        for (const which of ["received", "released"] as const) {
          const d = relink[which];
          if (!d) continue;
          const from = relink.takeBackFrom;
          // What it still owed the shipment it leaves is cancelled; what reached it is taken back.
          const owed = from
            ? (await shipmentOutboxRepository.cancelForStamps(tx, m.id, m.companyId, [...DAY_STAMPS[which]], { kinds: [which] }))
                .filter((r) => r.shipmentId === from)
                .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            : [];
          const day = which === "received" && receiptDayMoved ? { day: d.day, stamp: stampOf(d) } : relinkedDay(owed, d);
          if (from) {
            const taken = await voidedDayOnShipment(tx, { companyId: m.companyId, id: m.id, shipmentId: from }, owed, { userId, role }, which, relinkedFrom(d), clockAt, editBy, "", "relink");
            clockEvents.push(...taken.events);
          }
          if (relink.sendTo) {
            // The plate the old shipment was last sent - a plate corrected after the release is its own row, which the
            // re-link leaves to go there - else the record's own release plate.
            const plates = from && which === "released" ? (await shipmentOutboxRepository.rowsOf(tx, m.id, m.companyId, [...DAY_STAMPS.released], ["plate"])).filter((r) => r.shipmentId === from) : [];
            const plate = which === "released" ? relinkedPlate([...owed, ...plates], d.source === "impRelease" ? releasePlate(before) : "") : "";
            await shipmentOutboxRepository.enqueue(tx, [stampDayRow({ companyId: m.companyId, id: m.id, positionRef }, relink.sendTo, which, day, plate, { userId, role })]);
          }
          dayOwed = true;
        }
      }
      if (receiptDayMoved && m.shipmentId && !relink?.received) {
        // The shipment got the receipt's day: it gets the new one, as the receipt's own update
        // (a void of the receipt cancels it with the rest). Re-linked in the same save, the new day went with the link.
        await shipmentOutboxRepository.enqueue(tx, [
          {
            companyId: m.companyId,
            movementId: m.id,
            shipmentId: m.shipmentId,
            kind: "received",
            stamp: RECEIPT_STAMP,
            payload: { warehouseReceivedDate: receiptDayMoved, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) },
            actingUserId: userId,
            actingRole: role,
          },
        ]);
      }
      if (customerBefore !== undefined) await dockSlotRepository.followCustomer(tx, companyId, id, customerBefore, patch.customer!);
      if (customsLineChanged) await gateMovementRepository.conditionalUpdate(id, companyId, { releaseGates: setCustomsLineSql(customsLine(input.customsStatus!)) }, undefined, undefined, tx);
      if (clockEvents.length || linkEvents.length || editEvents.length) await gateMovementRepository.appendEvents(id, companyId, [...linkEvents, ...clockEvents, ...editEvents], tx);
      // Figures, customs mode / status, the received date or the operation type may change the
      // stock line and the bonded entry (in this transaction, after the row is updated and locked).
      await syncStockForMovement(tx, companyId, id, { by: patch.updatedBy ?? "", why: "gate record changed" });
      if (plateLater) {
        await shipmentOutboxRepository.enqueue(tx, [
          outboxRow(m, "plate", m.impRelease ? "impRelease" : "gateOut", { plateNumber: plateAfter.trim() }, userId, role),
        ]);
      }
    });
    if (plateLater || dangerousTold || (receiptDayMoved && m.shipmentId) || dayOwed) await deliverDue(id);
    // Off the cancelled job it was linked to: that job's line goes; the follow asks the one it is linked to now.
    if (taskChanged && shipmentAfter !== m.shipmentId && m.releaseGates.some((x) => x.g === CANCELLED_GATE)) {
      await gateMovementRepository.dropCancelledLine(id, companyId, { kind: "jobCancelledFromShipment", label: `${CANCELLED_GATE} line removed — no longer linked to the cancelled job`, at: new Date().toISOString(), by: patch.updatedBy });
    }
    // Direction or task link changed: the Pick-up PIN line follows (until the release).
    if (patch.visit !== undefined || patch.warehouseTaskId !== undefined) {
      const at = new Date().toISOString();
      await gateMovementRepository.dropPickupLine(
        companyId,
        { kind: "pickupPinLine", label: `${PICKUP_PIN_GATE} line removed — no longer a linked outbound movement`, at, by: patch.updatedBy },
        id,
      );
      // Linked outbound again (e.g. turned back to Import): the line comes back.
      await this.ensurePickupLine(companyId, id);
      // Linked to another shipment: a PIN verified for the old shipment does not count.
      if (linkedAfter && m.shipmentId && shipmentAfter && shipmentAfter !== m.shipmentId) {
        await gateMovementRepository.resetPickupLine(id, companyId, shipmentAfter, "linked to another shipment — check the PIN again", {
          kind: "pickupPinLine",
          label: `${PICKUP_PIN_GATE} back to Pending — linked to another shipment`,
          at,
          by: patch.updatedBy,
        });
      }
    }
    return this.get(id, companyId);
  }

  // One transport leg's fields as a person changed them, merged into the legs as stored under the
  // row lock (user council W2, 20 Nov 2026; services/gateLegChange): a quick second field save, or
  // a second person, no longer undoes the first. As the general update, the grid's carrier /
  // driver / plate follow the leg the cargo moves on, and a plate entered after the release of a
  // linked record goes to the shipment.
  async updateLeg(id: string, companyId: string, userId: string, change: GateLegChange, role = "user") {
    const problem = legChangeProblem(change);
    if (problem) throw APIError.invalidArgument(problem);
    await this.load(id, companyId);
    const by = await this.userName(userId);
    let plateLater = false;
    await db.transaction(async (tx) => {
      const [m] = await gateMovementRepository.lockLive(tx, [id], companyId);
      if (!m) throw APIError.notFound("Gate movement not found");
      const stored = normalizeLegs(m.transportLegs);
      const transportLegs = mergeLegChange(stored, change);
      if (!transportLegs) throw APIError.failedPrecondition(TRIP_LEG_READ_ONLY);
      const leg = transportLegs.find((l) => l.leg === cargoLeg(m))!;
      const patch: Partial<NewGateMovementRecord> = { transportLegs, carrier: leg.company, driver: leg.driver, plate: leg.plate, updatedBy: by };
      const plateAfter = releasePlate({ handling: m.handling, plate: leg.plate, transportLegs });
      plateLater = !!m.shipmentId && !!m.impRelease && !!plateAfter.trim() && plateAfter !== releasePlate(m);
      await gateMovementRepository.update(id, companyId, patch, tx);
      // Each field that changed, with what it was as stored under this lock (mock test: History logged no leg edit).
      const logged = legEditEvents(stored, transportLegs, new Date().toISOString(), by);
      if (logged.length) await gateMovementRepository.appendEvents(id, companyId, logged, tx);
      await syncStockForMovement(tx, companyId, id, { by, why: "gate record changed" });
      if (plateLater) {
        await shipmentOutboxRepository.enqueue(tx, [outboxRow(m, "plate", m.impRelease ? "impRelease" : "gateOut", { plateNumber: plateAfter.trim() }, userId, role)]);
      }
    });
    if (plateLater) await deliverDue(id);
    return this.get(id, companyId);
  }

  // One gate checklist icon, merged into the stored checklist in SQL (user council, "Anything
  // new" 3, 20 Nov 2026): two quick clicks, or two people, no longer undo each other's icon.
  async setCheck(id: string, companyId: string, userId: string, change: GateCheckChange) {
    const problem = checkChangeProblem(change);
    if (problem) throw APIError.invalidArgument(problem);
    await this.load(id, companyId);
    const by = await this.userName(userId);
    await db.transaction(async (tx) => {
      // The icon's state as stored, under the row lock, so its History line says what it really was
      // (mock test: a checklist click left no trace); a click that changes nothing logs nothing.
      const [m] = await gateMovementRepository.lockLive(tx, [id], companyId);
      if (!m) throw APIError.notFound("Gate movement not found");
      const logged = checkEditEvents(m.checklist ?? {}, DEFAULT_CHECKLIST, { [change.key]: change.state }, new Date().toISOString(), by);
      const row = await gateMovementRepository.conditionalUpdate(
        id,
        companyId,
        {
          checklist: sql`${json(DEFAULT_CHECKLIST)} || COALESCE(${t.checklist}, '{}'::jsonb) || ${json({ [change.key]: change.state })}`,
          updatedBy: by,
        },
        logged.length ? logged : undefined,
        undefined,
        tx,
      );
      if (!row) throw APIError.notFound("Gate movement not found");
    });
    return this.get(id, companyId);
  }

  // "Use remeasured figures for the warehouse": the gate figures (pieces, gross kg, cbm) become
  // the totals of the position's remeasured lines — the warehouse's own figures only; the
  // shipment's cargo is never changed. Only on the lines as the client saw them
  // (`sectionVersion`), and not after the WH release. Logged with the old and new figures.
  async useRemeasured(id: string, companyId: string, userId: string, sectionVersion: number) {
    const m = await this.load(id, companyId);
    if (!m.warehouseTaskId) throw APIError.failedPrecondition("This gate record has no warehouse position");
    if (m.impRelease) throw APIError.failedPrecondition("The cargo is already released — the gate figures stay as released");
    const task = await gateMovementRepository.findTask(m.warehouseTaskId, companyId);
    if (!task) throw APIError.failedPrecondition("This gate record has no warehouse position");
    const section =
      (await warehouseSectionRepository.findByTask(task.id, "job", companyId)) ??
      (task.shipmentId ? await warehouseSectionRepository.findAdoptable(task.shipmentId, "job", companyId) : null);
    if (!section) throw APIError.failedPrecondition("No remeasured lines are saved for this position");
    const data = section.data && typeof section.data === "object" && !Array.isArray(section.data) ? (section.data as Record<string, unknown>) : {};
    let totals: RemeasureTotals;
    try {
      totals = remeasureTotals(data.remeasure_rows ?? "[]");
    } catch (err) {
      throw APIError.invalidArgument(inputMessage(err, "The remeasured lines cannot be read"));
    }
    if (!totals.pieces) throw APIError.failedPrecondition("No remeasured lines are saved for this position");
    const by = await this.userName(userId);
    const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
    const detail = `colli ${m.colli}→${totals.pieces} · kg ${fmt(m.weightKg)}→${fmt(totals.weightKg)} · cbm ${fmt(m.measureCbm)}→${fmt(totals.cbm)}`;
    const row = await db.transaction(async (tx) => {
      // The lines must still be the ones the client saw, and stay so until the figures are written.
      const [same] = await tx
        .select({ id: warehouseSectionTable.id })
        .from(warehouseSectionTable)
        .where(sql`${warehouseSectionTable.id} = ${section.id} AND ${warehouseSectionTable.version} = ${sectionVersion} AND ${warehouseSectionTable.deletedAt} IS NULL`)
        .for("share");
      if (!same) throw APIError.aborted("The remeasured lines changed meanwhile — reload and try again");
      const updated = await gateMovementRepository.conditionalUpdate(
        id,
        companyId,
        { colli: totals.pieces, weightKg: totals.weightKg, measureCbm: totals.cbm, updatedBy: by },
        [{ kind: "gateFiguresFromRemeasurement", label: "Gate figures set from the remeasurement", at: new Date().toISOString(), by, detail }],
        sql`${t.impRelease} IS NULL`,
        tx,
      );
      if (updated) await syncStockForMovement(tx, companyId, id, { by, why: "gate figures from the remeasurement" });
      return updated;
    });
    if (!row) throw APIError.failedPrecondition("The cargo was released meanwhile — the gate figures stay as released");
    return this.get(id, companyId);
  }

  // Saves the survey of one container (or the position when it has no container) for one
  // pass — receipt or release — and records who surveyed it and when. Damaged / lost are
  // capped to the pieces on the movement only when those are known (pieces > 0).
  async saveSurvey(id: string, companyId: string, userId: string, survey: GateSurveyInput, opts: StampOptions = {}) {
    return (await this.saveSurveyWithOutcome(id, companyId, userId, survey, opts)).movement;
  }

  // The survey save as the endpoint answers it. Floor mode may send it later than it was made
  // (offline queue, `recordedAt` = the time on the phone, logged as recorded offline). The latest
  // survey wins: a save older than the one stored for that container and pass changes nothing
  // ("newer_exists"), and the same request sent again is recognised by its id ("already_saved").
  async saveSurveyWithOutcome(
    id: string,
    companyId: string,
    userId: string,
    survey: GateSurveyInput,
    opts: StampOptions = {},
  ): Promise<{ movement: GateMovementItem; outcome: SurveyOutcome; notice: string }> {
    assertMaxChars(opts.evidenceReason, 500, "The reason");
    if (!SURVEY_PHASES.includes(survey.phase)) throw APIError.invalidArgument(`Survey phase must be one of: ${SURVEY_PHASES.join(", ")}`);
    const requestId = checkRequestId(opts.clientRequestId);
    const m = await this.load(id, companyId);
    const key = surveyPhaseKey(survey.phase);
    const passName = `${key}${survey.container ? `, ${survey.container}` : ""}`;
    const storedOf = (row: Pick<GateMovementRecord, "surveys">) =>
      row.surveys.find((e) => e.container === survey.container && surveyPhaseKey(e.phase) === key);
    const answer = async (stored: GateSurvey | undefined): Promise<{ movement: GateMovementItem; outcome: SurveyOutcome; notice: string }> => {
      const movement = await this.get(id, companyId);
      if (requestId && stored?.requestId === requestId) {
        return { movement, outcome: "already_saved", notice: `Survey (${passName}) was already sent from this phone` };
      }
      const when = stored?.surveyedAt ? pragueHhmm(new Date(stored.surveyedAt)) : "";
      return {
        movement,
        outcome: "newer_exists",
        notice: `A newer survey (${passName}) was saved${when ? ` at ${when}` : ""}${stored?.surveyedBy ? ` by ${stored.surveyedBy}` : ""} — this one was not applied`,
      };
    };
    if (requestId && storedOf(m)?.requestId === requestId) return answer(storedOf(m));
    // A pass already surveyed, of cargo that has left: saving over it is a manager's act with a reason (Owl Council 2, C6).
    // Once the cargo has left, the pass surveyed at position level (no container, as export cargo is surveyed at
    // receipt) is that pass for each container too: a container's first survey is not a fresh one (WHC-0984).
    const earlier = storedOf(m) ?? (survey.container && evidenceLocked(m) ? positionSurveyOf(m.surveys, key) : undefined);
    const lockRefusal = evidenceLockRefusal(`The survey (${passName})`, { locked: !!earlier && evidenceLocked(m), isManager: isManagerRole(opts.role ?? "user"), reason: opts.evidenceReason });
    if (lockRefusal) throw "denied" in lockRefusal ? APIError.permissionDenied(lockRefusal.denied) : APIError.failedPrecondition(lockRefusal.refused);

    const now = new Date();
    const at = opts.recordedAt ? acceptRecordedAt(opts.recordedAt, now, { requestId }) : now;
    const pieces = m.colli;
    const clamp = (n: number) => {
      const v = Math.max(0, Math.floor(n || 0));
      return pieces > 0 ? Math.min(v, pieces) : v;
    };
    const by = await this.userName(userId);
    const record: GateSurvey = {
      container: survey.container,
      phase: survey.phase,
      damaged: clamp(survey.damaged),
      lost: clamp(survey.lost),
      lines: normalizeSurvey({ ...survey, surveyedAt: "", surveyedBy: "" }).lines,
      driverNote: survey.driverNote,
      warehouseNote: survey.warehouseNote,
      surveyedAt: at.toISOString(),
      surveyedBy: by,
      ...(requestId ? { requestId } : {}),
    };
    // One statement replaces this container's survey of this pass, so two tablets saving
    // different containers (or passes) at once do not overwrite each other. It lands only while
    // the stored survey of that container and pass is not newer (and not this very request).
    const samePass = (e: SQL) => sql`(${e}->>'container' = ${survey.container}
        AND (CASE WHEN ${e}->>'phase' ~ '^Release' THEN 'release' ELSE 'receipt' END) = ${key})`;
    const kept = sql`COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(${t.surveys}) e
      WHERE NOT ${samePass(sql`e`)}), '[]'::jsonb)`;
    const notNewer = sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${t.surveys}) s
      WHERE ${samePass(sql`s`)}
        AND ((s->>'surveyedAt' ~ '^[0-9]{4}-' AND (s->>'surveyedAt')::timestamptz > ${at.toISOString()}::timestamptz)
          ${requestId ? sql`OR s->>'requestId' = ${requestId}` : sql``}))`;
    // A save over an earlier pass leaves what that pass said in History (C6: it was replaced with no trace).
    const replaced: GateEvent[] = earlier
      ? [
          {
            kind: SURVEY_REPLACED_EVENT,
            label: `Survey saved over the earlier one (${passName})`,
            at: now.toISOString(),
            by,
            detail: [
              `was ${earlier.container !== survey.container ? "(position level) " : ""}${earlier.damaged} damaged, ${earlier.lost} lost${earlier.surveyedBy ? ` by ${earlier.surveyedBy}` : ""}${earlier.surveyedAt ? ` at ${stampText(new Date(earlier.surveyedAt))}` : ""}`,
              `now ${record.damaged} damaged, ${record.lost} lost`,
              (opts.evidenceReason ?? "").trim() && evidenceLocked(m) ? `reason: ${(opts.evidenceReason ?? "").trim()}` : "",
            ]
              .filter(Boolean)
              .join(" · "),
          },
        ]
      : [];
    // "Survey saved" goes to History (and Charges to bill, which bills one survey however often it
    // was saved) for each phone send, and for the first save of this container and pass from a
    // computer. The computer's Survey tab saves on every field, so its later saves add no "Survey
    // saved" line (WC-0906); each of them still adds the "Survey saved over the earlier one" line above (C6).
    const saved: GateEvent[] = opts.recordedAt
      ? [{ kind: "surveySaved", label: `Survey saved (${passName})`, at: at.toISOString(), by, detail: offlineDetail(at, now), ...(requestId ? { requestId } : {}) }]
      : !earlier
        ? [{ kind: "surveySaved", label: `Survey saved (${passName})`, at: at.toISOString(), by }]
        : [];
    const events: GateEvent[] | undefined = saved.length || replaced.length ? [...saved, ...replaced] : undefined;
    const row = await gateMovementRepository.conditionalUpdate(id, companyId, { surveys: sql`${kept} || ${json([record])}`, updatedBy: by }, events, notNewer);
    if (!row) {
      const cur = await gateMovementRepository.findById(id, companyId);
      if (!cur) throw APIError.notFound("Gate movement not found");
      return answer(storedOf(cur));
    }
    const notice = opts.recordedAt ? `Survey (${passName}) saved — recorded offline at ${pragueHhmm(at)}` : "";
    return { movement: await this.get(id, companyId), outcome: "saved", notice };
  }

  // Any user may delete a record the gate never stamped (it moves to the archive, logged). A
  // stamped record is evidence: only a manager archives it, with a reason (gateAdminService).
  // `role`: the deleting user's, kept with the take-back of a typed day the shipment got.
  async remove(id: string, companyId: string, userId: string, role = "user") {
    const by = await this.userName(userId);
    // Not deleted (stamped meanwhile, or gone): the houses stay as they were.
    const notDeleted = new Error("not deleted");
    let row: GateMovementRecord | null = null;
    let takesBack = false;
    try {
      row = await db.transaction(async (tx) => {
        await releaseHousesForArchive(tx, [id], companyId, by, "the position was deleted");
        // The record as stored, with its shipment (after the houses: containers are locked before positions).
        const [m] = await gateMovementRepository.lockLive(tx, [id], companyId);
        const at = new Date().toISOString();
        const archived = await gateMovementRepository.archive(id, companyId, by, DELETED_NO_STAMPS, { kind: "deleted", label: "Deleted", at, by }, sql`NOT ${hasStampSql}`, tx);
        if (!archived) throw notDeleted;
        // A typed "Received in warehouse" day is no gate stamp, but it went to the shipment as its received day: it
        // goes with the record, as when the day is cleared (update) - still owed, cancelled; sent, taken back.
        if (m?.shipmentId) {
          const owed = await shipmentOutboxRepository.cancelForStamps(tx, m.id, companyId, [TYPED_DAY_STAMP]);
          const day = await voidedDayOnShipment(tx, m, owed, { userId, role }, "received", "the typed Received in warehouse date", at, by, "", "deleted");
          if (day.events.length) await gateMovementRepository.appendEvents(id, companyId, day.events, tx);
          takesBack = day.takesBack;
        }
        // Outbound cargo received by its typed date only has no stamp: its stock line closes here.
        await syncStockForMovement(tx, companyId, id, { by, why: "position deleted" });
        // Its dock slots stop holding the door (booked ones cancelled, one in progress completed), its open exceptions are closed (as when a position is removed).
        await dockSlotRepository.cancelForMovements(tx, [id], companyId, "gate record deleted");
        await gateExceptionRepository.closeForMovements(tx, [id], companyId, by, "Closed: the gate record was deleted");
        return archived;
      });
    } catch (err) {
      if (err !== notDeleted) throw err;
    }
    if (row) {
      // The day goes back at once; what fails is retried by the outbox and shown on the record.
      if (takesBack) await deliverDue(id);
      return;
    }
    const cur = await gateMovementRepository.findById(id, companyId);
    if (!cur) throw APIError.notFound("Gate movement not found");
    throw APIError.failedPrecondition("This record has gate stamps — a manager can archive it with a reason");
  }

  // Gate stamps. Each one is final (only a manager voids one, with a reason) and files an event;
  // documents are append-only, so an export receipt keeps its draft (shown as superseded). Each
  // stamp is one conditional UPDATE (the column is set only while still empty), so of two clerks
  // stamping at once exactly one wins and the shipment is written back once.
  // The first export arrival stamp (draft receipt or receipt) is the receipt at the gate:
  // it also stamps gate-in when that is still empty, so the shipment gets its received date.
  // What the stamp owes the linked shipment is stored in the outbox in the same transaction and
  // sent straight after; if Shipments cannot take it now, it is retried (shipmentOutbox.service).
  // `role` is the stamping user's role, kept with the outbox row for the delivery.
  async stamp(id: string, companyId: string, userId: string, kind: StampKind, role = "user", opts: StampOptions = {}) {
    return (await this.stampWithOutcome(id, companyId, userId, kind, role, opts)).movement;
  }

  // The stamp as the endpoint answers it. Floor mode (phones) may send the stamp later than it was
  // made (offline queue): `recordedAt` is the time on the phone, accepted within a sane window
  // (offline.ts) and never before the step it follows; the stamp, its log and the shipment's
  // received date then carry that time, and the log says when it was recorded and sent.
  // The WH release is never taken from the queue: its release gates and PIN are the server's.
  // With a `clientRequestId`, a stamp that is already there is an answer, not an error: the same
  // request sent again ("already_stamped"), or another clerk was first ("stamped_by_someone_else").
  // Without one, an existing stamp is refused as before.
  async stampWithOutcome(
    id: string,
    companyId: string,
    userId: string,
    kind: StampKind,
    role = "user",
    opts: StampOptions = {},
  ): Promise<{ movement: GateMovementItem; outcome: StampOutcome; notice: string }> {
    const requestId = checkRequestId(opts.clientRequestId);
    assertMaxChars(opts.paymentOverrideReason, 500, "The reason");
    assertMaxChars(opts.shipmentUnreadReason, 500, "The reason");
    if (opts.recordedAt && kind === "impRelease") {
      throw APIError.failedPrecondition("WH release needs a connection — it is checked against the release gates when it is stamped");
    }
    let m = await this.load(id, companyId);
    // Storage charged since the last clock run: "Storage settled" goes back to Pending first, so
    // the WH release checks it (storageSettled.ts).
    if (kind === "impRelease" && (await reopenStorageLine(m))) m = await this.load(id, companyId);
    const known = requestId ? stampConflict(m, kind, requestId) : null;
    if (known) return { movement: await this.get(id, companyId), ...known };
    let read = true;
    if (kind === "impRelease" && opts.freshShipment && m.shipmentId && !m.impRelease) {
      ({ read } = await this.followBeforeRelease(companyId, id));
      m = await this.load(id, companyId);
      // Reading the shipment takes a moment: the same request, or a colleague's, may have stamped it meanwhile.
      const meanwhile = requestId ? stampConflict(m, kind, requestId) : null;
      if (meanwhile) return { movement: await this.get(id, companyId), ...meanwhile };
    }
    const blocked = stampBlocked(m, kind, await this.stampContext(m, companyId));
    if (blocked) throw APIError.failedPrecondition(blocked);
    // Not "unavailable": the phone takes that for its own lost connection and drops the signed hand-over.
    const unread = read ? "" : (opts.shipmentUnreadReason ?? "").trim();
    if (!read && !isManagerRole(role)) throw APIError.failedPrecondition(SHIPMENT_NOT_READ);
    if (!read && unread.length < UNREAD_REASON_MIN) {
      throw APIError.failedPrecondition(`${SHIPMENT_NOT_READ}. As a manager you can release it all the same: give a reason (at least ${UNREAD_REASON_MIN} characters)`);
    }
    // Who takes the cargo (C12): asked before the money, so a refusal of the truck says that first.
    let announced: string[] = [];
    let noted: string[] = [];
    if (kind === "impRelease" && (opts.handover || opts.requireHandover)) {
      const section = isLinkedOutbound(m) ? await warehouseSectionRepository.findPickup(m.shipmentId!, companyId) : null;
      announced = announcedPlates(m, readPickup(section?.data).rows);
      // Nothing announced, but a plate noted on the record by hand: another truck than that one says why (Review 5, M4).
      noted = notedPlates(m, announced);
      const refusal = handoverRefusal(opts.handover, announced, noted);
      if (refusal) throw APIError.invalidArgument(refusal);
    }
    // The prepayment stop (services/releasePayment): the WH release sets the shipment's Warehouse Released, so a
    // job on prepayment that is not paid is refused to a user, and let out by a manager with a reason - recorded
    // on the record in the release's own update. Asked after the gates, so a release they hold says that first.
    // A release a manager approved on request lets it through too, for whoever stamps it (gateReleasePass): that
    // pass is used in Shipments before this write and given back when the write below stamps nothing.
    // A job Shipments released first (its Warehouse Released set by a manager's reason, or on an approval used in
    // Stock) is neither stopped again nor uses a pass: the record says so, and the day set there stays (Y6). When
    // that can't be read, the stop stands as before. A day the gate's own release wrote (this position's outbox,
    // e.g. a release voided since - a void never takes its day back) is not Shipments': the stop runs again.
    let paymentOverride: GateReleaseOverride | null = null;
    let released: ReleasedInShipments | null = null;
    let unchecked: UncheckedCause | null = null;
    if (kind === "impRelease" && m.shipmentId) {
      const gateDays = await shipmentOutboxRepository.sentReleasedDays(companyId, m.id, m.shipmentId);
      released = (await releasedInShipments(m.shipmentId, gateDays)) ?? null;
      if (!released) {
        const verdictOf = await gateReleaseVerdict(m.shipmentId, role, opts.paymentOverrideReason, storageNote(movementStorage(m)));
        const { check, verdict } = verdictOf;
        if ("refusal" in verdict) {
          const answer = await gateReleasePass(m.shipmentId, check, gateDays);
          if (answer?.released) released = answer.released;
          else if (answer?.override) paymentOverride = answer.override;
          else throw APIError.failedPrecondition(verdict.refusal);
        } else paymentOverride = verdict.override;
        // Let through while part of the payment could not be checked: said so, by a manager's reason or an approval
        // as well (P10) - not for a job Shipments released first, which nothing was checked for.
        if (!released) unchecked = verdictOf.unchecked ?? null;
      }
    }
    return this.stampWritten(id, companyId, userId, kind, role, opts, m, requestId, { paymentOverride, released, unchecked, announced, noted, unread });
  }

  // The stamp's own write, once its gates and the prepayment stop let it through (stampWithOutcome). A release on
  // prepayment let through (`paymentOverride`) is recorded with the release on the gate record and, through the
  // outbox in the same transaction, on the shipment (n27). A job Shipments released first (`released`, Y6) has
  // that said on the record instead, and its day is not sent. When nothing is stamped - the write failed, or
  // somebody else was first - an approved request used for it is given back (passBackOwed); once the stamp is
  // written, never.
  private async stampWritten(
    id: string,
    companyId: string,
    userId: string,
    kind: StampKind,
    role: string,
    opts: StampOptions,
    m: Awaited<ReturnType<GateMovementService["load"]>>,
    requestId: string | undefined,
    release: ReleaseDecision,
  ): Promise<{ movement: GateMovementItem; outcome: StampOutcome; notice: string }> {
    let written: Awaited<ReturnType<GateMovementService["stampTransaction"]>>;
    try {
      written = await this.stampTransaction(id, companyId, userId, kind, role, opts, m, requestId, release);
    } catch (err) {
      await this.passBackOwed(m, userId, role, release.paymentOverride);
      throw err;
    }
    const { row, owed, published, at, now } = written;
    if (!row) {
      // Someone else got there first (or the row is gone): report what the row says now. An approval used for this
      // release is given back - or closed, when somebody else's WH release of this record was first: the job is
      // released then, and the approval must not let a later release through that no manager approved. A release
      // made another way closes an approval nobody used (Shipments' closeUnused), but leaves one in use alone (review).
      const cur = await this.load(id, companyId).catch(async (err: unknown) => {
        await this.passBackOwed(m, userId, role, release.paymentOverride);
        throw err;
      });
      await this.passBackOwed(m, userId, role, release.paymentOverride, kind === "impRelease" && !!cur.impRelease);
      const raced = requestId ? stampConflict(cur, kind, requestId) : null;
      if (raced) return { movement: await this.get(id, companyId), ...raced };
      throw APIError.failedPrecondition(stampBlocked(cur, kind, await this.stampContext(cur, companyId)) ?? `${kind} could not be stamped — reload and try again`);
    }
    // (A Short opened with the receipt tells the shipment's people through the same outbox.)
    if (owed.length || (written.shortOpened && m.shipmentId)) await deliverDue(id);
    if (published) await deliverGateEvents(id);
    // An export receipt whose count differs, or whose condition is not Good, asks for the exception (as a tally tick does);
    // a Short one was opened with the receipt itself (Test Council S3-Q1), so it is told, not asked.
    const counted =
      kind === "expReceipt" && opts.receipt
        ? suggestionsNotice(receiptSuggestions(m.colli, opts.receipt.pieces ?? null, opts.receipt.condition ?? ""), m.colli, opts.receipt.condition ?? "", written.shortOpened)
        : "";
    const notice = [opts.recordedAt ? `${stampLabel(m, kind)} stamped ${pragueHhmm(at)} (recorded offline, sent ${pragueHhmm(now)})` : "", counted].filter(Boolean).join(" · ");
    return { movement: await this.get(id, companyId), outcome: "stamped", notice };
  }

  // An approved request used for a release that was not made is given back through the outbox (n27), retried
  // until Shipments takes it - not on the gate's stamp, so a stamp voided later cancels nothing of it. Only when
  // the outbox can't take it either, it is given back at once (releasePayment giveBackPass), or logged.
  // `releasedMeanwhile`: somebody else's WH release of the record was first - the approval is closed, not given back.
  private async passBackOwed(
    m: Awaited<ReturnType<GateMovementService["load"]>>,
    userId: string,
    role: string,
    override: GateReleaseOverride | null,
    releasedMeanwhile = false,
  ) {
    const payload = passBackPayload(override, releasedMeanwhile);
    if (!payload || !m.shipmentId) return;
    try {
      await db.transaction((tx) => shipmentOutboxRepository.enqueue(tx, [{ ...outboxRow(m, "passBack", "impRelease", payload, userId, role), stamp: "" }]));
    } catch (err) {
      log.warn(err, "warehouse: an approval to give back could not be put in the outbox; given back at once", { movementId: m.id });
      await giveBackPass(override, releasedMeanwhile);
      return;
    }
    await deliverDue(m.id);
  }

  // The stamp's transaction: the conditional update of its column with its events, the outbox rows it owes the
  // shipment and the gate events, and the stock line. `row` null when the update stamped nothing.
  private async stampTransaction(
    id: string,
    companyId: string,
    userId: string,
    kind: StampKind,
    role: string,
    opts: StampOptions,
    m: Awaited<ReturnType<GateMovementService["load"]>>,
    requestId: string | undefined,
    { paymentOverride, released, unchecked, announced = [], noted = [], unread = "" }: ReleaseDecision,
  ) {
    const now = new Date();
    const at = opts.recordedAt ? acceptRecordedAt(opts.recordedAt, now, { ...stampNotBefore(m, kind), requestId }) : now;
    const offline = opts.recordedAt ? { detail: offlineDetail(at, now) } : {};
    const by = await this.userName(userId);
    const evt = (k: string, label: string, own = false): GateEvent => ({
      kind: k,
      label,
      at: at.toISOString(),
      by,
      ...offline,
      ...(own && requestId ? { requestId } : {}),
    });
    let receiptFacts: ReceiptFacts | null = null;
    if (kind === "expReceipt") {
      try {
        receiptFacts = exportReceiptFacts(opts.receipt);
      } catch (err) {
        throw APIError.invalidArgument((err as Error).message);
      }
    }
    const toWarehouse = sql`CASE WHEN ${t.status} = 'Expected' THEN 'In Warehouse' ELSE ${t.status} END`;
    // Export arrival: gate-in too when it is still empty, logged before the stamp itself.
    const arrival = (own: GateEvent) => ({
      set: { gateIn: sql`COALESCE(${t.gateIn}, ${at.toISOString()}::timestamptz)` },
      events: sql`CASE WHEN ${t.gateIn} IS NULL THEN ${json([evt("gateIn", "Gate-in"), own])} ELSE ${json([own])} END`,
    });

    const written = await db.transaction(async (tx) => {
      let row: GateMovementRecord | null = null;
      switch (kind) {
        case "gateIn":
          row = await gateMovementRepository.conditionalUpdate(id, companyId, { gateIn: at, status: toWarehouse }, [evt(kind, gateInLabel(m), true)], sql`${t.gateIn} IS NULL`, tx);
          break;
        case "gateOut":
          row = await gateMovementRepository.conditionalUpdate(
            id,
            companyId,
            { gateOut: at },
            [evt(kind, STAMP_LABEL.gateOut, true)],
            sql`${t.gateOut} IS NULL AND ((${t.visit} <> 'výdej' AND ${t.handling} <> ${DOMESTIC}) OR ${t.impRelease} IS NOT NULL)`,
            tx,
          );
          break;
        case "impRelease": {
          // Its container (if any) and the position are locked first, so a stuffed mark or a tally
          // tick under way is seen by the release check below.
          await lockHouse(tx, id, companyId);
          // Who took the cargo (C12): kept on the record, and in words on the release's own history line.
          const handover = opts.handover ? handoverOf(opts.handover, announced, by, at, noted) : null;
          const own = evt(kind, STAMP_LABEL.impRelease, true);
          if (handover) own.detail = [own.detail, handoverWords(handover)].filter(Boolean).join(" · ");
          // The truck that really took the cargo (Test Council S5-16): its plate goes onto the record's OUT leg - read
          // under the lock just taken, so a leg saved meanwhile is kept; a leg a Trucking trip filled stays the trip's -
          // and, below, to the shipment with the released day (it was sent the announced plate, or none).
          const [cur] = handover ? await gateMovementRepository.lockLive(tx, [id], companyId) : [];
          const legsNow = cur ? normalizeLegs(cur.transportLegs) : null;
          const tookLegs = handover && legsNow?.some((l) => l.leg === "OUT" && !fromTrip(l) && l.plate !== handover.plate) ? legsNow.map((l) => (l.leg === "OUT" && !fromTrip(l) ? { ...l, plate: handover.plate } : l)) : null;
          row = await gateMovementRepository.conditionalUpdate(
            id,
            companyId,
            {
              impRelease: at,
              status: "Released",
              gateOut: sql`COALESCE(${t.gateOut}, ${at.toISOString()}::timestamptz)`,
              ...(handover ? { handover } : {}),
              ...(tookLegs ? { transportLegs: tookLegs, ...(cargoLeg(m) === "OUT" ? { plate: handover!.plate } : {}) } : {}),
              // An override still waiting for its second person is over once the cargo has left.
              overrideRequest: null,
            },
            // A manager's release of an unpaid prepayment job is recorded with the release, or not at all - and so is
            // the word that Shipments released the job first (Y6).
            [
              own,
              ...(unread ? [{ kind: SHIPMENT_NOT_READ_EVENT, label: `WH release: the shipment could not be read, customs and the B/L not checked again - reason: ${unread}`, at: at.toISOString(), by }] : []),
              ...(paymentOverride ? [gateOverrideEvent(paymentOverride, at.toISOString(), by)] : []),
              ...(released ? [releasedInShipmentsEvent(released, at.toISOString(), by)] : []),
              ...(unchecked ? [paymentUncheckedEvent(at.toISOString(), by, unchecked)] : []),
            ],
            sql`${t.impRelease} IS NULL AND ${armedSql} AND ${houseReleaseOkSql} AND ${looseReceivedOkSql}`,
            tx,
          );
          break;
        }
        case "expDraft": {
          const a = arrival(evt(kind, STAMP_LABEL.expDraft, true));
          row = await gateMovementRepository.conditionalUpdate(
            id,
            companyId,
            { ...a.set, expDraft: at, status: toWarehouse },
            a.events,
            sql`${t.expDraft} IS NULL AND ${t.handling} <> ${DOMESTIC}`,
            tx,
          );
          break;
        }
        case "expReceipt": {
          // Counted, its condition and its place, kept on the stamp's own line (W5): the stock line opens with them.
          const own: GateEvent & { receipt?: ReceiptFacts } = evt(kind, STAMP_LABEL.expReceipt, true);
          if (receiptFacts) {
            own.receipt = receiptFacts;
            own.detail = [countedText(receiptFacts.pieces, m.colli, receiptFacts.condition, receiptFacts.location), own.detail].filter(Boolean).join(" · ");
          }
          const a = arrival(own);
          row = await gateMovementRepository.conditionalUpdate(
            id,
            companyId,
            { ...a.set, expReceipt: at, status: toWarehouse },
            a.events,
            sql`${t.expReceipt} IS NULL AND ${t.expDraft} IS NOT NULL AND ${t.handling} <> ${DOMESTIC} AND ${reweighOkSql}`,
            tx,
          );
          break;
        }
      }
      if (!row) return { row, owed: [], published: 0, shortOpened: false };
      // An export receipt that came short opens its Short exception by itself, in the receipt's own transaction, as
      // the stripping tally does (Test Council S3-Q1, answer (b)): the cargo is held, so it is not stuffed until the
      // shortage is settled, and the shipment's people are told. Loaded here: the exceptions read gate records.
      const short = kind === "expReceipt" ? exportReceiptShort(m.colli, receiptFacts?.pieces) : 0;
      if (short > 0) {
        const { openExceptionInTx } = await import("./gateException.service");
        await openExceptionInTx(tx, id, companyId, by, {
          actor: { userId, role },
          type: "Short",
          pieces: short,
          note: `${RECEIPT_SHORT_NOTE}: ${receiptFacts!.pieces} of ${m.colli} colli counted`,
          source: "manual",
          createdAt: at,
          detail: ["Opened by the WH receipt", offline.detail].filter(Boolean).join(" · "),
        });
      }
      // The warehouse-gate-stamped event (Trucking listens): what this very update stamped into the
      // gate-in / gate-out columns, written to the event outbox in this transaction and published
      // after the commit — a stamp that rolls back never publishes.
      const published = await enqueueGateEvents(
        tx,
        {
          companyId,
          movementId: id,
          positionId: m.positionRef ? m.warehouseTaskId : null,
          wczRef: m.positionRef ?? "",
          shipmentId: m.shipmentId,
          userId,
          stampKind: kind,
          at,
          // Arrival: the gate-in of cargo coming into the hub — inbound cargo, or cargo brought by a
          // Trucking pick-up run (an outbound gate-in otherwise is the pick-up truck). Departure:
          // the cargo leaves — once, with the stamp that lets it go (gateEvents.ts).
          stamped: { gateIn: gateInIsArrival(m) && !m.gateIn && sameTime(row.gateIn, at), gateOut: stampDeparts(m, kind) },
        },
        role,
      );
      // Write back only what this very update stamped. Received means inbound cargo arriving: an
      // outbound (výdej) gate-in is the pickup truck, not a receipt. (A výdej gate-out of its own
      // happens only on an already released row whose release left the gate-out empty.)
      // Positions without a shipment have nothing to update. (Export gate-out writes nothing back
      // yet — an open decision.) The dates are the Prague day the stamp was made (recorded), so
      // cargo received offline before midnight keeps its day.
      const owed: NewShipmentOutboxRecord[] = [];
      if (m.shipmentId) {
        const date = pragueDate(at);
        if (sameTime(row.gateIn, at) && m.visit !== "výdej") {
          owed.push(outboxRow(m, "received", "gateIn", { warehouseReceivedDate: date, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) }, userId, role));
        }
        // The override of a release on prepayment, ahead of the released day (n27): the shipment's history has its
        // line first, and the write that sets the day then finds the approval used, not one to close unused.
        if (kind === "impRelease" && paymentOverride) owed.push(outboxRow(m, "override", kind, overrideOutboxPayload(paymentOverride), userId, role));
        // Let through unchecked (P17, P10): "Prepayment not checked" on the shipment, ahead of the day as an override is.
        if (kind === "impRelease" && unchecked) owed.push(outboxRow(m, "override", kind, uncheckedOutboxPayload(unchecked), userId, role));
        if ((kind === "impRelease" && sameTime(row.gateOut, at)) || (kind === "gateOut" && row.visit === "výdej")) {
          // Domestic cargo leaves on its OUT leg (the line haul), not on the truck that brought it.
          // ... and of a hand-over, the truck that took the cargo (S5-16), whatever was announced.
          const plate = (kind === "impRelease" && row.handover?.plate) || releasePlate(row);
          // Released in Shipments first (Y6): its day stays as set there; only the plate is sent. A day set there
          // after this read - while the row waits in the outbox, or before a výdej gate-out restamped after a void -
          // is kept too: the delivery reads it again before it sends the day (shipmentOutbox releasedPayloadToSend).
          if (kind === "impRelease" && released) {
            if (plate) owed.push(outboxRow(m, "plate", kind, { plateNumber: plate }, userId, role));
          } else owed.push(outboxRow(m, "released", kind, { warehouseReleasedDate: date, ...(plate ? { plateNumber: plate } : {}) }, userId, role));
        }
      }
      await shipmentOutboxRepository.enqueue(tx, owed);
      // The receipt opens the stock line (and bonded entry), the WH release closes them — in this
      // transaction, so a stamp and its stock line never drift apart (a replay changes nothing).
      await syncStockForMovement(tx, companyId, id, { by, at, why: stampLabel(m, kind) });
      return { row, owed, published, shortOpened: short > 0 };
    });
    return { ...written, at, now };
  }

  async refuse(id: string, companyId: string, userId: string, reason: string) {
    if (!reason.trim()) throw APIError.invalidArgument("A refusal reason is required");
    const m = await this.load(id, companyId);
    if (m.status === "Refused") throw APIError.failedPrecondition("Movement is already refused");
    if (m.impRelease) throw APIError.failedPrecondition("The cargo is already released — it can no longer be refused");
    const now = new Date();
    const by = await this.userName(userId);
    const refusalLog = `${hhmm(now)} · plate ${m.plate || "—"} · REFUSED: ${reason.trim()} · by ${by || "—"}`;
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      { status: "Refused", overridden: false, refusalLog },
      [{ kind: "refused", label: "Refused", at: now.toISOString(), by, detail: reason.trim() }],
      sql`${t.status} <> 'Refused' AND ${t.impRelease} IS NULL`,
    );
    if (!row) {
      const cur = await this.load(id, companyId);
      if (cur.impRelease) throw APIError.failedPrecondition("The cargo is already released — it can no longer be refused");
      throw APIError.failedPrecondition("Movement is already refused");
    }
    return this.get(id, companyId);
  }

  // "Ask for release": records that someone asked ops to clear the release gates. It changes
  // no gate by itself — the release still needs every gate OK (or a supervisor override).
  async requestRelease(id: string, companyId: string, userId: string) {
    const m = await this.load(id, companyId);
    if (m.impRelease) throw APIError.failedPrecondition("Movement is already released");
    // Cargo gone in its container is not released any more (WHC-2410): the job reads Left, its button is off.
    if (m.leftAt) throw APIError.failedPrecondition(LEFT_NO_RELEASE);
    // Nor is cargo that is not here yet, as Shipments refuses its own release request then.
    const house = (await houseContexts([m.id], companyId)).get(m.id);
    if (notArrived(m, house ? { tallyRequired: tallyRequired(house), gateInAt: house.container.gateInAt } : null)) throw APIError.failedPrecondition(NOT_ARRIVED_NO_RELEASE);
    const now = new Date();
    const by = await this.userName(userId);
    // The gates as the release reads them: transit cargo with an MRN is not waiting for Customs (review of C1).
    const pending = releaseGatesFor(m, m.releaseGates).filter((g) => g.s !== "OK").map((g) => g.g).join(", ");
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      { updatedBy: by },
      [{ kind: "releaseRequested", label: "Release requested", at: now.toISOString(), by, detail: pending || "all gates OK" }],
      sql`${t.impRelease} IS NULL AND ${t.leftAt} IS NULL`,
    );
    if (!row) {
      const cur = await this.load(id, companyId);
      throw APIError.failedPrecondition(cur.leftAt && !cur.impRelease ? LEFT_NO_RELEASE : "Movement is already released");
    }
    return this.get(id, companyId);
  }

  // "Ask for MRN number": records that someone asked for the customs MRN of this movement.
  async requestMrn(id: string, companyId: string, userId: string) {
    const m = await this.load(id, companyId);
    if (m.mrn.trim()) throw APIError.failedPrecondition("The MRN is already recorded");
    if (m.impRelease || m.leftAt) throw APIError.failedPrecondition(LEFT_NO_MRN);
    const now = new Date();
    const by = await this.userName(userId);
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      { updatedBy: by },
      [{ kind: "mrnRequested", label: "MRN requested", at: now.toISOString(), by, detail: m.customsMode }],
      sql`btrim(${t.mrn}, ${MRN_BLANKS}) = '' AND ${t.impRelease} IS NULL AND ${t.leftAt} IS NULL`,
    );
    if (!row) {
      const cur = await this.load(id, companyId);
      throw APIError.failedPrecondition(cur.mrn.trim() ? "The MRN is already recorded" : LEFT_NO_MRN);
    }
    return this.get(id, companyId);
  }

  // Supervisor-only: arms the release box whatever the other lines say - never past Customs (Q18
  // (b), 20 Nov 2026: a position not cleared by customs stays held) - keeping who, when,
  // a snapshot of the gates at that moment (in the override log, and as data on the history
  // event) and the mandatory reason. An exception opened later takes the override back
  // (gateException.service openExceptionInTx; Council Outlay 5, decision 14).
  // An override while the B/L or the pick-up PIN line is open needs a second person (Owl Council 2,
  // C12): the first call keeps the request and overrides nothing; a call by somebody else confirms
  // it, and the log names both. The person who asked cannot confirm. A request older than a day is
  // stale and a new one replaces it.
  async override(id: string, companyId: string, userId: string, reason: string) {
    if (!reason.trim()) throw APIError.invalidArgument("An override reason is required");
    const m = await this.load(id, companyId);
    const now = new Date();
    const by = await this.userName(userId);
    // The gates as the release read them at that moment (releaseGatesFor: transit cargo with an MRN
    // passes Customs); a line the transit rule passes also says what is stored (review of C1).
    const effective = releaseGatesFor(m, m.releaseGates);
    const request = liveOverrideRequest(m.overrideRequest, now);
    const step = overrideStep(twoPersonLinesOf(effective), request, userId);
    if (typeof step === "object") throw APIError.failedPrecondition(step.refused);
    // Each step writes only on the record as it was judged (review of Test Council system-26): the release lines read -
    // a B/L or PIN line set back meanwhile turns a one-manager override into one that needs a second person - and the
    // request read, so a request taken back or replaced meanwhile is not confirmed, nor written over unseen.
    const asRead = sql`${t.releaseGates} = ${JSON.stringify(m.releaseGates)}::jsonb AND ${m.overrideRequest ? sql`${t.overrideRequest} = ${JSON.stringify(m.overrideRequest)}::jsonb` : sql`${t.overrideRequest} IS NULL`}`;
    const changedMeanwhile = async () => {
      await this.load(id, companyId);
      return APIError.aborted("The release lines or the override request changed meanwhile — reload and try again");
    };
    if (step === "ask") {
      const lines = twoPersonLinesOf(effective);
      const asked: GateOverrideRequest = { byUserId: userId, by, at: now.toISOString(), reason: reason.trim(), lines };
      const event: GateEvent = { kind: "overrideAsked", label: "Override asked — a second person confirms", at: now.toISOString(), by, detail: `${lines.join(", ")} open · reason: ${reason.trim()}` };
      const row = await gateMovementRepository.conditionalUpdate(id, companyId, { overrideRequest: asked }, [event], asRead);
      if (!row) throw await changedMeanwhile();
      return this.get(id, companyId);
    }
    const asker = step === "confirm" && request ? ` · asked by ${request.by || "—"} (${request.reason}) · confirmed by ${by || "—"}` : "";
    const snapshot = effective
      .map((x, i) => (x.s === m.releaseGates[i].s ? `${x.g}: ${x.s}` : `${x.g}: ${x.s} (${x.note}; stored ${m.releaseGates[i].s})`))
      .join("; ");
    const overrideLog = `${stampText(now)} · OVERRIDE by ${by || "—"}${asker} · gates at moment of override: ${snapshot || "none"} · reason: ${reason.trim()}`;
    const event: OverrideEvent = {
      kind: "override",
      label: step === "confirm" ? "Supervisor override (two people)" : "Supervisor override",
      at: now.toISOString(),
      by,
      detail: `${reason.trim()}${asker}`,
      gates: effective.map(({ g, s }) => ({ g, s })),
      customsKept: true,
    };
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      { overridden: true, overrideLog, overrideRequest: null, status: sql`CASE WHEN ${t.status} = 'Refused' THEN 'In Warehouse' ELSE ${t.status} END` },
      [event],
      asRead,
    );
    if (!row) throw await changedMeanwhile();
    return this.get(id, companyId);
  }

  // Takes back an override still waiting for its second person: the one who asked, or a manager.
  async withdrawOverride(id: string, companyId: string, userId: string, role: string) {
    const m = await this.load(id, companyId);
    if (!m.overrideRequest) throw APIError.failedPrecondition("No override is waiting for a second person");
    if (m.overrideRequest.byUserId !== userId && !isManagerRole(role)) throw APIError.permissionDenied("Only who asked for the override, or a manager, takes it back");
    const by = await this.userName(userId);
    const event: GateEvent = { kind: "overrideWithdrawn", label: "Override request taken back", at: new Date().toISOString(), by, detail: `asked by ${m.overrideRequest.by || "—"}` };
    const row = await gateMovementRepository.conditionalUpdate(id, companyId, { overrideRequest: null }, [event], sql`${t.overrideRequest} IS NOT NULL`);
    if (!row) throw APIError.failedPrecondition("No override is waiting for a second person");
    return this.get(id, companyId);
  }

  // Ticks one release-gate line OK, or sets it back to Pending. Any user may, and each change
  // is logged with who and when. Customs follows the customs status and is never ticked by
  // hand, and neither is the B/L line of an import record linked to a shipment (it follows the
  // shipment's originals / telex release / delivery order); nothing changes once the WH release is stamped. The write only lands on the gates
  // as they were read, so two people ticking at once cannot lose each other's change.
  // The money lines ("Storage settled", "Charges") say how they are settled when ticked (Owl
  // Council 2, F6; services/lineSettlement): invoiced, with the invoice or line - or waived, by a
  // manager with a reason and the amount, kept for the month's waiver list.
  async setReleaseGate(id: string, companyId: string, userId: string, gate: string, ok: boolean, settle?: SettlementInput, role = "user") {
    assertMaxChars(settle?.reference, 100, "The invoice number");
    assertMaxChars(settle?.reason, 500, "The reason");
    if (/^customs$/i.test(gate)) throw APIError.invalidArgument("The Customs line follows the customs status");
    if (gate.trim().toLowerCase() === PICKUP_PIN_GATE.toLowerCase()) {
      throw APIError.invalidArgument(`The ${PICKUP_PIN_GATE} line is set by the PIN check at the gate`);
    }
    if (gate.trim().toLowerCase() === EXCEPTION_GATE.toLowerCase()) {
      throw APIError.invalidArgument(`The ${EXCEPTION_GATE} line follows the exceptions — resolve the exception to clear it`);
    }
    if (gate.trim().toLowerCase() === CANCELLED_GATE.toLowerCase()) throw APIError.invalidArgument(CANCELLED_FROM_SHIPMENT);
    const m = await this.load(id, companyId);
    if (m.impRelease) throw APIError.failedPrecondition("Movement is already released");
    // The B/L line of a linked import record follows its shipment, as Customs does (Owl Council 2, W4).
    if (gate === BL_GATE && blFollowsShipment(m)) throw APIError.failedPrecondition(BL_FROM_SHIPMENT);
    const line = m.releaseGates.find((x) => x.g === gate);
    if (!line) throw APIError.notFound(`No release gate "${gate}" on this movement`);
    const s: GateReleaseLine["s"] = ok ? "OK" : "Pending";
    // What is waived on the line and still stands (review B-M2): also on a line the storage clock set back
    // to Pending by itself - "back to Pending" did nothing there, so that waiver could never be taken back.
    const waived = isSettledGate(gate) ? waivedStanding(m.events, gate) : 0;
    const waiverStands = isSettledGate(gate) && waivedOnLine(m.events, gate);
    // Pending already with a waiver still standing: a manager's "back to Pending" is how it is taken back.
    if (line.s === s && !(s === "Pending" && waiverStands)) return this.get(id, companyId);
    // A waiver is a manager's, and so is taking it back (Test Council S4-04: anybody set a waived line
    // back to Pending and ticked it "invoiced", while the month's list still showed the waiver as given).
    if (!ok && isSettledGate(gate) && (isWaiverNote(line.note) || waiverStands) && !isManagerRole(role)) throw APIError.permissionDenied(waiverTakeBackDenied(gate));
    const now = new Date();
    const by = await this.userName(userId);
    let settled: Settlement | null = null;
    let settledDaysOverride: number | null = null;
    // The chargeable days the storage clock shows now: "nothing due" is true only at none (S4-06), and
    // the tick of "Storage settled" remembers them, so the line opens again when they grow (S4-Q2).
    const storage = gate === STORAGE_SETTLED_GATE ? movementStorage(m, now) : null;
    const chargeableDays = storage ? storage.chargeableDays : null;
    if (ok && isSettledGate(gate)) {
      // "Invoiced" on a selling line picked from the job's list: the server reads the line and writes its reference (S4-Q2).
      const picked = settle?.how === "invoiced" && settle.sellingId ? await pickedSellingLine(m.shipmentId, settle.sellingId) : null;
      // A job that has selling lines takes a picked one; a typed invoice number is a manager's (review B-M5).
      if (settle?.how === "invoiced" && !picked) {
        const typed = typedReferenceRefusal(gate, isManagerRole(role) ? null : await jobSellingLineCount(m.shipmentId), isManagerRole(role));
        if (typed) throw APIError.invalidArgument(typed);
      }
      // Not a line the warehouse added for another gate record of the job: it bills that record's work, and the days check below reads only this record's own line.
      const elsewhere = picked ? otherRecordLineRefusal(gate, picked.ref, m.id) : null;
      if (elsewhere) throw APIError.failedPrecondition(elsewhere);
      // The record's own storage charge settles the days it bills (with what was set aside as billed
      // elsewhere, or waived), not whatever the clock shows today: more days than that are put on the line or waived first.
      if (picked && storage && chargeableDays !== null && picked.ref === chargeRef(m.id, "storage")) {
        settledDaysOverride = storageDaysCovered({ days: chargeableDays, dailyCzk: storage.dailyCzk }, m.events, picked.lines);
        const short = storageLineShortRefusal(settledDaysOverride, chargeableDays);
        if (short) throw APIError.failedPrecondition(short);
      }
      const said = picked ? { ...settle, reference: picked.reference } : settle;
      const answer = settlementOf(gate, said, isManagerRole(role), chargeableDays);
      if ("denied" in answer) throw APIError.permissionDenied(answer.denied);
      if ("refused" in answer) throw APIError.invalidArgument(answer.refused);
      settled = answer.settlement;
    }
    // Settled: the line says how. Back to Pending: what it said is no longer true, so it goes (History keeps it).
    const note = settled ? { note: settlementNote(settled, by) } : !ok && isSettledGate(gate) ? { note: "" } : {};
    const releaseGates = m.releaseGates.map((x) => (x.g === gate ? { ...x, s, ...note } : x));
    const ticked: SettledTickEvent = {
      kind: "releaseGate",
      label: settled ? settlementLabel(gate, settled) : ok ? `${gate}: OK` : backToPendingLabel(gate),
      at: now.toISOString(),
      by,
      ...(settled?.how === "waived" ? { detail: settled.reason } : {}),
      // Taking back says what went with it: every waiver standing on the line (review B-M2).
      ...(!ok && waived > 0 ? { detail: waiverTakenBackDetail(waived) } : {}),
      ...(settled && chargeableDays !== null ? { days: settledDaysOverride ?? chargeableDays } : {}),
    };
    const tick: GateEvent[] = [ticked];
    if (settled?.how === "waived") tick.push(waiverEvent(gate, settled, now.toISOString(), by));
    // A two-person line set back to Pending takes a one-manager override in force with it, logged (review of Test
    // Council system-26): it was given while that line was clear.
    const fallsBack = !ok && TWO_PERSON_LINES.includes(gate) ? overrideClearedWithLine(gate, tick, overrideClearedByLine(gate, ticked.at, by)) : null;
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      { releaseGates, ...(fallsBack ? { overridden: fallsBack.overridden } : {}) },
      fallsBack ? fallsBack.events : tick,
      sql`${t.releaseGates} = ${JSON.stringify(m.releaseGates)}::jsonb AND ${t.impRelease} IS NULL`,
    );
    if (!row) throw APIError.aborted("The release gates changed meanwhile — reload and try again");
    return this.get(id, companyId);
  }

  // Logs a label print on the movement: the first one is "Label printed", every later one
  // "Label reprinted". One UPDATE that appends in SQL, so parallel prints each keep their
  // event and the first/reprint choice reads the log as it is at that moment.
  async labelPrinted(id: string, companyId: string, userId: string, copies: number) {
    if (!Number.isInteger(copies) || copies < 1 || copies > MAX_LABEL_COPIES) {
      throw APIError.invalidArgument(`Copies must be a whole number from 1 to ${MAX_LABEL_COPIES}`);
    }
    const at = new Date().toISOString();
    const by = await this.userName(userId);
    const detail = `${copies} label${copies === 1 ? "" : "s"}`;
    const event = (label: string): GateEvent => ({ kind: "labelPrinted", label, at, by, detail });
    const row = await gateMovementRepository.conditionalUpdate(
      id,
      companyId,
      {},
      sql`CASE WHEN ${t.events} @> '[{"kind":"labelPrinted"}]'::jsonb THEN ${json([event("Label reprinted")])} ELSE ${json([event("Label printed")])} END`,
    );
    if (!row) throw APIError.notFound("Gate movement not found");
    return this.get(id, companyId);
  }

  // The clerk types what the driver says; the answer is only match / no match.
  // A try is taken before the PIN is checked (and given back on a match), so parallel wrong
  // guesses never get more than MAX_PIN_TRIES and only the try that locks it logs the lock.
  // A matching PIN holds the last try for a moment before giving it back, so a check that
  // finds no try free waits a little (PIN_BUSY_WAITS) before it calls the PIN locked.
  // Outbound cargo of a position linked to a shipment is checked against the shipment's pick-up
  // PIN instead (see verifyPickupPin); every other movement keeps its own gate PIN.
  async verifyPin(id: string, companyId: string, userId: string, pin: string) {
    const m = await this.load(id, companyId);
    if (isLinkedOutbound(m)) return this.verifyPickupPin(m, companyId, userId, pin);
    let taken = await gateMovementRepository.takePinTry(id, companyId, MAX_PIN_TRIES);
    for (let wait = 0; !taken; wait++) {
      const m = await this.load(id, companyId);
      if (!m.pinHash) return { result: "no_pin" as const, tries: m.pinTries };
      if (wait >= PIN_BUSY_WAITS) {
        if (m.pinTries >= MAX_PIN_TRIES) return { result: "locked" as const, tries: m.pinTries };
        throw APIError.unavailable("The PIN check is busy — try again");
      }
      await new Promise((r) => setTimeout(r, 30));
      taken = await gateMovementRepository.takePinTry(id, companyId, MAX_PIN_TRIES);
    }
    if (await verify(taken.pinHash, pin.trim())) {
      await gateMovementRepository.refundPinTry(id, companyId);
      return { result: "match" as const, tries: taken.pinTries - 1 };
    }
    if (taken.pinTries < MAX_PIN_TRIES) {
      await this.logPinMiss(id, companyId, userId, MAX_PIN_TRIES - taken.pinTries);
      return { result: "no_match" as const, tries: taken.pinTries };
    }
    await gateMovementRepository.conditionalUpdate(id, companyId, {}, [
      { kind: "pinLocked", label: "PIN locked after 3 failed attempts", at: new Date().toISOString(), by: await this.userName(userId) },
    ]);
    return { result: "locked" as const, tries: taken.pinTries };
  }

  // The driver's PIN against the pick-up PIN operations made in Shipments. Same try rules as the
  // gate PIN, but the tries belong to the PIN (the section), not to the gate row, so several gate
  // rows of one shipment still get three tries in all. A match sets the Pick-up PIN line OK, logged
  // with who and when — unless operations made a new PIN meanwhile.
  private async verifyPickupPin(m: GateMovementRow, companyId: string, userId: string, pin: string) {
    const shipmentId = m.shipmentId!;
    let taken = await warehouseSectionRepository.takePickupPinTry(shipmentId, companyId, MAX_PIN_TRIES);
    for (let wait = 0; !taken; wait++) {
      const p = readPickup((await warehouseSectionRepository.findPickup(shipmentId, companyId))?.data);
      if (!hasPickupPin(p)) return { result: "no_pin" as const, tries: p.pinTries };
      if (wait >= PIN_BUSY_WAITS) {
        if (p.pinTries >= MAX_PIN_TRIES) return { result: "locked" as const, tries: p.pinTries };
        throw APIError.unavailable("The PIN check is busy — try again");
      }
      await sleep(30);
      taken = await warehouseSectionRepository.takePickupPinTry(shipmentId, companyId, MAX_PIN_TRIES);
    }
    const now = new Date();
    const key = pickupPinKey();
    if (pickupPinMatches(taken, pin, key)) {
      await warehouseSectionRepository.refundPickupPinTry(shipmentId, companyId, taken.pinId);
      // A plain PIN stored before hashing is hashed now that it has been checked.
      if (!taken.pinHash) {
        await warehouseSectionRepository.hashLegacyPickupPin(shipmentId, companyId, taken.pinId, hashPickupPin(key, taken.pinId, taken.pin));
      }
      const by = await this.userName(userId);
      const outcome = await warehouseSectionRepository.withPickupLock(shipmentId, companyId, async (tx) => {
        const cur = readPickup((await warehouseSectionRepository.findPickup(shipmentId, companyId, tx))?.data);
        if (cur.pinId !== taken.pinId) return "renewed" as const;
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          { releaseGates: setPickupLineSql({ g: PICKUP_PIN_GATE, s: "OK", note: `verified ${hhmm(now)} · by ${by || "—"}` }) },
          [{ kind: "pickupPinVerified", label: PICKUP_PIN_GATE, at: now.toISOString(), by }],
          // Still linked to the shipment whose PIN was checked (not relinked meanwhile).
          sql`${t.impRelease} IS NULL AND ${linkedOutboundCond} AND ${linkedToShipmentCond(shipmentId)}`,
          tx,
        );
        return row ? ("set" as const) : ("unchanged" as const);
      });
      if (outcome === "renewed") throw APIError.aborted("The pick-up PIN was renewed meanwhile — ask the driver for the new PIN");
      // Not written: already released (nothing left to set), or no longer linked outbound.
      if (outcome === "unchanged") {
        const cur = await this.load(m.id, companyId);
        if (!cur.impRelease && isLinkedOutbound(cur)) throw APIError.aborted("The movement changed meanwhile — reload and try again");
      }
      return { result: "match" as const, tries: taken.pinTries - 1 };
    }
    if (taken.pinTries < MAX_PIN_TRIES) {
      await this.logPinMiss(m.id, companyId, userId, MAX_PIN_TRIES - taken.pinTries);
      return { result: "no_match" as const, tries: taken.pinTries };
    }
    await gateMovementRepository.conditionalUpdate(m.id, companyId, {}, [
      {
        kind: "pinLocked",
        label: "Pick-up PIN locked after 3 failed attempts — operations must make a new PIN",
        at: now.toISOString(),
        by: await this.userName(userId),
      },
    ]);
    return { result: "locked" as const, tries: taken.pinTries };
  }

  // A wrong PIN is logged (never the PIN itself) with the tries left; the try that locks the PIN
  // logs the lock instead.
  private async logPinMiss(id: string, companyId: string, userId: string, left: number) {
    await gateMovementRepository.appendEvents(id, companyId, [
      { kind: "pinCheckFailed", label: `PIN check: no match — ${left} ${left === 1 ? "try" : "tries"} left`, at: new Date().toISOString(), by: await this.userName(userId) },
    ]);
  }

  // Managers and users (not the warehouse account) make the pick-up PIN in Shipments: six digits from
  // a secure random source. A new one replaces the old at any time (Owl Council 2, S8: a lost PIN
  // could be re-made only after three wrong tries locked it, so the floor typed three wrong PINs on
  // purpose); the old one stops working at once, the tries start again and the Pick-up PIN line of
  // the shipment's open gate rows goes back to Pending, logged. The PIN itself is never logged.
  // The PIN is returned here, once; only its hash is stored.
  // `pinSeen`: when the PIN the caller's page shows was made ("" for none; left out by a page still open
  // from before it was sent). A PIN made meanwhile is refused: from a page that knew nothing of it, a second
  // one stopped the first without a word to whoever had given it to the haulier (SHP-2540).
  async generatePickupPin(shipmentId: string, companyId: string, userId: string, pinSeen?: string) {
    if (!shipmentId.trim()) throw APIError.invalidArgument("A shipment is required");
    // Checked before it reaches SQL: Postgres answers a non-uuid in a uuid column with an error.
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    // A pick-up row is made only for a live shipment of this company.
    await assertShipmentExists(shipmentId);
    const at = new Date().toISOString();
    const by = await this.userName(userId);
    const pin = newPickupPin();
    const pinId = randomUUID();
    const res = await warehouseSectionRepository.setPickupPin(
      shipmentId,
      companyId,
      { pinHash: hashPickupPin(pickupPinKey(), pinId, pin), pinId, at, by },
      (tx, kind) =>
        gateMovementRepository.resetPickupLineForShipment(
          tx,
          shipmentId,
          companyId,
          kind === "renewed" ? "new PIN generated — check again" : "waiting for the driver's PIN",
          kind === "renewed"
            ? { kind: "pickupPinRenewed", label: "New pick-up PIN generated in Shipments — the old one no longer works", at, by }
            : { kind: "pickupPinCreated", label: "Pick-up PIN generated in Shipments", at, by },
        ),
      (stored) => {
        const refusal = pinMadeMeanwhile(stored, pinSeen);
        if (refusal) throw APIError.aborted(refusal);
      },
    );
    log.info("warehouse: pick-up PIN generated", { shipmentId, kind: res.kind, by });
    return { row: res.row, pin };
  }
}

export type StampKind = "gateIn" | "gateOut" | "impRelease" | "expDraft" | "expReceipt";

export const gateMovementService = new GateMovementService();
