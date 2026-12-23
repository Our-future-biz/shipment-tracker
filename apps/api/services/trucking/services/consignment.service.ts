import { randomUUID } from "node:crypto";
import { acrossMonthsText, jobDelivery } from "../lib/jobDelivery";
import { cleanStopTimes } from "../lib/stopTimes";
import { sameValue, stableJson } from "../lib/sameValue";
import { returnStop, type ReturnRecord } from "../lib/tripCharges";
import { czHolidays } from "../lib/czHolidays";
import type { Lane } from "../lib/stopDays";
import { stopDaysOff } from "../lib/stopHolidays";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, quotes, shipments, warehouse } from "~encore/clients";
import { db, inTx, type Tx } from "../db/db";
import { consignmentRepository, type WorklistFilter, STAMP_COLUMNS, type ConsignmentValues } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { truckingOutboxRepository, type TruckingOutboxInput } from "../repositories/truckingOutbox.repository";
import { appendEvent, hasEvent, listEvents } from "../repositories/event.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { claimAgainstShown, noShowChoice } from "./exceptionTargets";
import type { NewTruckingLegRecord, TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingOutboxKind } from "../schemas/truckingOutbox.schema";
import type { TruckingOutboxPayloads } from "../lib/outboxPayload";
import type { TruckingEventKind } from "../schemas/truckingEvent.schema";
import type {
  ConsignmentCounts,
  ConsignmentDetail,
  ConsignmentFields,
  ConsignmentListItem,
  ConsignmentNotice,
  ConsignmentScope,
  ConsignmentStatus,
  ConsignmentView,
  HubAddress,
  InternalPriceView,
  LegKind,
  PriceLine,
  PriceSnapshot,
  PricedSide,
  PromiseCause,
  RateRequest,
  ServiceLevelCode,
  StampKind,
  Stop,
  LoadInput,
  StopInput,
  TariffScope,
  HaulierIssue,
} from "../interfaces/interfaces";
import type { WarehouseExceptionItem } from "../interfaces/avizace.interfaces";
import type { QuoteRoadPricing } from "../../quotes/interfaces/interfaces";
import { addDays, businessDay, businessInstant, businessMinutes, businessTime, isRealYmd } from "../../../lib/businessDate";
import { isLate } from "../../../lib/roadWork";
import { isScreeningHit } from "../../../lib/screening";
import { confirmStopsOf } from "./haulier.service";
import { haulierHit, hitWords, screeningsOf } from "./screeningRead";
import { screeningFactsOf } from "../lib/signalFacts";
import { coverRefusal } from "../lib/cover";
import { tripCoverOf } from "./cover.service";
import { signalFactsOf } from "./signalFacts.service";
import { handlersOfJobs } from "./jobHandler";
import { promisedHourOf } from "../lib/settingsRules";
import { addWorkingDays, nextWorkingDay } from "../../../lib/workingDays";
import { isUuid } from "../../../lib/uuid";
import type { Actor } from "../../../lib/rbac";
import { sameSalesReference } from "../../../lib/salesReference";
import {
  agreedPriceChanged,
  BEFORE_PICKUP,
  cancelChargesNotice,
  cleanFields,
  cleanPodCheck,
  cleanReason,
  consignmentStatus,
  HUB_NOTED_DAMAGE,
  lastPricedBy,
  marginOf,
  ORDER_CHANGED_HAULIER,
  ORDER_CHANGED_SEND_FIRST,
  goodsValueMissing,
  ORDER_ON_HOLD_HAULIER,
  orderChangeKeys,
  orderChangesOf,
  promiseIsFinal,
  promiseMove,
  promiseStateOf,
  cleanPromiseCause,
  MAX_REASON,
  OWN_MARGIN,
  ownMargin,
  POD_ALREADY_CHECKED,
  POD_CLEAN_REASON_NEEDED,
  POD_FILE_CHANGED,
  POD_NO_FILE_REASON_NEEDED,
  hasPodReason,
  podCheckRefusal,
  podRemarksException,
  STAMP_KINDS,
  STAMP_LABEL,
  stampRefusal,
  stampTime,
  tripStatus,
  truckingRefYear,
  voidNeedsManager,
  voidRefusal,
  type ConsignmentFacts,
  type PodCheckValues,
} from "../lib/consignmentRules";
import { chargedExceptionsCzk, detail, eventItem, factsOf, judgedItem, moneyOf, type BookingMoney } from "../lib/consignmentView";
import type { ConsignmentSignal } from "../lib/consignmentSignals";
import type { ScreeningRead } from "../lib/haulierScreening";
import { internalRepository } from "../repositories/internal.repository";
import { unreversed } from "../lib/internalBilling";
import { haulierClaims, type ClaimTarget } from "../lib/haulierClaims";
import { buyCosts, consignmentSourceRef, differenceLabel, internalSourceRef, legSourceRef, noCosts, partnerLegCosts, sellCosts, tripSourceRef } from "../lib/truckingLinks";
import { departmentPlan, isInternalDepartment, ROAD_DEPARTMENT, type DepartmentPlan } from "../lib/internalRules";
import { avizacePending, exceptionItem, exceptionLineText, podMissing } from "../lib/avizaceRules";
import { exceptionNoticeOf } from "../lib/exceptionNotice";
import { cleanLtlChoice, hubPlace, LEG_SEQ, legEnds, legKindsFor, ltlPromise, ltlStampRefusal, ltlStatus, type LtlChoice, hubIsSet } from "../lib/ltlRules";
import { ltlFactsOf, ltlLegsOf, partnerIdsOf } from "../lib/ltlView";
import { isPriced, promise, roundToStep, showPostcode } from "../lib/rateEngine";
import { fuelLabel } from "../../../lib/roadLines";
import { fuelRepriced } from "../lib/fuelAtBooking";
import { tariffRepository } from "../repositories/tariff.repository";
import { fuelIndexService } from "./fuelIndex.service";
import { formatDay } from "../lib/format";
import { LINK_DAYS_AFTER_PICKUP, linkExpiry } from "../lib/haulierToken";
import { carriedApproval, quoteBookingRefusal, quoteCoverKey, quoteLaneRefusal, quoteRefusal, quoteSellLines, quoteStateRefusal, type QuoteFacts } from "../lib/quoteRules";
import { constraintOf, isUniqueViolation } from "../../../lib/db/errors";
import { isManager, requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { answerOf, marginAnsweredAt, noteAuthorOf } from "../lib/managersApprovals";
import { approvalNoteRepository } from "../repositories/approvalNote.repository";
import { eurRate, rateService } from "./rate.service";
import { settingsService } from "./settings.service";
import { addUnsentReasons, deliverDue } from "./truckingOutbox.service";
import { SOON_WORKING_DAYS, STALE_PENDING_MINUTES } from "../lib/managersLimits";
import { ltlTrips } from "./ltlTrips";
import { customerDelivery } from "../lib/customerDelivery";
import { lockTripCargo } from "./lockOrder";
import { internalBillingService, type InternalPrice } from "./internalBilling.service";
import { confirmationKept, keepingConfirmation } from "../lib/orderCopies";

/** A POD check with the internal job's charge worked out before the transaction (Review 4, B lock minor 1). */
type PricedPodCheck = PodCheckValues & { internalPrice?: InternalPrice };

// Consignments: create (with a Shipments job, made when there is none), price (tariff, quote or
// an agreed price, never recomputed silently), edit, cancel, approve a low margin, and the stamps
// of the lifecycle. Every write and its event (and what it owes the job) go in one transaction;
// what is owed to Shipments and Invoicing is delivered afterwards through the outbox.

export const CONSIGNMENT_CONFLICT = "The consignment was changed by someone else. Reload and try again.";
const HOLIDAY_WINDOW_DAYS = 45;
const bad = (message: string) => APIError.invalidArgument(message);

// Express fixed date gives no date of its own (rateEngine): the delivery day agreed with the
// customer is asked when the consignment is booked and is its promised date, so the "Delivery
// today" tile, the lateness warnings and the job's Planned Delivery see it (User Council Q13).
const FIXED_LEVEL: ServiceLevelCode = "EXP_FIXED";

/**
 * The fixed delivery date of an Express fixed date order, checked; null for every other level.
 * `missingAllowed`: the consignment was booked before the agreed day was asked (an older Express
 * fixed date one has none) - its edits, and the pick-up date Shipments pushes, pass while the day
 * is still missing; Needs attention asks for it (mock council R24, X-4). A day given is checked.
 */
export function fixedDeliveryOf(level: ServiceLevelCode | null, raw: unknown, pickupDate: string, missingAllowed = false): string | null {
  if (level !== FIXED_LEVEL) return null;
  if (raw === null || raw === undefined || raw === "") {
    if (missingAllowed) return null;
    throw bad("Express fixed date needs the fixed delivery date agreed with the customer");
  }
  if (typeof raw !== "string" || !isRealYmd(raw)) throw bad("The fixed delivery date must be a date like 2026-12-31");
  if (raw < pickupDate) throw bad("The fixed delivery date cannot be before the pick-up date");
  return raw;
}

// The rate engine's reasons a tariff cannot price that an agreed price gets round: no zone, no
// price for the level or zone, above the top band, no valid version, no ČNB rate (rateEngine.ts,
// rate.service.ts). A reason that asks for input ("Nothing to charge: give the pallet places") is
// cured by filling it in, so it gets no advice of its own (mock council S6-3).
const AGREED_PRICE_REASONS = [
  /^No zone for postcode /,
  / has no .+ prices?( for zone .+)?$/,
  /^Above the top band/,
  / has no version valid on /,
  /^Neither .+ sell list has a version valid on /,
  /^No ČNB rate for /,
];

/**
 * A booking the tariff cannot price: the reason and what to do instead (User Council T2). Said here,
 * not in the rate engine: the Rate calculator and the Sales quote have no agreed price, and the
 * coverage gaps are counted by the reason as it reads.
 */
export function tariffRefusal(reason: string): string {
  if (/^No Standard (FTL|LTL) sell list$/.test(reason)) return `${reason}: add a Standard sell tariff under Tariffs or use Agreed price`;
  if (AGREED_PRICE_REASONS.some((r) => r.test(reason))) return `${reason}: use Agreed price instead`;
  return reason;
}

/** Why the Internal tariff cannot price a lane: it prices CZ → CZ on a service level only (a Sea Export truck to Hamburg is not). */
export const INTERNAL_NEEDS_TARIFF = "the Internal tariff prices Czech pick-up and delivery postcodes on a service level only";

/**
 * The notice of an internal consignment booked or priced again with no Internal tariff price (Owl Council 3, D20: never the
 * customer's price instead). It is booked all the same - a booking for another department is not refused for want of a
 * tariff - and its charge is "Not priced" at the POD check, as before, until a manager adds an Internal tariff.
 */
export function internalNotPricedNotice(consignmentId: string, jobNumber: string, why: string, at: Date): ConsignmentNotice {
  return {
    key: `internal-price:${consignmentId}`,
    code: "INTERNAL_NOT_PRICED",
    text: `Job ${jobNumber} belongs to another department and the Internal tariff gives no price: ${why}. The internal charge is "Not priced" at the POD check unless a manager adds or activates an Internal tariff under Tariffs - then Edit → Price again`,
    at: at.toISOString(),
  };
}

/**
 * The fields of a create or an update, checked; the fixed delivery date is kept only for Express
 * fixed date - and while the level is not known yet: priced from a quote with no level of its own,
 * the consignment takes the quote's, which may be Express fixed date. The level the price gives
 * then decides (price): the day is checked for Express fixed date and ignored for the others.
 */
function fieldsOf(input: ConsignmentFields, olderAdrAsStored = false, storedAdrClass: string | null = null): ConsignmentFields {
  const f = cleanFields(input, olderAdrAsStored, storedAdrClass);
  const levelFromQuote = !f.serviceLevel && f.price.source === "QUOTE";
  return { ...f, fixedDeliveryDate: f.serviceLevel === FIXED_LEVEL || levelFromQuote ? (input.fixedDeliveryDate ?? null) : null };
}

/** A quote's approval carried to the booking names the manager as the booking's own approvals do: the quote keeps the e-mail. */
async function namedApproval<T extends { byUserId: string; byName: string }>(a: T | null): Promise<T | null> {
  return a ? { ...a, byName: (await userName(a.byUserId)) || a.byName } : null;
}

/**
 * A level switched off in Settings is not booked, nor moved to: the screen offers only the active ones. A consignment
 * already on one keeps it (an edit that leaves the level is not asked), and is priced and planned on it as ever.
 */
async function assertLevelOffered(companyId: string, level: ServiceLevelCode | null): Promise<void> {
  if (!level) return;
  const setting = (await settingsService.get(companyId)).serviceLevels?.find((l) => l.code === level);
  if (setting && !setting.active) throw APIError.failedPrecondition(`Service level ${setting.label || level} is not offered: it is switched off in Settings`);
}

// One live consignment per quote, however it is priced (decision 10): from the quote, or at an
// agreed or tariff price that names it.
const quoteTaken = (quoteNumber: string, ref: string) => APIError.alreadyExists(`Quote ${quoteNumber} is already on consignment ${ref}: one consignment per quote`);
// Two bookings naming one quote at the same moment: the unique index keeps one.
const isQuoteTaken = (err: unknown) => isUniqueViolation(err) && constraintOf(err) === "trucking_consignment_quote_unique";
const quoteTakenMeanwhile = (quoteNumber: string | null) =>
  APIError.alreadyExists(`Quote ${quoteNumber ?? ""} is already on another consignment: one consignment per quote`);

export interface ConsignmentCreateInput extends ConsignmentFields {
  /** null = a Road / Domestic job is created */
  shipmentId: string | null;
  customerId: string;
}

export interface ConsignmentUpdateInput extends ConsignmentFields {
  version: number;
  /** Price again from the price source; otherwise the stored price stays (a changed agreed price is taken as given) */
  reprice: boolean;
  /** Why the promised delivery day moves - required when it does (Owl Council 3, D11: the first promise is kept) */
  promiseReason?: string;
  /** Who asked for the move: CUSTOMER, US, HAULIER or CORRECTION (Test Council S9-Q1); nothing = it counts against us */
  promiseCause?: string;
}

export interface ConsignmentListQuery {
  status?: ConsignmentStatus;
  view?: ConsignmentView;
  search?: string;
  shipmentId?: string;
  customerId?: string;
  /** FTL or LTL only (Trucking → Managers' switch); both when left out */
  scope?: ConsignmentScope;
  /** 1-based; the worklist is listed a page at a time (Owl Council 3, T4) */
  page?: number;
  pageSize?: number;
}

/** A page of the worklist, and what its hints say beside it (the controller's TruckingConsignmentListResponse). */
export interface ConsignmentListAnswer {
  consignments: ConsignmentListItem[];
  counts: ConsignmentCounts;
  total: number;
  page: number;
  pageSize: number;
  /** Whether the public holidays at the stops abroad were read: false, a stop on one is not flagged, and the list says so */
  stopDaysKnown: boolean;
  /** How many working days ahead the ADR and Express views look (lib/managersLimits SOON_WORKING_DAYS) */
  soonDays: number;
}

/** A worklist page: the default, and the most one call lists. */
export const WORKLIST_PAGE = 500;
export const WORKLIST_PAGE_MAX = 1000;

/** What a pricing gives a consignment. */
interface Priced {
  sell: PriceSnapshot;
  /** The cheapest usable buy price found (for the margin before a trip has its own) */
  estBuyCzk: number | null;
  serviceLevel: ServiceLevelCode | null;
  promisedDate: string | null;
  chargeableKg: number | null;
  /** The quote priced from, as Sales numbers it now (the one stored: it is what one quote prices once by). */
  quoteNumber?: string;
  /** The quote itself, when priced from one: its manager's margin approval carries (Owl Council 3, S10) */
  quote?: QuoteFacts;
}

/**
 * A booking's price: from its source, or - an internal one the Internal tariff cannot price (D20) - none, with why
 * (`notPriced`): it is booked with no sell, no margin or floor is checked, and a notice says so.
 */
type BookingPrice = Priced | (Omit<Priced, "sell"> & { sell: null; notPriced: string });

/** An outbox row owed by a change, sent as `actor`. */
export const owed = <K extends TruckingOutboxKind>(
  actor: Pick<Actor, "userID" | "role">,
  c: { id: string; shipmentId: string },
  kind: K,
  payload: TruckingOutboxPayloads[K],
): TruckingOutboxInput => ({
  consignmentId: c.id,
  shipmentId: c.shipmentId,
  kind,
  payload,
  actingUserId: actor.userID,
  actingRole: actor.role,
});

const today = () => businessDay(new Date());

/** Who writes on behalf of a change: a user, or the system under a user's or the service's identity. */
type BillingActor = Pick<Actor, "userID" | "role" | "companyID">;

const DEPARTMENT_PAGE = 200;
const BASICS_MAX = 500;

/**
 * The departments of jobs as Shipments has them now, by id (a job it no longer has is left out).
 * Asked as `actor`: a haulier's POD (the link, the portal) comes with no signed-in user whose auth
 * Encore could pass along, and without it Shipments refuses the call - the POD then froze the
 * department the consignment had before.
 */
async function jobDepartments(actor: BillingActor, shipmentIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(shipmentIds)];
  const out = new Map<string, string>();
  const as = { authData: { userID: actor.userID, companyID: actor.companyID, role: actor.role } };
  for (let i = 0; i < ids.length; i += BASICS_MAX) {
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: ids.slice(i, i + BASICS_MAX) }, as);
    for (const j of found) out.set(j.id, j.department ?? "");
  }
  return out;
}

/** Below the floor and waiting for a manager's answer. */
const marginWaits = (m: { belowFloor: boolean; marginApproved: boolean; marginRefused: boolean }) => m.belowFloor && !m.marginApproved && !m.marginRefused;

const toStop = (s: StopInput, kind: Stop["kind"], before?: Stop): Stop => ({
  ...s,
  id: before?.id ?? randomUUID(),
  kind,
  actualArrival: before?.actualArrival ?? null,
  actualDeparture: before?.actualDeparture ?? null,
});

/** "Praha 110 00 → Brno 602 00" */
export const routeText = (pickup: StopInput, delivery: StopInput) =>
  `${pickup.city} ${pickup.country === "CZ" ? showPostcode(pickup.postcode) : pickup.postcode} → ${delivery.city} ${delivery.country === "CZ" ? showPostcode(delivery.postcode) : delivery.postcode}`;

const money = (n: number, currency: string) => `${roundToStep(n, 0.01).toLocaleString("en-US")} ${currency}`;

/** The rate request of a consignment: one level, with buy prices (FTL unless said otherwise). */
export function rateRequestOf(
  f: Pick<ConsignmentFields, "pickupDate" | "pickupTime" | "pickup" | "delivery" | "load">,
  customerId: string | null,
  level: ServiceLevelCode | null,
  scope: TariffScope = "FTL",
): RateRequest {
  const l = f.load;
  return {
    fromPostcode: f.pickup.postcode,
    toPostcode: f.delivery.postcode,
    pickupDate: f.pickupDate,
    pickupTime: f.pickupTime,
    scope,
    pieces: l.pieces,
    palletPlaces: l.palletPlaces,
    ldm: l.ldm,
    weightKg: l.weightKg,
    cbm: l.cbm,
    extras: {
      adr: l.adr,
      tailLift: l.tailLift,
      // The delivery notice is the consignee's (Owl Council 3, S6): a pick-up site's contact to call adds no surcharge.
      avizace: f.delivery.avizaceRequired,
      timeWindow: !!(f.pickup.windowFrom || f.pickup.windowTo || f.delivery.windowFrom || f.delivery.windowTo),
      b2c: l.b2c,
      nonStackable: l.nonStackable,
      waitingHours: 0,
      declaredValueCzk: null,
    },
    customerId,
    serviceLevels: level ? [level] : null,
    includeBuy: true,
    includeInternal: false,
  };
}

/** A tariff price as stored with the consignment or the trip. */
export const snapshotOf = (side: PricedSide, level: ServiceLevelCode | null, ratedAt: string): PriceSnapshot => ({
  source: "TARIFF",
  tariffId: side.tariffId,
  tariffVersionId: side.tariffVersionId,
  versionNo: side.versionNo,
  tariffName: side.tariffName,
  serviceLevel: level,
  currency: side.currency,
  total: side.total,
  totalCzk: side.totalCzk,
  lines: side.lines,
  ratedAt,
  overrideReason: null,
  ...(side.findings?.length ? { findings: side.findings } : {}),
});

/** An agreed price: one line, in CZK at the ČNB rate of `day` when in EUR. */
export async function manualSnapshot(total: number, currency: "CZK" | "EUR", reason: string, level: ServiceLevelCode | null, day: string): Promise<PriceSnapshot> {
  let totalCzk = total;
  if (currency === "EUR") {
    const fx = await eurRate(day);
    if (!fx) throw APIError.failedPrecondition(`No ČNB rate for EUR on ${formatDay(day)}: give the price in CZK`);
    totalCzk = roundToStep(total * fx.rate, 0.01);
  }
  const line: PriceLine = { code: "AGREED", label: "Agreed price", qty: 1, unit: "trip", unitPrice: total, amount: total };
  return {
    source: "MANUAL",
    tariffId: null,
    tariffVersionId: null,
    versionNo: null,
    tariffName: "",
    serviceLevel: level,
    currency,
    total,
    totalCzk,
    lines: [line],
    ratedAt: new Date().toISOString(),
    overrideReason: reason,
  };
}

const bothCz = (f: Pick<ConsignmentFields, "pickup" | "delivery">) => f.pickup.country === "CZ" && f.delivery.country === "CZ";

const scopeOf = (f: Pick<ConsignmentFields, "scope">): TariffScope => (f.scope === "LTL" ? "LTL" : "FTL");

/** The legs of an LTL consignment as they are written (all OPEN; a partner's delivery names the partner). */
export function newLegs(
  companyId: string,
  c: { id: string; pickup: StopInput; delivery: StopInput },
  choice: LtlChoice,
  hub: HubAddress,
): NewTruckingLegRecord[] {
  return legKindsFor(choice, true).map((kind: LegKind) => {
    const { from, to } = legEnds(kind, c, hubPlace(hub), null);
    return {
      companyId,
      consignmentId: c.id,
      tripId: null,
      seq: LEG_SEQ[kind],
      kind,
      status: "OPEN" as const,
      fromText: from.text,
      toText: to.text,
      fromPostcode: from.postcode,
      toPostcode: to.postcode,
      haulierCustomerId: kind === "DELIVERY" && choice.lastMile === "PARTNER" ? choice.partnerHaulierCustomerId : null,
    };
  });
}

class ConsignmentService {
  // ---- reading -----------------------------------------------------------------------------------

  /** The consignment and its live trip; 404 when it is not one of the company's. */
  /** The refs of the company's consignments that name the quote (Sales asks before a quote is deleted). */
  async refsNamingQuote(companyId: string, quoteNumber: string): Promise<string[]> {
    return consignmentRepository.refsNamingQuote(companyId, quoteNumber.trim());
  }

  async load(companyId: string, id: string): Promise<{ c: TruckingConsignmentRecord; trip: TruckingTripRecord | null }> {
    const c = isUuid(id) ? await consignmentRepository.find(companyId, id) : null;
    if (!c) throw APIError.notFound("Consignment not found");
    const trip = c.tripId ? await tripRepository.find(companyId, c.tripId) : null;
    return { c, trip };
  }

  /** The LTL legs of consignments and the trips they are on. */
  async ltlContext(companyId: string, ids: string[], reader?: Tx): Promise<{ legs: TruckingLegRecord[]; tripOf: Map<string, TruckingTripRecord> }> {
    const legs = (await legRepository.forConsignments(companyId, ids, reader)).filter((l) => l.kind !== "DIRECT");
    const trips = await tripRepository.findMany(companyId, [...new Set(legs.map((l) => l.tripId).filter((x): x is string => !!x))], reader);
    return { legs, tripOf: new Map(trips.map((t) => [t.id, t])) };
  }

  /**
   * What the margin of these bookings counts besides their live trips and legs, as the Reports do (BookingMoney): the
   * charges of their cancelled full trucks, and the claims accepted against their trips and partner deliveries. `legs`
   * and `tripOf`: their LTL legs and the legs' trips. The claims files are Shipments': when they cannot be read the
   * margin goes without the claims - the buy higher, so a booking is rather asked for an approval than let through -
   * and that is logged.
   */
  async bookingMoney(companyId: string, rows: TruckingConsignmentRecord[], legs: TruckingLegRecord[], tripOf: ReadonlyMap<string, TruckingTripRecord>): Promise<BookingMoney> {
    const ids = new Set(rows.map((r) => r.id));
    const targets = new Map<string, ClaimTarget>();
    for (const r of rows) if (r.scope !== "LTL" && r.tripId) targets.set(r.tripId, { kind: "TRIP", id: r.tripId });
    for (const l of legs.filter((x) => ids.has(x.consignmentId))) targets.set(l.tripId ?? l.id, l.tripId ? { kind: "TRIP", id: l.tripId } : { kind: "PARTNER_LEG", id: l.id });
    const [cancelledTrips, acceptedClaims, chargedExceptions] = await Promise.all([
      tripRepository.chargedCancelledFor(companyId, [...ids]),
      this.acceptedClaims(companyId, [...targets.values()]),
      this.exceptionCharges(companyId, rows),
    ]);
    return { cancelledTrips, acceptedClaims, tripOf, chargedExceptionsCzk: chargedExceptions };
  }

  /**
   * What is charged for these bookings' delivery exceptions, CZK by consignment (BookingMoney). To a Road one's customer:
   * EUR at the ČNB rate of the delivery day - of the day it was cancelled for a cancelled one - as the Reports count it (of today before either). An amount with no
   * rate is left out of the margin and logged. An internal booking's are what the internal ledger charged for them, in CZK:
   * part of its internal price, so of its margin too (TRC-2287).
   */
  private async exceptionCharges(companyId: string, rows: TruckingConsignmentRecord[]): Promise<Map<string, number>> {
    const road = rows.filter((r) => !r.internal);
    const charged = (await exceptionRepository.forConsignments(companyId, road.map((r) => r.id)))
      .filter((e) => e.decision === "CHARGE_CUSTOMER" && (e.amount ?? 0) > 0)
      .map((e) => ({ consignmentId: e.consignmentId, amount: e.amount ?? 0, currency: e.currency }));
    const internalRows = rows.filter((r) => r.internal).map((r) => r.id);
    const internalCzk = internalRows.length ? await internalRepository.exceptionCharges(companyId, internalRows) : new Map<string, number>();
    if (!charged.length) return internalCzk;
    const dayOf = new Map(road.map((r) => [r.id, businessDay(r.deliveredAt ?? r.cancelledAt ?? new Date())]));
    const days = [...new Set(charged.filter((e) => e.currency === "EUR").map((e) => dayOf.get(e.consignmentId)!))];
    const rates = new Map(await Promise.all(days.map(async (day) => [day, await eurRate(day).then((r) => r?.rate ?? null, () => null)] as const)));
    const { czk, unconverted } = chargedExceptionsCzk(charged, dayOf, rates);
    if (unconverted.length) log.warn("trucking: an EUR exception charge has no ČNB rate; the margin leaves it out", { companyId, consignmentIds: unconverted });
    return new Map([...czk, ...internalCzk]);
  }

  /**
   * An internal consignment's price (D20): from the Internal tariff at booking, and its charges in the ledger, every month
   * together (the job's one internal line: an exception charged in a later month counts too); null for a Road one. Before its
   * delivery is charged the ledger holds at most its exceptions: they are added to the booked price, not shown in its place.
   */
  private async internalPrice(c: TruckingConsignmentRecord): Promise<InternalPriceView | null> {
    if (!c.internal) return null;
    const rows = await internalRepository.chargesForConsignment(c.companyId, c.id);
    const booked = c.sell?.internal ? c.sell.totalCzk : null;
    const delivery = unreversed(rows).some((r) => !r.exceptionId && !r.reversesId);
    const exceptions = roundToStep(rows.reduce((sum, r) => sum + (r.exceptionId ? r.amount : 0), 0), 0.01);
    if (booked !== null && !delivery) return { bookedCzk: roundToStep(booked + exceptions, 0.01), exceptionsCzk: exceptions, charged: null };
    return {
      bookedCzk: booked,
      exceptionsCzk: 0,
      charged: rows.length ? { amount: roundToStep(rows.reduce((sum, r) => sum + r.amount, 0), 0.01), notPriced: unreversed(rows).some((r) => r.notPriced) } : null,
    };
  }

  private async acceptedClaims(companyId: string, targets: ClaimTarget[]): Promise<Map<string, number>> {
    if (!targets.length) return new Map();
    try {
      const claims = await haulierClaims.claimsFor(companyId, targets);
      return new Map([...claims].filter(([, x]) => x.accepted > 0).map(([id, x]) => [id, x.accepted]));
    } catch (err) {
      log.warn(err, "trucking: the claims files could not be read; the margin counts no accepted claim", { companyId });
      return new Map();
    }
  }

  async get(actor: Actor, id: string): Promise<ConsignmentDetail> {
    const loaded = await this.load(actor.companyID, id);
    // The job's department may have changed in Shipments since: its consignments follow it before the POD (C7).
    const refreshed = await this.refreshDepartments(actor, await consignmentRepository.list(actor.companyID, { shipmentId: loaded.c.shipmentId }), { warn: true });
    const { c, trip } = refreshed ? await this.load(actor.companyID, id) : loaded;
    const [settings, events, ltl, exceptions, warehouseExceptions, real, holidays] = await Promise.all([
      settingsService.get(actor.companyID),
      listEvents(actor.companyID, { consignmentId: c.id }),
      c.scope === "LTL" ? this.ltlContext(actor.companyID, [c.id]) : Promise.resolve(null),
      exceptionRepository.forConsignments(actor.companyID, [c.id]),
      // Every scope (WHC-1096): an FTL job's position can carry Damaged/Short exceptions too, and the card shows on
      // every consignment. Only the clean-POD check (hubNotedDamageOrRefuse) stays LTL's.
      warehouseExceptionsOf(c.shipmentId),
      consignmentRepository.legRealCosts(actor.companyID, [c.id]),
      this.holidaysAround(actor.companyID, today()),
    ]);
    const legs = ltl?.legs ?? [];
    const legTrips = new Map([...(ltl?.tripOf.values() ?? [])].map((t) => [t.id, { ref: t.ref, haulierName: t.haulierName }]));
    const shownTrip = ltl ? currentTrip(c.id, legs, ltl.tripOf) : trip;
    // The customer's and the haulier's sanctions screening, before the pick-up (Owl Council 3, C7).
    const liveShown = shownTrip && !shownTrip.cancelledAt ? shownTrip : null;
    const early = BEFORE_PICKUP.includes(c.status) && !c.cancelledAt;
    const screened = early ? await screeningsOf([c.customerId, ...(liveShown ? [liveShown.haulierCustomerId] : [])]) : null;
    const screening = screened ? { customer: screened.get(c.customerId), haulier: liveShown ? screened.get(liveShown.haulierCustomerId) : undefined, haulierName: liveShown?.haulierName ?? "" } : undefined;
    // What the New exception and Decide dialogs ask, by the rules the exceptions are recorded and decided by: worked out
    // here, with the page they open from.
    const [noShow, shownExceptions, more, internalPrice, partners] = await Promise.all([
      noShowChoice(actor.companyID, c),
      Promise.all(
        exceptions.map(async (e) => ({ ...exceptionItem(e), claimAgainst: e.decision === "PENDING" && !e.closedAt ? await claimAgainstShown(actor.companyID, c, e) : null })),
      ),
      this.bookingMoney(actor.companyID, [c], legs, ltl?.tripOf ?? new Map()),
      this.internalPrice(c),
      this.partnerNamesOn(c, legs),
    ]);
    const money = moneyOf(c, shownTrip, settings.marginFloor, legs, real, more);
    const facts = await signalFactsOf(actor.companyID, [c], () => shownTrip, { legs, tripOf: ltl?.tripOf ?? new Map() }, settings, holidays, () => marginWaits(money));
    const page = detail(
      c,
      shownTrip,
      settings.marginFloor,
      events.map(eventItem),
      // Whoever last changed its price does not approve its margin either (Test Council S8-Q1).
      {
        manager: isManager(actor.role),
        role: actor.role,
        userId: actor.userID || null,
        priced: !!actor.userID && lastPricedBy(events, liveShown && c.scope !== "LTL" ? liveShown.id : null).includes(actor.userID),
        // The hauliers whose trip for this booking was cancelled, newest first (Test Council S8-12).
        takenOff: events
          .filter((e) => e.kind === "trip_cancelled" && !!e.customerId)
          .map((e) => ({ haulierCustomerId: e.customerId!, at: e.at.toISOString(), summary: e.payload.summary ?? "" })),
      },
      today(),
      new Date(),
      legs,
      { trips: legTrips, partners },
      shownExceptions,
      warehouseExceptions,
      real,
      holidays,
      screening,
      more,
      facts.of(c.id),
    );
    // "Not sent to the job" in its Needs attention, as the list has it.
    const [shown] = await addUnsentReasons(actor.companyID, [{ ...page, noShowChoice: noShow, internalPrice, stopDaysKnown: facts.stopDaysKnown }]);
    return shown!;
  }

  /**
   * The company's own days off from a few weeks back ("POD missing" counts working days) to two
   * weeks ahead (the next working day, Owl Council 3, R3); [] when they cannot be read - the
   * weekends and statutory holidays still count (lib/workingDays).
   */
  private async holidaysAround(companyId: string, day: string): Promise<string[]> {
    return (await this.holidaysRead(companyId, day)) ?? [];
  }

  /** The same days, null when they cannot be read: Trucking → Managers says so. */
  private async holidaysRead(companyId: string, day: string): Promise<string[] | null> {
    try {
      return await czHolidays(companyId, addDays(day, -HOLIDAY_WINDOW_DAYS), addDays(day, 14));
    } catch (err) {
      log.warn("trucking: company holidays not read", { error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  /**
   * Every consignment in work (inWork) with its list row and the signals its "Needs attention" says, for Trucking →
   * Managers (Council Outlay 16, step 2). Read by the list's own code, so the cockpit's figures are the list's. Nothing is
   * written: the departments are not refreshed from Shipments as the list does, and "Not sent to the job" is not added
   * (the cockpit counts it on a line of its own).
   */
  async judgedInWork(actor: Actor, scope?: ConsignmentScope): Promise<JudgedInWork> {
    const day = today();
    const rows = await consignmentRepository.inWork(actor.companyID, { scope }, STALE_PENDING_MINUTES);
    return { day, ...(await this.judgedItems(actor, rows, day)) };
  }

  /**
   * The worklist (Owl Council 3, T4): searched in the database, its tiles and chips counted over
   * every consignment still in work (ready to bill in the database), and listed a page at a time -
   * a view's consignments, or every consignment the status, job and search match, newest pick-up first.
   */
  async list(actor: Actor, q: ConsignmentListQuery): Promise<ConsignmentListAnswer> {
    const pageSize = Math.min(Math.max(Math.trunc(Number(q.pageSize)) || WORKLIST_PAGE, 1), WORKLIST_PAGE_MAX);
    const page = Math.max(Math.trunc(Number(q.page)) || 1, 1);
    // How far ahead the ADR and Express views look, as the list's hint says it (lib/managersLimits).
    const soonDays = SOON_WORKING_DAYS;
    if ((q.shipmentId && !isUuid(q.shipmentId)) || (q.customerId && !isUuid(q.customerId))) return { consignments: [], counts: emptyCounts(), total: 0, page, pageSize, stopDaysKnown: true, soonDays };
    const companyId = actor.companyID;
    const filter: WorklistFilter = { status: q.status, shipmentId: q.shipmentId, customerId: q.customerId, scope: q.scope, search: (q.search ?? "").trim().slice(0, 100) };
    const found = await consignmentRepository.inWork(companyId, filter, STALE_PENDING_MINUTES);
    // Before the POD a consignment follows its job's department as Shipments has it now (C7).
    const inWork = (await this.refreshDepartments(actor, found, { warn: false })) ? await consignmentRepository.inWork(companyId, filter, STALE_PENDING_MINUTES) : found;
    const day = today();
    const [built, readyToBill] = await Promise.all([
      this.listItems(actor, inWork, day),
      !q.status || q.status === "READY_TO_BILL" ? consignmentRepository.count(companyId, { ...filter, status: "READY_TO_BILL" }) : Promise.resolve(0),
    ]);
    const counts = { ...countsOf(built.items, day, built.flags), readyToBill };
    const offset = (page - 1) * pageSize;
    if (q.view && q.view !== "readyToBill") {
      const matched = built.items.filter((i) => inView(i, q.view!, day, built.flags));
      return { consignments: matched.slice(offset, offset + pageSize), counts, total: matched.length, page, pageSize, stopDaysKnown: built.stopDaysKnown, soonDays };
    }
    const pageFilter = q.view === "readyToBill" ? { ...filter, status: "READY_TO_BILL" as const } : filter;
    const [rows, total] = await Promise.all([consignmentRepository.page(companyId, pageFilter, offset, pageSize), consignmentRepository.count(companyId, pageFilter)]);
    const known = new Map(built.items.map((i) => [i.id, i]));
    const missing = rows.filter((r) => !known.has(r.id));
    const extra = missing.length ? await this.listItems(actor, missing, day) : null;
    for (const i of extra?.items ?? []) known.set(i.id, i);
    const stopDaysKnown = built.stopDaysKnown && (extra?.stopDaysKnown ?? true);
    return { consignments: rows.map((r) => known.get(r.id)!).filter(Boolean), counts, total, page, pageSize, stopDaysKnown, soonDays };
  }

  /** The list rows of these consignments, with what the views need beside them (ViewFlags), and whether the stops' holidays abroad were read. */
  private async listItems(actor: Actor, rows: TruckingConsignmentRecord[], day: string): Promise<{ items: ConsignmentListItem[]; flags: ViewFlags; stopDaysKnown: boolean }> {
    const { judged, flags, stopDaysKnown } = await this.judgedItems(actor, rows, day);
    // Job updates that failed or wait too long need attention too.
    return { items: await addUnsentReasons(actor.companyID, judged.map((j) => j.item)), flags, stopDaysKnown };
  }

  /** The same rows with their signals (lib/consignmentSignals), and what was read of the sanctions screening and the holidays. */
  private async judgedItems(actor: Actor, rows: TruckingConsignmentRecord[], day: string): Promise<Omit<JudgedInWork, "day">> {
    const companyId = actor.companyID;
    const tripIds = [...new Set(rows.map((r) => r.tripId).filter((x): x is string => !!x))];
    const [trips, settings, ltl, exceptions, real, holidays] = await Promise.all([
      tripRepository.findMany(companyId, tripIds),
      settingsService.get(companyId),
      this.ltlContext(companyId, rows.filter((r) => r.scope === "LTL").map((r) => r.id)),
      exceptionRepository.openFor(companyId, rows.map((r) => r.id)),
      consignmentRepository.legRealCosts(companyId, rows.map((r) => r.id)),
      // Company holidays of the last weeks ("POD missing" in working days) and the next two (the next working day, R3).
      this.holidaysRead(companyId, day),
    ]);
    const extraHolidays = holidays ?? [];
    const exceptionsOf = new Map<string, typeof exceptions>();
    for (const e of exceptions) exceptionsOf.set(e.consignmentId, [...(exceptionsOf.get(e.consignmentId) ?? []), e]);
    const tripOf = new Map([...trips.map((t) => [t.id, t] as const), ...ltl.tripOf]);
    const tripFor = (c: TruckingConsignmentRecord) => (c.scope === "LTL" ? currentTrip(c.id, ltl.legs, ltl.tripOf) : c.tripId ? (tripOf.get(c.tripId) ?? null) : null);
    // The sanctions screening of the customers and their hauliers, asked before the pick-up (Owl Council 3, C7).
    const early = rows.filter((r) => BEFORE_PICKUP.includes(r.status) && !r.cancelledAt);
    const screenings = await screeningsOf(early.flatMap((r) => [r.customerId, ...(tripFor(r) ? [tripFor(r)!.haulierCustomerId] : [])]));
    const screeningFor = (c: TruckingConsignmentRecord) => screeningFactsOf(c, tripFor(c), screenings);
    const now = new Date();
    const flags: ViewFlags = {
      nextWorkingDay: nextWorkingDay(day, extraHolidays),
      soon: addWorkingDays(day, SOON_WORKING_DAYS, extraHolidays),
      minutes: businessMinutes(now),
      podMissing: new Set(rows.filter((c) => podMissing(c, day, extraHolidays)).map((c) => c.id)),
      avizacePending: new Set(rows.filter(avizacePending).map((c) => c.id)),
      selfDelivered: new Set(rows.filter((c) => c.scope === "LTL" && c.selfDelivered).map((c) => c.id)),
    };
    const more = await this.bookingMoney(companyId, rows, ltl.legs, ltl.tripOf);
    const facts = await signalFactsOf(companyId, rows, tripFor, ltl, settings, extraHolidays, (c) => marginWaits(moneyOf(c, tripFor(c), settings.marginFloor, ltl.legs, real, more)));
    const judged = rows.map((c) => judgedItem(c, tripFor(c), settings.marginFloor, day, now, ltl.legs, exceptionsOf.get(c.id) ?? [], real, extraHolidays, screeningFor(c), more, facts.of(c.id)));
    const haulierOf = new Map(rows.flatMap((c) => {
      const trip = tripFor(c);
      return trip && !trip.cancelledAt ? [[c.id, trip.haulierCustomerId] as const] : [];
    }));
    // Groupage can be planned only with our warehouse's address (ltl.service): how many wait for it.
    // On their way, or ordered, with no value the haulier's cover could be compared with (Owl Council 4, F4).
    const coverUnchecked = rows.filter((c) => !c.cancelledAt && !c.deliveredAt && !["BOOKED", "PLANNED"].includes(c.status) && !c.load.goodsValue).map((c) => c.id);
    const ltlWithoutHub = hubIsSet(settings.hub) ? [] : rows.filter((c) => c.scope === "LTL" && !c.cancelledAt && !c.deliveredAt).map((c) => c.id);
    return { judged, flags, screenings, haulierOf, holidays: extraHolidays, holidaysKnown: holidays !== null, claimsKnown: facts.claimsKnown, stopDaysKnown: facts.stopDaysKnown, ltlWithoutHub, coverUnchecked };
  }

  // ---- pricing -----------------------------------------------------------------------------------

  /**
   * The promised delivery date of a level for a pick-up (D+N in working days); null without a level.
   * Express fixed date: `fixedDate`, the day agreed at booking (Q13).
   */
  async promiseFor(companyId: string, lane: Lane, level: ServiceLevelCode | null, pickupDate: string, pickupTime: string | null, fixedDate: string | null = null): Promise<string | null> {
    if (!level) return null;
    if (level === FIXED_LEVEL) return fixedDate;
    const to = addDays(pickupDate, HOLIDAY_WINDOW_DAYS);
    const [settings, extra, stops] = await Promise.all([settingsService.get(companyId), czHolidays(companyId, pickupDate, to), stopDaysOff(companyId, lane, pickupDate, to)]);
    const setting = settings.serviceLevels.find((l) => l.code === level);
    return setting ? promise(setting, pickupDate, pickupTime, "FTL", extra, stops).promisedDate : null;
  }

  /**
   * The sell price of a consignment from its source; Express fixed date promises the day agreed at
   * booking (Q13). `fixedMissingAllowed`: an older one with no agreed day yet (fixedDeliveryOf).
   */
  async price(companyId: string, customerId: string, f: ConsignmentFields, consignmentId?: string, fixedMissingAllowed = false, internal = false): Promise<BookingPrice> {
    const priced: BookingPrice = internal ? await this.internalSourcePrice(companyId, f) : await this.sourcePrice(companyId, customerId, f, consignmentId);
    if (priced.serviceLevel !== FIXED_LEVEL) return priced;
    return { ...priced, promisedDate: fixedDeliveryOf(priced.serviceLevel, f.fixedDeliveryDate, f.pickupDate, fixedMissingAllowed) };
  }

  private async sourcePrice(companyId: string, customerId: string, f: ConsignmentFields, consignmentId?: string): Promise<Priced> {
    const p = f.price;
    if (p.source === "TARIFF") {
      if (!bothCz(f)) throw APIError.failedPrecondition("The tariffs price CZ postcodes only: give an agreed price");
      const rated = await rateService.rate(companyId, rateRequestOf(f, customerId, f.serviceLevel, scopeOf(f)));
      const result = rated.results[0];
      if (!result) throw APIError.failedPrecondition("That service level is not in the trucking settings");
      if (!isPriced(result.sell)) throw APIError.failedPrecondition(tariffRefusal(result.sell.reason));
      return {
        sell: snapshotOf(result.sell, result.serviceLevel, rated.ratedAt),
        estBuyCzk: result.buy[0]?.totalCzk ?? null,
        serviceLevel: result.serviceLevel,
        promisedDate: result.promisedDate,
        chargeableKg: result.sell.chargeable.basis === "KG" ? result.sell.chargeable.quantity : null,
      };
    }
    if (p.source === "QUOTE") return this.quotePrice(companyId, customerId, f, consignmentId);
    const sell = await manualSnapshot(p.total, p.currency, p.reason, f.serviceLevel, f.pickupDate);
    return {
      sell,
      estBuyCzk: await this.cheapestBuy(companyId, customerId, f),
      serviceLevel: f.serviceLevel,
      promisedDate: await this.promiseFor(companyId, f, f.serviceLevel, f.pickupDate, f.pickupTime),
      chargeableKg: null,
    };
  }

  /**
   * An internal consignment's price (Owl Council 3, D20): from the Internal tariff at booking, rated as its charge is
   * at the POD check (internalBillingService.price: the same request on the pick-up date). The margin and the floor
   * are on it; the customer's price is not asked, and nothing falls back to the customer's sell list. When the
   * Internal tariff cannot price it (a lane outside CZ, no level, no Internal tariff, the rating failing) there is no
   * price and why (`notPriced`): the booking is not refused for it - its charge is "Not priced" at the POD check, as
   * before. Only a real input error (invalid_argument, a level not in the settings) is refused.
   */
  private async internalSourcePrice(companyId: string, f: ConsignmentFields): Promise<BookingPrice> {
    const level = f.serviceLevel;
    const none = async (why: string, estBuyCzk: number | null = null): Promise<BookingPrice> => ({
      sell: null,
      notPriced: why,
      estBuyCzk,
      serviceLevel: level,
      promisedDate: await this.promiseFor(companyId, f, level, f.pickupDate, f.pickupTime),
      chargeableKg: null,
    });
    if (!level || !bothCz(f)) return none(INTERNAL_NEEDS_TARIFF);
    let rated: Awaited<ReturnType<typeof rateService.rate>>;
    try {
      rated = await rateService.rate(companyId, { ...rateRequestOf(f, null, level, scopeOf(f)), includeInternal: true }, ["BUY", "INTERNAL"]);
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.InvalidArgument) throw err;
      log.warn(err, "trucking: an internal consignment could not be rated from the Internal tariff");
      return none("the Internal tariff could not be rated");
    }
    const result = rated.results[0];
    if (!result) throw APIError.failedPrecondition("That service level is not in the trucking settings");
    const side = result.internal ?? { reason: `No internal ${scopeOf(f)} tariff` };
    if (!isPriced(side)) return { ...(await none(side.reason, result.buy[0]?.totalCzk ?? null)), serviceLevel: result.serviceLevel, promisedDate: result.promisedDate };
    return {
      sell: { ...snapshotOf(side, result.serviceLevel, rated.ratedAt), internal: true },
      estBuyCzk: result.buy[0]?.totalCzk ?? null,
      serviceLevel: result.serviceLevel,
      promisedDate: result.promisedDate,
      chargeableKg: side.chargeable.basis === "KG" ? side.chargeable.quantity : null,
    };
  }

  /**
   * A quote a consignment names while priced otherwise (the tariff, an agreed price): it is still this customer's,
   * not lost, not replaced and sent (TRC-2801: a draft quote was tied to the new job). Its lane, validity and margin
   * are asked only when it prices the consignment (quotePrice).
   */
  private async assertQuoteNamable(customerId: string, quoteNumber: string | null): Promise<void> {
    if (!quoteNumber) return;
    let quote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw bad(`Quote ${quoteNumber} not found`);
      throw err;
    }
    const refusal = quoteStateRefusal(quote, customerId);
    if (refusal) throw APIError.failedPrecondition(refusal);
  }

  // The cheapest usable buy price for an agreed sell price, for the margin; null when it cannot be rated.
  /**
   * The buy estimate of a full truck going back to Booked when `haulierId` is taken off it (its trip cancelled or
   * swapped): the first haulier offered for its lane that was never taken off the booking, as Plan trip suggests -
   * not the price of the one taken off (TRC-2835). Rated, with no other haulier offered (every one taken off, or none
   * priced): null, the margin unknown until a haulier is planned - never the old haulier's price. The stored estimate
   * only when the rating fails (and for a booking that is not rated here).
   */
  async estimateWithout(companyId: string, c: TruckingConsignmentRecord, haulierId: string): Promise<number | null> {
    if (c.scope === "LTL" || !c.serviceLevel || !bothCz(c)) return c.estBuyCzk;
    try {
      const events = await listEvents(companyId, { consignmentId: c.id });
      const takenOff = new Set([haulierId, ...events.filter((e) => e.kind === "trip_cancelled" && !!e.customerId).map((e) => e.customerId!)]);
      const rated = await rateService.rate(companyId, rateRequestOf(c, c.customerId, c.serviceLevel, "FTL"));
      return rated.results[0]?.buy.find((b) => !!b.ownerCustomerId && !takenOff.has(b.ownerCustomerId))?.totalCzk ?? null;
    } catch (err) {
      log.warn(err, "trucking: the next buy estimate could not be rated; the booking keeps its estimate", { companyId, consignmentId: c.id });
      return c.estBuyCzk;
    }
  }

  private async cheapestBuy(companyId: string, customerId: string, f: ConsignmentFields): Promise<number | null> {
    if (!bothCz(f) || !f.serviceLevel) return null;
    try {
      const rated = await rateService.rate(companyId, rateRequestOf(f, customerId, f.serviceLevel, scopeOf(f)));
      return rated.results[0]?.buy[0]?.totalCzk ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The price of a road quote (decision 10, C9): a quote sent or won, still valid, priced from the
   * tariffs (its margin approved when it needed it), for the same customer, lane and scope, and not
   * pricing another live consignment. The price is the quote's trucking selling lines as they
   * stand, each by its amount, in their one currency.
   */
  private async quotePrice(companyId: string, customerId: string, f: ConsignmentFields, exceptId?: string): Promise<Priced> {
    const number = f.quoteNumber!;
    let quote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber: number }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw bad(`Quote ${number} not found`);
      throw err;
    }
    const refusal = quoteRefusal(quote, { customerId, fromPostcode: f.pickup.postcode, toPostcode: f.delivery.postcode, scope: scopeOf(f), today: today() });
    if (refusal) throw APIError.failedPrecondition(refusal);
    const rp = (quote.data as { roadPricing: QuoteRoadPricing }).roadPricing;
    const [version, months] = await Promise.all([tariffRepository.findVersion(companyId, rp.sell.tariffVersionId), fuelIndexService.list(companyId)]);
    // The quote's price covers only what it was priced for (Owl Council 3, S1, D21): its level, its load, its extras.
    // Read with the quote's price list, so a measure the quote left at 0 is no cap where it costs nothing (Test Council S12-10).
    const outside = quoteBookingRefusal(quote, f, version?.input ?? null);
    if (outside) throw APIError.failedPrecondition(outside);
    await this.assertQuoteFree(companyId, quote.quoteNumber, exceptId);
    const quoted = quoteSellLines(quote);
    if (!quoted.ok) throw APIError.failedPrecondition(quoted.reason);
    // The fuel surcharge set again by the loading month's index (Owl Council 3, D23 (b)), as the quote's clause says;
    // a fuel line Sales changed by hand stays as quoted (Test Council S12-Q1). The new line is worded as the quote's
    // lines are: in both languages on a domestic lane (S12-Q4).
    const fuel = fuelRepriced(quoted.lines, version?.input ?? null, months, f.pickupDate, (percent) => fuelLabel(percent, bothCz(f)));
    const sold = fuel.changed ? { ...quoted, lines: fuel.lines, total: roundToStep(fuel.lines.reduce((n, l) => n + l.amount, 0), 0.01) } : quoted;
    const level = f.serviceLevel ?? rp.serviceLevel;
    return {
      sell: {
        source: "QUOTE",
        tariffId: rp.sell.tariffId,
        tariffVersionId: rp.sell.tariffVersionId,
        versionNo: rp.sell.versionNo,
        tariffName: rp.sell.tariffName,
        serviceLevel: rp.serviceLevel,
        currency: sold.currency,
        total: sold.total,
        totalCzk: await this.quoteTotalCzk(sold.total, sold.currency, rp, f.pickupDate),
        lines: sold.lines,
        ratedAt: rp.ratedAt,
        overrideReason: null,
        // What the fuel at booking wants known - an older index used, none set, a fuel line kept as Sales changed
        // it - reaches Needs attention until the job is billed (Test Council S12-11, S12-Q1).
        ...(fuel.notes.length ? { findings: fuel.notes } : {}),
      },
      estBuyCzk: rp.buy?.totalCzk ?? null,
      serviceLevel: level,
      promisedDate: await this.promiseFor(companyId, f, level, f.pickupDate, f.pickupTime),
      chargeableKg: null,
      quoteNumber: quote.quoteNumber,
      quote,
    };
  }

  /**
   * An edit that keeps a price taken from a quote (Test Council S12-03): the quote's price holds for its lane, its
   * level, a load up to its own and the extras it sold (D21) - that was checked at the booking and on "Price
   * again" only, so 4 pallets at next-day could be edited to 18 pallets Express with a tail lift and still read
   * "priced from quote". When the edit changes any of those, the quote is read again and the same check runs;
   * an edit of anything else (a date, a contact, notes) does not ask the quote. Not the quote's own state: it may
   * have expired or been won since the booking and still stands behind its price (the checker's detail 1).
   */
  private async assertQuotePriceStillCovers(companyId: string, c: TruckingConsignmentRecord, f: ConsignmentFields): Promise<void> {
    if (c.sell?.source !== "QUOTE" || !c.quoteNumber) return;
    const lane = (x: Pick<ConsignmentFields, "pickup" | "delivery">) => ({ fromPostcode: x.pickup.postcode, toPostcode: x.delivery.postcode });
    const stored = storedFields(c);
    if (quoteCoverKey(f, lane(f)) === quoteCoverKey(stored, lane(stored))) return;
    const away = `switch the sell price to "From the tariff" and tick "Price again", or give an agreed price`;
    let quote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber: c.quoteNumber }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw APIError.failedPrecondition(`Quote ${c.quoteNumber}, which priced this consignment, is no longer found: ${away}`);
      throw err;
    }
    const offLane = quoteLaneRefusal(quote, { ...lane(f), scope: scopeOf(f) });
    if (offLane) throw APIError.failedPrecondition(`${offLane} - ${away}`);
    const versionId = (quote.data as { roadPricing?: QuoteRoadPricing } | null)?.roadPricing?.sell?.tariffVersionId;
    const version = versionId ? await tariffRepository.findVersion(companyId, versionId) : null;
    const outside = quoteBookingRefusal(quote, f, version?.input ?? null, "edit");
    if (outside) throw APIError.failedPrecondition(outside);
  }

  /** Refuses a quote another live consignment names already, whatever either is priced by (409). */
  private async assertQuoteFree(companyId: string, quoteNumber: string | null, exceptId?: string): Promise<void> {
    if (!quoteNumber) return;
    const used = await consignmentRepository.liveByQuote(companyId, quoteNumber);
    if (used && used.id !== exceptId) throw quoteTaken(quoteNumber, used.ref);
  }

  // A quote's total in CZK: EUR at the rate the quote was priced with, else the ČNB rate of the pick-up day.
  private async quoteTotalCzk(total: number, currency: "CZK" | "EUR", rp: QuoteRoadPricing, day: string): Promise<number> {
    if (currency === "CZK") return total;
    if (rp.sell.currency === "EUR" && rp.sell.total > 0) return roundToStep(total * (rp.sell.totalCzk / rp.sell.total), 0.01);
    const fx = await eurRate(day);
    if (!fx) throw APIError.failedPrecondition(`No ČNB rate for EUR on ${formatDay(day)}`);
    return roundToStep(total * fx.rate, 0.01);
  }

  /**
   * What an LTL edit does to the legs: drawn again when every leg is still open and the route or
   * the choice (brought by the customer, last mile, partner) changed; refused once a leg is planned
   * and the route, the load or the choice would change under it.
   */
  private async ltlLegPlan(companyId: string, c: TruckingConsignmentRecord, f: ConsignmentFields, ltl: LtlChoice) {
    const legs = ltlLegsOf(c.id, await legRepository.forConsignments(companyId, [c.id]));
    const planned = legs.some((l) => l.status !== "OPEN");
    const choiceChanged = ltl.selfDelivered !== c.selfDelivered || ltl.lastMile !== c.lastMile || ltl.partnerHaulierCustomerId !== c.partnerHaulierCustomerId;
    const placesChanged = placeKey(f.pickup) !== placeKey(c.pickup) || placeKey(f.delivery) !== placeKey(c.delivery);
    // By value, as an edit's other checks compare a load (Test Council S8-01): as text, a stored load
    // never matched a typed one, and every edit of a planned LTL consignment was refused.
    const loadChanged = !sameValue(comparableLoad(f.load), comparableLoad(c.load));
    return {
      legIds: legs.map((l) => l.id),
      rebuild: !planned && (choiceChanged || placesChanged),
      changed: choiceChanged || placesChanged || loadChanged,
      refusal: planned ? "The consignment is planned: take its legs off their trips (and remove the partner's delivery price) before changing the route, the load or the last mile" : null,
    };
  }

  /** The promised date counted from a confirmed gate-in for a level; `fallback` when the level gives none. */
  async promiseFromGateIn(companyId: string, lane: Lane, level: ServiceLevelCode | null, gateInAt: Date, fallback: string | null): Promise<string | null> {
    if (!level) return fallback;
    const day = businessDay(gateInAt);
    const to = addDays(day, HOLIDAY_WINDOW_DAYS);
    const [settings, extra, stops] = await Promise.all([settingsService.get(companyId), czHolidays(companyId, day, to), stopDaysOff(companyId, lane, day, to)]);
    const setting = settings.serviceLevels.find((l) => l.code === level) ?? null;
    return ltlPromise(setting, gateInAt, day, extra, stops)?.promisedDate ?? fallback;
  }

  // ---- create / update ---------------------------------------------------------------------------

  private async customerName(customerId: string): Promise<string> {
    if (!isUuid(customerId)) throw bad("Unknown customer");
    try {
      return (await customers.customerGet({ id: customerId })).customer.companyName;
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw bad("Unknown customer");
      throw err;
    }
  }

  // The job a consignment is put under: live, and for the same customer when it names one.
  private async job(shipmentId: string, customerId: string): Promise<{ shipmentId: string; jobNumber: string; department: string; handledBy: string }> {
    if (!isUuid(shipmentId)) throw bad("Unknown job");
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: [shipmentId] });
    const job = found[0];
    if (!job) throw APIError.notFound("Job not found");
    // Shipments holds a job's cancel while it has consignments in work, but lets it through when Trucking cannot be
    // asked: a cancelled job takes no new consignment either way (TRC-2676).
    if ((job.status ?? "").trim() === "Cancelled Shipment") throw APIError.failedPrecondition(`Job ${job.jobNumber} is cancelled in Shipments`);
    if (job.customerId && job.customerId !== customerId) throw APIError.failedPrecondition(`Job ${job.jobNumber} is for another customer`);
    return { shipmentId: job.id, jobNumber: job.jobNumber, department: job.department ?? "", handledBy: job.personInCharge ?? "" };
  }

  // Takes back a job made for a consignment that could then not be saved. Its failure is logged, not
  // thrown: the user is told why the consignment was not saved, and the job stays for a manager.
  private async retireJob(actor: Actor, shipmentId: string, jobNumber: string): Promise<void> {
    try {
      await shipments._internalShipmentRoadRetire({ shipmentId }, { authData: { userID: actor.userID, companyID: actor.companyID, role: actor.role } });
    } catch (err) {
      log.error(err, "trucking: the job made for a consignment that was not saved could not be taken back", { shipmentId, jobNumber });
    }
  }

  // The job's department now (Shipments may have changed it); the stored one when the job cannot be read.
  private async departmentOf(c: TruckingConsignmentRecord): Promise<string> {
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: [c.shipmentId] });
    return found[0] ? (found[0].department ?? "") : c.department;
  }

  /** Any user. Prices the consignment (a price below the floor is saved, the transport order then waits for approval). */
  async create(actor: Actor, input: ConsignmentCreateInput): Promise<ConsignmentDetail> {
    const companyId = actor.companyID;
    const f = fieldsOf(input);
    // Refused before anything is priced or a job is made (a level taken from the quote is checked with its price).
    fixedDeliveryOf(f.serviceLevel, f.fixedDeliveryDate, f.pickupDate);
    await assertLevelOffered(companyId, f.serviceLevel);
    const ltl = f.scope === "LTL" ? cleanLtlChoice(f) : null;
    const customerName = await this.customerName(input.customerId);
    // A customer the sanctions screening found is not booked (Owl Council 3, C7); one not screened warns on the worklist.
    const screening = (await screeningsOf([input.customerId])).get(input.customerId);
    if (screening && screening !== "unread" && isScreeningHit(screening)) {
      throw APIError.failedPrecondition(`${customerName}: its sanctions screening found ${screening === "match" ? "a match" : "a possible match"} - a manager clears it in the Customer Database first`);
    }
    const existingJob = input.shipmentId ? await this.job(input.shipmentId, input.customerId) : null;
    // Another department's job: priced from the Internal tariff, whatever sell price the form names (D20).
    const internalJob = !!existingJob && isInternalDepartment(existingJob.department);
    // No Internal tariff price is no refusal: booked with no sell, a notice says so (D20).
    const priced = await this.price(companyId, input.customerId, f, undefined, false, internalJob);
    // A quote priced from was checked with its price; one named at another price is checked here.
    if (priced.sell?.source !== "QUOTE") {
      await this.assertQuoteNamable(input.customerId, f.quoteNumber);
      await this.assertQuoteFree(companyId, f.quoteNumber);
    }
    const { marginFloor, hub } = await settingsService.get(companyId);
    // No sell (an internal booking not priced): no margin, so no floor either (marginOf).
    const margin = marginOf(priced.sell?.totalCzk ?? null, priced.estBuyCzk, marginFloor);
    const belowFloor = margin.belowFloor;
    // A margin a manager approved on the quote is not asked again when it is the same or better (Owl Council 3, S10).
    // Not the approval of the person booking: that would be their own margin (Test Council S8-03).
    const carried = await namedApproval(belowFloor && priced.quote ? carriedApproval(priced.quote, margin.marginCzk, [actor.userID]) : null);
    const by = await userName(actor.userID);
    // A domestic-only order gets its Road / Domestic job first (another database: no shared transaction).
    const madeJob = existingJob ? null : await shipments._internalShipmentCreateRoad({
      customerId: input.customerId,
      customerName,
      shipper: f.pickup.name,
      consignee: f.delivery.name,
      pickupAddress: [f.pickup.name, f.pickup.street, `${f.pickup.postcode} ${f.pickup.city}`].filter(Boolean).join(", "),
      pickupSiteId: f.pickup.siteId,
      pickupPostcode: f.pickup.postcode,
      pickupCountry: f.pickup.country,
      deliveryAddress: [f.delivery.name, f.delivery.street, `${f.delivery.postcode} ${f.delivery.city}`].filter(Boolean).join(", "),
      deliverySiteId: f.delivery.siteId,
      deliveryPostcode: f.delivery.postcode,
      deliveryCountry: f.delivery.country,
      pickupDate: f.pickupDate,
      pickupTime: f.pickupTime ?? "",
      plannedDeliveryDate: priced.promisedDate,
      cargoDescription: f.load.description,
      customerReference: f.pickup.reference,
      quoteNumber: priced.quoteNumber ?? f.quoteNumber,
      createdBy: by ? `Trucking · ${by}` : "Trucking",
      // LTL goes through our warehouse's consolidation: the job (and the warehouse position made from it) says so.
      loadType: f.scope === "LTL" ? "Consolidation" : "Full Load",
    });
    const job = existingJob ?? { department: ROAD_DEPARTMENT, ...madeJob! };
    // A job of another department is billed internally (no customer selling lines).
    const internal = isInternalDepartment(job.department);
    const now = new Date();
    // The job Trucking dated by its last delivery is not delivered as a whole any more once another consignment is booked on
    // it (Test Council S11-12): its date - the invoice's tax date - is taken back until the new one is delivered too.
    const jobWasDated = existingJob ? !!jobDelivery(await consignmentRepository.list(companyId, { shipmentId: job.shipmentId })).date : false;
    const created = await inTx(async (tx) => {
      const ref = await consignmentRepository.allocateRef(tx, companyId, "TCZ", truckingRefYear(now));
      const row = await consignmentRepository.insert(tx, {
        companyId,
        ref,
        shipmentId: job.shipmentId,
        jobNumber: job.jobNumber,
        customerId: input.customerId,
        customerName,
        quoteNumber: priced.quoteNumber ?? f.quoteNumber,
        scope: ltl ? "LTL" : "FTL",
        selfDelivered: ltl?.selfDelivered ?? false,
        lastMile: ltl?.lastMile ?? null,
        partnerHaulierCustomerId: ltl?.partnerHaulierCustomerId ?? null,
        serviceLevel: priced.serviceLevel,
        status: "BOOKED",
        pickupDate: f.pickupDate,
        pickupTime: f.pickupTime,
        pickup: toStop(f.pickup, "PICKUP"),
        delivery: toStop(f.delivery, "DELIVERY"),
        load: f.load,
        promisedDate: priced.promisedDate,
        promisedTime: promisedHour(priced.serviceLevel, priced.promisedDate, f.delivery),
        // The first promise kept from the booking (D11); an LTL one's once the gate-in makes it final.
        ...(promiseIsFinal(ltl ? "LTL" : "FTL", priced.serviceLevel, false, priced.promisedDate)
          ? { firstPromisedDate: priced.promisedDate, firstPromisedTime: promisedHour(priced.serviceLevel, priced.promisedDate, f.delivery) }
          : {}),
        chargeableKg: priced.chargeableKg,
        sell: priced.sell,
        sellCzk: priced.sell?.totalCzk ?? null,
        estBuyCzk: priced.estBuyCzk,
        belowFloor,
        ...(carried ? { marginApproval: carried } : {}),
        createdByUserId: actor.userID || null,
        department: job.department,
        internal,
      });
      await appendEvent(tx, companyId, {
        kind: "consignment_created",
        consignmentId: row.id,
        customerId: row.customerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary: `Created ${ref}${ltl ? " (groupage)" : ""} for job ${job.jobNumber}: ${routeText(f.pickup, f.delivery)}, ${
            priced.sell ? `${money(priced.sell.total, priced.sell.currency)} (${priced.sell.source.toLowerCase()})` : `not priced from the Internal tariff (${priced.notPriced})`
          }`,
          facts: { source: priced.sell?.source ?? null, belowFloor, jobCreated: !input.shipmentId, scope: row.scope, internal, department: job.department, ...(carried ? { marginApprovalFromQuote: carried.byName } : {}) },
        },
      });
      if (!priced.sell) await consignmentRepository.addNotice(tx, companyId, row.id, internalNotPricedNotice(row.id, job.jobNumber, priced.notPriced, now));
      if (ltl) await legRepository.insertMany(tx, newLegs(companyId, row, ltl, hub));
      if (!internal) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "costs", sellCosts(row))]);
      if (jobWasDated) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "delivered", { actualDeliveryDate: "" })]);
      // The day agreed with the customer is known now: an existing job learns it at once (a job made
      // above was given it); the other levels tell the job when the trip is planned.
      if (existingJob && row.serviceLevel === FIXED_LEVEL && row.promisedDate) {
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "planned", { plannedDeliveryDate: row.promisedDate })]);
      }
      // Goods the customer brings: no pick-up run announces them, so the booking does.
      const brought = customerDelivery(row);
      if (brought) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "expect_arrival", brought)]);
      // Who books on a job nobody handles is its Handled By from then on, as on a job Trucking makes (Council Outlay
      // 16, D18). Owed with the booking, so it reaches Shipments even when it does not answer now; Shipments names
      // them only while it is still nobody. A job made above while the users could not be read names nobody yet either.
      if (existingJob ? !existingJob.handledBy.trim() : madeJob?.handledByUnread) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "handled_by", {})]);
      return row;
    }).catch(async (err: unknown) => {
      // The job made for this consignment above (another database) is taken back: no empty job is
      // left linked to the quote.
      if (!existingJob) await this.retireJob(actor, job.shipmentId, job.jobNumber);
      // Two bookings naming one quote at once: the unique index keeps one (decision 10).
      if (isQuoteTaken(err)) throw quoteTakenMeanwhile(priced.quoteNumber ?? f.quoteNumber);
      throw err;
    });
    await deliverDue(created.id);
    return this.get(actor, created.id);
  }

  /**
   * Any user, with the version read. After the pick-up only notes and references may change, and a goods value nobody gave yet.
   * `reprice` prices again from the source; a changed agreed price is taken as it is given;
   * otherwise the stored price stays as it is.
   */
  async update(actor: Actor, id: string, input: ConsignmentUpdateInput): Promise<ConsignmentDetail> {
    const companyId = actor.companyID;
    const { c, trip } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (!Number.isInteger(input.version) || input.version !== c.version) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    // An ADR load booked before its three document fields were asked, its order out already, is saved
    // as it stands: a note after the pick-up, the job's moved pick-up date (Test Council S10-11).
    const orderOut = !!c.pickedUpAt || !!c.gateInAt || !!(trip && !trip.cancelledAt && trip.orderSentAt);
    const olderAdr = orderOut && !!c.load.adr && !(c.load.adrShippingName && c.load.adrTunnelCode && c.load.adrQuantity);
    // The ADR class stored is kept as it is, even one the class list would refuse now (booked before it was checked).
    const f = fieldsOf({ ...input, scope: input.scope ?? c.scope }, olderAdr, c.load.adr ? c.load.adrClass : null);
    if (f.scope !== c.scope) throw APIError.failedPrecondition("FTL / LTL cannot change: cancel the consignment and book it again");
    if (f.serviceLevel !== c.serviceLevel) await assertLevelOffered(companyId, f.serviceLevel);
    const ltl = c.scope === "LTL" ? cleanLtlChoice(f) : null;
    const legPlan = ltl ? await this.ltlLegPlan(companyId, c, f, ltl) : null;
    // The job's department: followed before the POD, frozen after it (decision 8). Read first: an internal
    // consignment is priced from the Internal tariff (D20).
    const plan = departmentPlan(c, await this.departmentOf(c));
    const department = plan.kind === "refresh" || plan.kind === "fill" ? plan.department : c.department;
    const internal = plan.kind === "refresh" ? plan.internal : c.internal;
    // A changed agreed price is the new price: taken as "Price again" takes one (mock test run F2).
    // Its costs push goes the way a reprice's does, so a lower price after the customer invoice is
    // still a credit owed through Invoicing's difference lines (Y1 / P1). An internal consignment has
    // no agreed price: its Internal tariff price changes on "Price again" only.
    const repriced = input.reprice || (!internal && agreedPriceChanged(f.price, c.sell));
    const afterPickup = !!(c.pickedUpAt || c.gateInAt);
    if (afterPickup) {
      // A Road consignment with no customer price (its job came back from another department, D20) is priced after the
      // pick-up too - "Price again" or an agreed price - or it could never be billed; every other price stays.
      if (repriced && !customerPriceMissing({ ...c, internal })) throw APIError.failedPrecondition("After the pick-up the price cannot change");
      const valueOpen = goodsValueMissing(c.load);
      if (lockedPart(f, f.price, valueOpen) !== lockedPart(storedFields(c), f.price, valueOpen)) throw APIError.failedPrecondition("After the pick-up only notes and references can change");
    } else if (!repriced) {
      // A quote's price kept on an edit still covers only what the quote was priced for (Test Council S12-03).
      await this.assertQuotePriceStillCovers(companyId, c, f);
    }
    // An Express fixed date one booked before the agreed day was asked has none: its edits pass while
    // the day is still missing, and Needs attention asks for it (mock council R24, X-4). One moved to
    // Express fixed date gives the day.
    const fixedMissingAllowed = c.serviceLevel === FIXED_LEVEL && !c.promisedDate;
    const priced = repriced ? await this.price(companyId, c.customerId, f, c.id, fixedMissingAllowed, internal) : null;
    // The job changed sides in this edit and nothing priced it again: the price its new side takes (D20).
    const flip = internal !== c.internal && !priced ? await this.flipPrice(c, internal, f, new Date()) : null;
    // After the pick-up the level stays as stored (lockedPart above): a price given then changes no promise.
    const level = afterPickup ? f.serviceLevel : (priced?.serviceLevel ?? f.serviceLevel);
    // Express fixed date: the agreed day is edited like the other fields; after the pick-up it stays
    // as stored (checked above with the rest), so an older one without a date keeps its notes editable.
    const fixed = c.pickedUpAt || c.gateInAt ? (f.fixedDeliveryDate ?? null) : fixedDeliveryOf(level, f.fixedDeliveryDate, f.pickupDate, fixedMissingAllowed);
    const fixedMoved = level === FIXED_LEVEL && fixed !== c.promisedDate;
    // Away from Express fixed date: the job holds the old agreed day, so it learns the new promise too.
    const leftFixed = c.serviceLevel === FIXED_LEVEL && level !== FIXED_LEVEL;
    // Another country has other days off (K38).
    const countryMoved = f.pickup.country !== c.pickup.country || f.delivery.country !== c.delivery.country;
    const dateMoved = countryMoved || f.pickupDate !== c.pickupDate || f.pickupTime !== c.pickupTime || level !== c.serviceLevel || fixedMoved;
    // A plain agreed-price change is priced again for its costs only: the promised day stays as it is, as no job is
    // told of a new one (mock test run F2, m2). "Price again" or a moved date or level promises anew.
    const promisedAgain = (input.reprice && !afterPickup) || dateMoved;
    let promisedDate = priced && promisedAgain ? priced.promisedDate : dateMoved ? await this.promiseFor(companyId, f, level, f.pickupDate, f.pickupTime, fixed) : c.promisedDate;
    // LTL after the gate-in: the date counts from the confirmed gate-in (the level may have changed).
    if (ltl && c.promisedFinal && c.gateInAt) promisedDate = level === c.serviceLevel ? c.promisedDate : await this.promiseFromGateIn(companyId, f, level, c.gateInAt, c.promisedDate);
    const { marginFloor, hub } = await settingsService.get(companyId);
    const sell = priced?.sell ?? (flip && "sell" in flip.values ? (flip.values.sell ?? null) : c.sell);
    const estBuyCzk = priced ? priced.estBuyCzk : c.estBuyCzk;
    const liveTrip = trip && !trip.cancelledAt ? trip : null;
    const editMargin = marginOf(sell?.totalCzk ?? null, liveTrip?.buyCzk ?? estBuyCzk, marginFloor);
    const belowFloor = editMargin.belowFloor;
    // Priced from a quote again with no approval yet: the quote's carries when the margin is the same or better (S10).
    // Not the approval of who booked it or planned its live trip - the edit's margin counts that trip's
    // buy price - as the Approve button refuses the same two (Test Council S8-03); nor of who makes this
    // edit, who is the last to price it, as the Approve button refuses that person too (Test Council S8-Q1).
    const carriedOnEdit = await namedApproval(
      belowFloor && !c.marginApproval && priced?.quote ? carriedApproval(priced.quote, editMargin.marginCzk, [c.createdByUserId, liveTrip?.createdByUserId, actor.userID]) : null,
    );
    const values: ConsignmentValues = {
      // The quote as Sales numbers it now; the same quote sent as it read before a rename keeps the stored number.
      quoteNumber: priced?.quoteNumber ?? (f.quoteNumber && c.quoteNumber && sameSalesReference(f.quoteNumber, c.quoteNumber) ? c.quoteNumber : f.quoteNumber),
      serviceLevel: level,
      pickupDate: f.pickupDate,
      pickupTime: f.pickupTime,
      pickup: toStop(f.pickup, "PICKUP", c.pickup),
      delivery: toStop(f.delivery, "DELIVERY", c.delivery),
      load: f.load,
      promisedDate,
      // An Express fixed date's "by" hour is the delivery window's end on that day (Test Council S8-10);
      // worked out again only when the day, the level or that window moves, so a booking made before
      // keeps what it has until then.
      promisedTime:
        level === FIXED_LEVEL && level === c.serviceLevel && promisedDate === c.promisedDate && (f.delivery.windowTo ?? null) === (c.delivery.windowTo ?? null)
          ? (c.promisedTime ?? null)
          : promisedHour(level, promisedDate, f.delivery),
      ...(ltl ? { selfDelivered: ltl.selfDelivered, lastMile: ltl.lastMile, partnerHaulierCustomerId: ltl.partnerHaulierCustomerId } : {}),
      ...(priced ? { sell: priced.sell, sellCzk: priced.sell?.totalCzk ?? null, estBuyCzk: priced.estBuyCzk, chargeableKg: priced.chargeableKg } : (flip?.values ?? {})),
      ...customerPriceKept(c, internal),
      belowFloor,
      ...(carriedOnEdit ? { marginApproval: carriedOnEdit } : {}),
      department,
      internal,
    };
    // The first promise is kept; a move after it needs its reason and the customer is told (Owl Council 3, M4 · H10, D11).
    Object.assign(
      values,
      promiseMove(
        promiseStateOf(c),
        { date: promisedDate, time: values.promisedTime ?? null, final: promiseIsFinal(c.scope, level, c.promisedFinal, promisedDate) },
        input.promiseReason,
        await userName(actor.userID),
        new Date(),
        cleanPromiseCause(input.promiseCause),
      ),
    );
    const changes = changedFields(c, values);
    // An FTL order already sent that now says something else (date, place, load, level): the haulier's
    // confirmation no longer holds - it is cleared and the order is to be sent again (Owl Council 3, R5 · S2).
    // A stop's new phone, reference or note is named "details", not "place"; a goods value alone is no
    // change of the order, which prints none - it is checked against the haulier's cover instead, and
    // only one above it sends the order out again, where the cover hold stops it (Test Council S8-07 · S10-14).
    const sentOrder = liveTrip && liveTrip.kind === "FTL" && liveTrip.orderSentAt && !c.pickedUpAt ? liveTrip : null;
    const orderKeys = sentOrder
      ? orderChangeKeys([...Object.keys(changes), ...((c.promisedTime ?? null) !== (values.promisedTime ?? null) ? ["promisedTime"] : [])], c, values)
      : null;
    if (sentOrder && orderKeys?.goodsValueOnly && coverRefusal(await tripCoverOf(companyId, sentOrder, [{ ...c, load: f.load }]), sentOrder.haulierName)) {
      orderKeys.keys.push("goodsValue");
    }
    const resend = sentOrder && orderKeys ? orderChangesOf(orderKeys.keys, sentOrder.orderChangedAt ? sentOrder.orderChanges : []) : [];
    if (resend.length && c.confirmedAt) Object.assign(values, { confirmedAt: null, confirmedBy: null, status: consignmentStatus({ ...factsOf(c, liveTrip), confirmedAt: null }) });
    // A quote the consignment names from now on is held to one consignment per quote (one priced
    // from the quote was checked with its price).
    const namesNewQuote = !!values.quoteNumber && !(c.quoteNumber && sameSalesReference(values.quoteNumber, c.quoteNumber));
    if (namesNewQuote && priced?.sell?.source !== "QUOTE") {
      await this.assertQuoteNamable(c.customerId, values.quoteNumber ?? null);
      await this.assertQuoteFree(companyId, values.quoteNumber ?? null, id);
    }
    if (plan.kind === "frozen") await this.warnFrozenDepartment(c, plan.department, await userName(actor.userID));
    if (!Object.keys(changes).length && !priced) return this.get(actor, id);
    if (legPlan?.refusal && legPlan.changed) throw APIError.failedPrecondition(legPlan.refusal);
    const by = await userName(actor.userID);
    // A flip back to the customer's billing names the partner on its delivery line: asked now, as no call leaves
    // Trucking under the job's locks (services/lockOrder.ts).
    const partners = internal !== c.internal ? await this.partnerNamesFor(c, internal) : NO_PARTNERS;
    if (!partners) throw APIError.unavailable(PARTNER_NAMES_UNREAD);
    await inTx(async (tx) => {
      // A flip of the department settles an LTL consignment's trips again: their consignments and the trips first
      // (the one lock order, services/lockOrder.ts). Every other edit writes this consignment, then its own trip.
      if (ltl && internal !== c.internal && !(await this.lockWithLtlTrips(tx, companyId, c, false))) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      const row = await consignmentRepository.update(tx, companyId, id, values, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      const owes: TruckingOutboxInput[] = [];
      // The other side's price notice does not ask any more once the job changed sides.
      if (internal !== c.internal) await consignmentRepository.removeNotices(tx, companyId, id, [otherSidePriceNotice(id, internal)]);
      if (flip?.notice) await consignmentRepository.addNotice(tx, companyId, id, flip.notice);
      // Priced again: the notice that asked for this price goes; an internal one the Internal tariff still cannot price says so.
      if (priced?.sell) await consignmentRepository.removeNotices(tx, companyId, id, [internal ? `internal-price:${id}` : `customer-price:${id}`]);
      else if (priced) await consignmentRepository.addNotice(tx, companyId, id, internalNotPricedNotice(id, c.jobNumber, priced.notPriced, new Date()));
      if (internal !== c.internal) owes.push(...(await this.costsAfterFlip(tx, actor, row, liveTrip, partners)));
      else if (priced && !internal) owes.push(owed(actor, row, "costs", sellCosts(row)));
      // LTL with every leg still open: the legs are drawn again from the new route and choice.
      if (ltl && legPlan?.rebuild) {
        await legRepository.retire(tx, companyId, legPlan.legIds);
        await legRepository.insertMany(tx, newLegs(companyId, { id, pickup: f.pickup, delivery: f.delivery }, ltl, hub));
      }
      if (resend.length && liveTrip) {
        const cleared = { confirmedAt: null, confirmedVia: null, confirmedBy: null } as const;
        await tripRepository.update(
          tx,
          companyId,
          liveTrip.id,
          // The confirmation it gave stays on the order it confirmed (lib/orderCopies; Review 4, B minor 4).
          { ...cleared, ...keepingConfirmation(liveTrip), orderChangedAt: new Date(), orderChanges: resend, status: tripStatus({ ...liveTrip, ...cleared }, row) },
          { live: true },
        );
        // The haulier's confirmation leaves the job's timeline, as a voided one does.
        if (c.confirmedAt) owes.push(owed(actor, row, "stamp", { stamp: "confirmed", at: c.confirmedAt.toISOString(), voided: true }));
      }
      // FTL: the trip is picked up when the consignment is; the job learns the new dates.
      let linkExpiresAt: Date | null = null;
      if (liveTrip && dateMoved) {
        await tripRepository.update(tx, companyId, liveTrip.id, { plannedPickupDate: f.pickupDate }, { live: true });
        owes.push(owed(actor, row, "planned", { pickupDate: f.pickupDate, ...(promisedDate ? { plannedDeliveryDate: promisedDate } : {}) }));
        // The haulier's link is valid until LINK_DAYS_AFTER_PICKUP days after the planned pick-up,
        // as set at the send: a pick-up moved later carries it as far (the haulier uploads the POD
        // through it); one moved earlier never shortens it.
        linkExpiresAt = (await tripRepository.extendLink(tx, companyId, liveTrip.id, linkExpiry(f.pickupDate)))?.expiresAt ?? null;
      } else if (f.pickupDate !== c.pickupDate) {
        // No trip yet: a moved pick-up day reaches the job all the same, with the promise counted from it
        // (TRC-2657) - else the job keeps the old day, and a later change there is not taken here.
        owes.push(owed(actor, row, "planned", { pickupDate: f.pickupDate, ...(promisedDate ? { plannedDeliveryDate: promisedDate } : {}) }));
      } else if ((fixedMoved || leftFixed) && promisedDate) {
        // No trip yet: the job still learns the new agreed day, or the new level's day in place of it.
        owes.push(owed(actor, row, "planned", { plannedDeliveryDate: promisedDate }));
      }
      // Goods the customer brings: our warehouse hears of a moved day, a changed load, or that they are collected after all.
      const [expectedBefore, expectedNow] = [customerDelivery(c), customerDelivery(row)];
      if (expectedNow) {
        if (stableJson(expectedNow) !== stableJson(expectedBefore)) owes.push(owed(actor, row, "expect_arrival", expectedNow));
      } else if (expectedBefore) owes.push(owed(actor, row, "cancel_expected", { shipmentId: c.shipmentId, tripRef: c.ref }));
      await appendEvent(tx, companyId, {
        kind: "consignment_updated",
        consignmentId: id,
        tripId: liveTrip?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes,
          summary: priced
            ? priced.sell
              ? `${input.reprice ? "Repriced" : "Agreed price changed"}: ${money(priced.sell.total, priced.sell.currency)} (${priced.sell.source.toLowerCase()})`
              : `Repriced: not priced from the Internal tariff (${priced.notPriced})`
            : `Changed ${Object.keys(changes).join(", ")}${linkExpiresAt ? `; the haulier's link is valid until ${formatDay(addDays(f.pickupDate, LINK_DAYS_AFTER_PICKUP))}` : ""}${
                resend.length ? `; the transport order is to be sent again${c.confirmedAt ? " and the haulier's confirmation is cleared" : ""}` : ""
              }`,
          ...(linkExpiresAt ? { facts: { linkExpiresAt: linkExpiresAt.toISOString() } } : {}),
        },
      });
      await truckingOutboxRepository.enqueue(tx, companyId, owes);
    }).catch((err: unknown) => {
      if (isQuoteTaken(err)) throw quoteTakenMeanwhile(values.quoteNumber ?? null);
      throw err;
    });
    await deliverDue(id);
    return this.get(actor, id);
  }

  /**
   * The job's pick-up date moved in Shipments (a person's change, lib/shipmentPush): the consignment
   * takes it as an edit of its own pick-up date would - every rule of `update` (the stored price
   * kept, the promise counted again, the FTL trip's planned pick-up and the haulier's link moved,
   * the job told the new promise). The caller decided the consignment still holds the old date.
   */
  async followJobPickupDate(actor: Actor, c: TruckingConsignmentRecord, pickupDate: string): Promise<void> {
    // The loading window moves with the day, its hours kept, as the Edit form moves it (Test Council
    // S8-08: the re-sent order said "pick-up 1 Dec" on top and "30 Nov, 08:00–12:00" at the loading
    // place); a delivery window moves by as many days. An Express fixed date's stays: its day was agreed.
    const stored = storedFields(c);
    const days = dayDiff(c.pickupDate, pickupDate);
    const pickup = windowMovedBy(stored.pickup, days);
    const delivery = c.serviceLevel === FIXED_LEVEL ? stored.delivery : windowMovedBy(stored.delivery, days);
    await this.update(actor, c.id, { ...stored, pickup, delivery, pickupDate, version: c.version, reprice: false, promiseReason: "The job's pick-up date moved in Shipments" });
  }

  /**
   * In the caller's transaction: a sent FTL order no longer says what was agreed (Test Council S8-04:
   * a window agreed with the consignee) - before the pick-up it is marked changed as an edit marks
   * it: the haulier's confirmation is cleared, on the trip, the booking and the job's timeline, and
   * the order is to be sent again. Nothing when no order is out, or after the pick-up.
   */
  async orderChangedInTx(tx: Tx, actor: Pick<Actor, "userID" | "role" | "companyID">, c: TruckingConsignmentRecord, keys: string[]): Promise<boolean> {
    const companyId = actor.companyID;
    const trip = c.tripId && c.scope !== "LTL" && !c.pickedUpAt ? await tripRepository.find(companyId, c.tripId, tx) : null;
    if (!trip || trip.cancelledAt || trip.kind !== "FTL" || !trip.orderSentAt) return false;
    const resend = orderChangesOf(keys, trip.orderChangedAt ? trip.orderChanges : []);
    if (!resend.length) return false;
    const cleared = { confirmedAt: null, confirmedVia: null, confirmedBy: null } as const;
    let row = c;
    if (c.confirmedAt) {
      const updated = await consignmentRepository.update(tx, companyId, c.id, { confirmedAt: null, confirmedBy: null, status: consignmentStatus({ ...factsOf(c, trip), confirmedAt: null }) }, { tripId: trip.id, live: true });
      if (!updated) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      row = updated;
      await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "stamp", { stamp: "confirmed", at: c.confirmedAt.toISOString(), voided: true })]);
    }
    await tripRepository.update(
      tx,
      companyId,
      trip.id,
      { ...cleared, ...keepingConfirmation(trip), orderChangedAt: new Date(), orderChanges: resend, status: tripStatus({ ...trip, ...cleared }, row) },
      { live: true },
    );
    return true;
  }

  /** Any user: the customer was told of the promise's moves (Owl Council 3, D11); Needs attention stops asking. */
  async promiseTold(actor: Actor, id: string): Promise<ConsignmentDetail> {
    const { c } = await this.load(actor.companyID, id);
    const untold = (c.promiseChanges ?? []).filter((x) => !x.toldAt);
    const movedTo = untold.at(-1)?.to ?? null;
    if (!untold.length) throw APIError.failedPrecondition("No move of the promise waits for the customer to be told");
    const by = await userName(actor.userID);
    const at = new Date().toISOString();
    await inTx(async (tx) => {
      const promiseChanges = (c.promiseChanges ?? []).map((x) => (x.toldAt ? x : { ...x, toldAt: at, toldBy: by }));
      // Not only a live one: that the customer was told stays worth recording after a cancel.
      const row = await consignmentRepository.update(tx, actor.companyID, id, { promiseChanges }, { version: c.version });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "consignment_updated",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `The customer was told the promised day moved to ${movedTo ? formatDay(movedTo) : "—"}` },
      });
    });
    return this.get(actor, id);
  }

  /**
   * Any user: the customer was told of what went wrong (Owl Council 4, K17). `keys`: what the page showed, so what turned
   * up meanwhile is not recorded as told; Needs attention stops asking about those.
   */
  async customerTold(actor: Actor, id: string, keys: readonly string[]): Promise<ConsignmentDetail> {
    const asked = new Set(keys);
    const waiting = (await this.get(actor, id)).customerToTell;
    const told = waiting.filter((t) => asked.has(t.key));
    if (!told.length || told.length < asked.size) throw APIError.failedPrecondition("This changed, or was recorded, since you opened the page: reload it and look again");
    const { c } = await this.load(actor.companyID, id);
    if (c.cancelledAt || told.some((t) => c.customerTold.some((x) => x.key === t.key))) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    const by = await userName(actor.userID);
    const at = new Date().toISOString();
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, actor.companyID, id, { customerTold: [...c.customerTold, ...told.map((t) => ({ ...t, at, by }))] }, { version: c.version });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "consignment_updated",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `The customer was told: ${told.map((t) => t.text).join("; ")}` },
      });
    });
    return this.get(actor, id);
  }

  /**
   * Any user: the promised day of LTL goods moved once the gate-in made it final (Owl Council 4, F2 · K4). Before that it
   * is an estimate and follows the booking; after it no edit can move it, and goods that will come late had no honest
   * way out. With the reason and who asked, as any move: the first promise is kept (D11), the job learns the new day
   * and Needs attention asks to tell the customer.
   */
  async movePromise(actor: Actor, id: string, input: { date: string; reason: string; cause?: PromiseCause }): Promise<ConsignmentDetail> {
    const companyId = actor.companyID;
    const { c } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (c.deliveredAt) throw APIError.failedPrecondition("The goods are delivered: the promised day can no longer move");
    if (c.scope !== "LTL" || !c.gateInAt || !c.promisedFinal) throw APIError.failedPrecondition("The promised day is moved here once LTL goods have their gate-in; before that, edit the consignment");
    if (typeof input.date !== "string" || !isRealYmd(input.date)) throw bad("The new day must be a date like 2026-12-31");
    if (input.date < today()) throw bad("The new promised day cannot be in the past");
    if (input.date === c.promisedDate) throw bad("That is the promised day already");
    const cause = cleanPromiseCause(input.cause);
    const by = await userName(actor.userID);
    await inTx((tx) => this.movePromiseInTx(tx, actor, c, input.date, input.reason, cause, by));
    await deliverDue(id);
    return this.get(actor, id);
  }

  /** The move itself, in the caller's transaction; the caller checked that the day may move (a redelivery's does too, exception.service). */
  async movePromiseInTx(tx: Tx, actor: Actor, c: TruckingConsignmentRecord, date: string, reason: string, cause: PromiseCause | null, by: string): Promise<void> {
    const moved = promiseMove(promiseStateOf(c), { date, time: c.promisedTime ?? null, final: true }, reason, by, new Date(), cause);
    const row = await consignmentRepository.update(tx, actor.companyID, c.id, { promisedDate: date, ...moved }, { version: c.version, live: true });
    if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    // As long as the change it stores (promiseMove), whoever calls.
    const why = reason.trim().slice(0, MAX_REASON);
    await appendEvent(tx, actor.companyID, {
      kind: "consignment_updated",
      consignmentId: c.id,
      byUserId: actor.userID || null,
      byName: by,
      payload: {
        changes: { promisedDate: { before: c.promisedDate, after: date } },
        reason: why,
        summary: `Promised day moved${c.promisedDate ? ` from ${formatDay(c.promisedDate)}` : ""} to ${formatDay(date)}: ${why}`,
      },
    });
    await truckingOutboxRepository.enqueue(tx, actor.companyID, [owed(actor, c, "planned", { plannedDeliveryDate: date })]);
  }

  /**
   * Steps 1 and 2 of the lock order (services/lockOrder.ts) for an LTL consignment whose trips are about to be
   * settled again: the consignment (or its whole job) and every consignment on its legs' trips in one pass,
   * then those trips. False when one of its legs was put on another trip between the read and the lock: the
   * caller turns back (reload and try again) rather than lock that trip out of order.
   */
  private async lockWithLtlTrips(tx: Tx, companyId: string, c: TruckingConsignmentRecord, wholeJob: boolean): Promise<boolean> {
    const tripIds = async () => [...new Set(ltlLegsOf(c.id, await legRepository.forConsignments(companyId, [c.id], tx)).map((l) => l.tripId).filter((x): x is string => !!x))];
    const before = await tripIds();
    await lockTripCargo(tx, companyId, before, wholeJob ? { shipmentId: c.shipmentId } : { consignmentIds: [c.id] });
    return (await tripIds()).every((id) => before.includes(id));
  }

  /**
   * The names of the delivery partners an LTL consignment's page shows on its legs, read with the page, so the browser
   * asks nothing more for them. Null when the Customer Database does not answer (logged): the page says the name is not read.
   */
  private async partnerNamesOn(c: TruckingConsignmentRecord, legs: TruckingLegRecord[]): Promise<ReadonlyMap<string, string> | null> {
    const ids = c.scope === "LTL" ? partnerIdsOf(ltlLegsOf(c.id, legs)) : [];
    if (!ids.length) return NO_PARTNERS;
    try {
      return await haulierNames(ids);
    } catch (err) {
      log.warn(err, "trucking: the names of a consignment's delivery partners were not read for its page", { consignmentId: c.id });
      return null;
    }
  }

  /**
   * The names of an LTL consignment's delivery partners, for the buying lines a flip back to the customer's
   * billing sends the job: read before the transaction (no call to the Customer Database under the job's
   * locks, services/lockOrder.ts). None needed for a full truck or a flip to internal billing. Null when the
   * Customer Database does not answer (logged).
   */
  private async partnerNamesFor(c: TruckingConsignmentRecord, internal: boolean): Promise<ReadonlyMap<string, string> | null> {
    if (c.scope !== "LTL" || internal) return NO_PARTNERS;
    const ids = partnerLegsOf(ltlLegsOf(c.id, await legRepository.forConsignments(c.companyId, [c.id]))).map((l) => l.haulierCustomerId!);
    if (!ids.length) return NO_PARTNERS;
    try {
      return await haulierNames(ids);
    } catch (err) {
      log.warn(err, "trucking: the names of a consignment's delivery partners were not read", { consignmentId: c.id });
      return null;
    }
  }

  /**
   * The price a consignment takes when its job changes sides (Road ↔ another department, D20), worked out before the
   * transaction (no call under the job's locks, services/lockOrder.ts). Internal now: the Internal tariff's price, the
   * margin on it; when no Internal tariff prices it the price stays and a notice says so, as a department change in
   * Shipments cannot be refused. The customer's again after an Internal tariff price (that price is never sold): an
   * agreed price, and a quote's that still covers the load, as it was kept (customer_price, TRC-2326); else priced
   * again from the customer's source (`f.price`: the tariff, the quote, an agreed price), as the Internal side is. Only
   * when that fails it has no price and a notice asks for one, which Edit → Price again then gives - after the pick-up
   * too (update). `f`: the fields to price.
   */
  private async flipPrice(c: TruckingConsignmentRecord, internal: boolean, f: ConsignmentFields, at: Date): Promise<{ values: ConsignmentValues; notice: ConsignmentNotice | null }> {
    if (internal) {
      let why: string;
      try {
        const p = await this.internalSourcePrice(c.companyId, f);
        if (p.sell) return { values: { sell: p.sell, sellCzk: p.sell.totalCzk, chargeableKg: p.chargeableKg ?? c.chargeableKg }, notice: null };
        why = p.notPriced;
      } catch (err) {
        if (!(err instanceof APIError)) log.warn(err, "trucking: an internal consignment's price could not be worked out", { consignmentId: c.id });
        why = err instanceof APIError ? err.message : "the Internal tariff could not be rated";
      }
      return {
        values: {},
        notice: { key: `internal-price:${c.id}`, code: "INTERNAL_NOT_PRICED", text: `Job ${c.jobNumber} moved to another department: ${why}. ${c.sell ? "Until then the margin counts the customer's price" : "It has no price until then"} - Edit → Price again`, at: at.toISOString() },
      };
    }
    // The customer's price kept all along stays; an Internal tariff price, or none (booked unpriced), is priced now.
    if (c.sell ? !c.sell.internal : c.sellCzk !== null) return { values: {}, notice: null };
    const kept = c.customerPrice;
    if (kept && kept.price.source !== "TARIFF" && (kept.covers === null || kept.covers === quoteCovers(c.quoteNumber, f))) {
      return { values: { sell: kept.price, sellCzk: kept.price.totalCzk }, notice: null };
    }
    try {
      const p = await this.sourcePrice(c.companyId, c.customerId, f, c.id);
      return { values: { sell: p.sell, sellCzk: p.sell.totalCzk, chargeableKg: p.chargeableKg ?? c.chargeableKg }, notice: null };
    } catch (err) {
      if (!(err instanceof APIError)) log.warn(err, "trucking: a consignment back with Road could not be priced from the customer's source", { consignmentId: c.id });
    }
    return {
      values: { sell: null, sellCzk: null },
      notice: { key: `customer-price:${c.id}`, code: "CUSTOMER_PRICE_NEEDED", text: `Job ${c.jobNumber} is billed to the customer again: the consignment has no customer price yet - Edit → Price again`, at: at.toISOString() },
    };
  }

  /**
   * The job's department changed sides (Road ↔ another department): what the job's Costs get
   * instead. Internal now: the selling lines and the haulier's costs leave the job (an LTL trip
   * is settled again without the job), the internal line is sent as it stands. Road again: the
   * selling lines, the trip's or the partner's buying lines come back, the internal line goes.
   * `partners`: the partners' names, read before the transaction (partnerNamesFor).
   */
  private async costsAfterFlip(
    tx: Tx,
    actor: BillingActor,
    row: TruckingConsignmentRecord,
    trip: TruckingTripRecord | null,
    partners: ReadonlyMap<string, string>,
  ): Promise<TruckingOutboxInput[]> {
    const companyId = actor.companyID;
    const internal = row.internal;
    const owes: TruckingOutboxInput[] = [owed(actor, row, "costs", internal ? noCosts(consignmentSourceRef(row.id), differenceLabel(row.ref)) : sellCosts(row))];
    if (trip && row.scope === "FTL") owes.push(owed(actor, row, "costs", internal ? noCosts(tripSourceRef(trip.id)) : buyCosts(trip)));
    if (row.scope === "LTL") {
      const legs = ltlLegsOf(row.id, await legRepository.forConsignments(companyId, [row.id], tx));
      for (const l of partnerLegsOf(legs)) {
        const partner = { id: l.haulierCustomerId!, name: partners.get(l.haulierCustomerId!) ?? "" };
        owes.push(owed(actor, row, "costs", internal ? noCosts(legSourceRef(l.id)) : partnerLegCosts(l, row.ref, partner)));
      }
      for (const tripId of new Set(legs.map((l) => l.tripId).filter((x): x is string => !!x))) {
        const locked = await tripRepository.lock(tx, companyId, tripId);
        if (locked && !locked.cancelledAt) await ltlTrips.settle(tx, actor, locked);
      }
    }
    owes.push(internal ? await internalBillingService.lineOwed(tx, actor, row) : owed(actor, row, "costs", noCosts(internalSourceRef(row.id))));
    return owes;
  }

  // ---- the job's department (C7, decision 8) -------------------------------------------------------

  /**
   * Brings consignments in line with their jobs' departments as Shipments has them now (read on
   * every read of the consignments, before a POD, and by the backfill): before the POD a
   * consignment follows the job - flipping between the customer's selling lines and the internal
   * line in the same transaction; after the POD the side is frozen and a change is only logged
   * (`warn`). Never throws: when Shipments cannot be read nothing changes. Answers how many
   * consignments were written.
   */
  async refreshDepartments(actor: BillingActor, rows: TruckingConsignmentRecord[], opts: { warn: boolean }): Promise<number> {
    const live = rows.filter((c) => !c.cancelledAt && (opts.warn || !c.podReceivedAt || c.department === ""));
    if (!live.length) return 0;
    let departments: Map<string, string>;
    try {
      departments = await jobDepartments(actor, live.map((c) => c.shipmentId));
    } catch (err) {
      log.warn("trucking: job departments not read", { error: err instanceof Error ? err.message : String(err) });
      return 0;
    }
    let written = 0;
    for (const c of live) {
      const seen = departments.get(c.shipmentId);
      if (seen === undefined) continue;
      const plan = departmentPlan(c, seen);
      if (plan.kind === "same") continue;
      if (plan.kind === "frozen") {
        if (opts.warn) await this.warnFrozenDepartment(c, plan.department, "Shipments");
        continue;
      }
      if (await this.applyDepartment(actor, c, plan)) written++;
    }
    if (written) await deliverDue();
    return written;
  }

  // Writes a refresh or fill plan (guarded: the version read, the POD still empty for a refresh); false when the row changed meanwhile.
  // The cause is Shipments, not the reader: what a flip owes the job is sent as the service identity (decision 14).
  private async applyDepartment(actor: BillingActor, c: TruckingConsignmentRecord, plan: Extract<DepartmentPlan, { kind: "refresh" | "fill" }>): Promise<boolean> {
    const companyId = actor.companyID;
    const trip = c.scope === "FTL" && c.tripId ? await tripRepository.find(companyId, c.tripId) : null;
    const liveTrip = trip && !trip.cancelledAt ? trip : null;
    const flips = plan.kind === "refresh" && plan.internal !== c.internal;
    const system = flips ? await serviceActor(companyId) : null;
    // A Customer Database that does not answer leaves the consignment as it is, as Shipments not answering
    // does (refreshDepartments never throws): the next read tries again.
    const partners = flips ? await this.partnerNamesFor(c, plan.internal) : NO_PARTNERS;
    if (!partners) return false;
    // The price the new side takes (D20), worked out before the transaction, with the margin against the floor on it.
    const flip = flips ? await this.flipPrice(c, plan.internal, storedFields(c), new Date()) : null;
    const priceValues: ConsignmentValues = {};
    if (flip && "sell" in flip.values) {
      const { marginFloor } = await settingsService.get(companyId);
      const sellCzk = flip.values.sellCzk ?? null;
      Object.assign(priceValues, flip.values, { belowFloor: marginOf(sellCzk, liveTrip?.buyCzk ?? c.estBuyCzk, marginFloor).belowFloor });
    }
    return inTx(async (tx) => {
      // A flip settles an LTL consignment's trips again: their consignments and the trips first (services/lockOrder.ts).
      if (c.scope === "LTL" && plan.kind === "refresh" && plan.internal !== c.internal && !(await this.lockWithLtlTrips(tx, companyId, c, false))) return false;
      const values: ConsignmentValues = plan.kind === "refresh" ? { department: plan.department, internal: plan.internal, ...priceValues, ...customerPriceKept(c, plan.internal) } : { department: plan.department };
      const row = await consignmentRepository.update(tx, companyId, c.id, values, plan.kind === "refresh" ? { version: c.version, stampEmpty: "podReceived" } : { version: c.version, live: true });
      if (!row) return false;
      if (flips) await consignmentRepository.removeNotices(tx, companyId, c.id, [otherSidePriceNotice(c.id, plan.internal)]);
      if (flip?.notice) await consignmentRepository.addNotice(tx, companyId, c.id, flip.notice);
      const flipped = plan.kind === "refresh" && plan.internal !== c.internal;
      const side = row.internal ? "billed internally" : "billed to the customer";
      await appendEvent(tx, companyId, {
        kind: "department_changed",
        consignmentId: c.id,
        byUserId: null,
        byName: "Shipments",
        payload: {
          changes: { department: { before: c.department, after: plan.department }, ...(flipped ? { internal: { before: c.internal, after: row.internal } } : {}) },
          summary: c.department
            ? `Job ${c.jobNumber} moved from ${c.department} to ${plan.department || "no department"} in Shipments${flipped ? `: now ${side}` : ""}`
            : `Department recorded from job ${c.jobNumber}: ${plan.department || "none"} (${side})`,
          facts: { department: plan.department, internal: row.internal },
        },
      });
      if (flipped) await truckingOutboxRepository.enqueue(tx, companyId, await this.costsAfterFlip(tx, system ?? (await serviceActor(companyId)), row, liveTrip, partners));
      return true;
    });
  }

  // After the POD the side is frozen: a department change in Shipments is logged once per department, billing unchanged.
  private async warnFrozenDepartment(c: TruckingConsignmentRecord, department: string, by: string): Promise<void> {
    const events = await listEvents(c.companyId, { consignmentId: c.id });
    if (events.some((e) => e.kind === "department_change_ignored" && e.payload.facts?.department === department)) return;
    await appendEvent(db, c.companyId, {
      kind: "department_change_ignored",
      consignmentId: c.id,
      byUserId: null,
      byName: by,
      payload: {
        changes: {},
        summary: `Warning: job ${c.jobNumber} is now ${department || "without a department"} in Shipments, but the POD is in — the consignment stays ${c.internal ? `billed internally to ${c.department}` : "billed to the customer"}. Correct the billing by hand if the change is right`,
        facts: { department, frozenDepartment: c.department, internal: c.internal },
      },
    });
  }

  /**
   * Manager: the one-off backfill (and resync) of the department of every consignment that may
   * need it - consignments made before the department was recorded, and any whose job moved while
   * nobody read them. Idempotent: a second run changes nothing.
   */
  async refreshAllDepartments(actor: Actor): Promise<{ checked: number; written: number }> {
    requireManager(actor.role, "refresh the departments of consignments");
    let checked = 0;
    let written = 0;
    for (let after: string | null = null; ; ) {
      const page = await consignmentRepository.forDepartmentRefresh(actor.companyID, after, DEPARTMENT_PAGE);
      if (!page.length) break;
      checked += page.length;
      written += await this.refreshDepartments(actor, page, { warn: true });
      after = page[page.length - 1]!.id;
      if (page.length < DEPARTMENT_PAGE) break;
    }
    return { checked, written };
  }

  // ---- notices --------------------------------------------------------------------------------------

  /** Writes a notice on a consignment (once per key) with its event; false when it was there already. */
  async addNotice(tx: Tx, c: Pick<TruckingConsignmentRecord, "id" | "companyId">, notice: ConsignmentNotice, event: { kind: TruckingEventKind; summary: string; by: string; facts?: Record<string, unknown> }): Promise<boolean> {
    const added = await consignmentRepository.addNotice(tx, c.companyId, c.id, notice);
    if (added) {
      await appendEvent(tx, c.companyId, {
        kind: event.kind,
        consignmentId: c.id,
        byUserId: null,
        byName: event.by,
        payload: { changes: {}, summary: event.summary, facts: { noticeKey: notice.key, ...event.facts } },
      });
    }
    return added;
  }

  /** Manager, with a reason: takes a notice off the consignment (Needs attention) once it is dealt with. */
  async clearNotice(actor: Actor, id: string, key: unknown, reason: unknown): Promise<ConsignmentDetail> {
    requireManager(actor.role, "clear a notice");
    const why = cleanReason(reason, "how the notice was dealt with");
    const { c } = await this.load(actor.companyID, id);
    if (typeof key !== "string" || !(c.notices ?? []).some((n) => n.key === key)) throw APIError.notFound("Notice not found");
    const by = await userName(actor.userID);
    const handlers = await handlersOfJobs([c.shipmentId]);
    await inTx(async (tx) => {
      const removed = await consignmentRepository.removeNotices(tx, actor.companyID, id, [key]);
      if (!removed.length) return;
      await appendEvent(tx, actor.companyID, {
        kind: "notice_cleared",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, reason: why, summary: `Cleared: ${removed[0]!.text} — ${why}`, facts: { noticeKey: key, code: removed[0]!.code }, answer: answerOf(`Notice cleared · ${c.ref}`, `/trucking/consignments/${id}`, [], actor.userID, handlers) },
      });
    });
    return this.get(actor, id);
  }

  // ---- cancel / approve --------------------------------------------------------------------------

  /**
   * Any user, with the reason (Owl Council 3, D7: dispatchers cancel). Refused after the pick-up.
   * Its trip is cancelled with it and its Trucking cost lines removed.
   */
  async cancel(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
    const why = cleanReason(reason, "a reason for the cancellation");
    const { c, trip } = await this.load(actor.companyID, id);
    const refusal = cancelRefusal(c);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = await userName(actor.userID);
    const cancelled = await inTx((tx) => this.cancelInTx(tx, actor, c, trip, by, why, `Cancelled: ${why}`));
    // Picked up, at our warehouse or cancelled while this waited for the job: said as it is now, nothing written.
    if (!cancelled) throw APIError.failedPrecondition(cancelRefusal((await this.load(actor.companyID, id)).c) ?? CONSIGNMENT_CONFLICT);
    await deliverDue(c.scope === "LTL" ? undefined : id);
    return this.get(actor, id);
  }

  /**
   * Cancels a consignment (not picked up) and its live trip in the caller's transaction: the
   * haulier's link is revoked, the leg retired, the cost lines of both removed and the job's
   * Billing settled again (the others may now all have POD). False, with nothing written, when it
   * was picked up, gated in at our warehouse or cancelled meanwhile.
   */
  async cancelInTx(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    c: TruckingConsignmentRecord,
    trip: TruckingTripRecord | null,
    by: string,
    why: string,
    summary: string,
  ): Promise<boolean> {
    const companyId = actor.companyID;
    const now = new Date();
    // The job first: the cancel settles the job's Billing again (see lockJob). An LTL consignment's trips are
    // settled again over their other jobs' consignments: those and the trips are taken with the job (the one
    // lock order, services/lockOrder.ts).
    if (c.scope === "LTL") {
      if (!(await this.lockWithLtlTrips(tx, companyId, c, true))) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    } else await this.lockJob(tx, companyId, c.shipmentId);
    const row = await consignmentRepository.update(
      tx,
      companyId,
      c.id,
      { cancelledAt: now, cancelledBy: by, cancelReason: why, status: "CANCELLED" },
      { beforePickup: true },
    );
    if (!row) return false;
    const owes: TruckingOutboxInput[] = [owed(actor, c, "costs", noCosts(consignmentSourceRef(c.id), differenceLabel(c.ref)))];
    if (c.scope === "LTL") {
      if (customerDelivery(c)) owes.push(owed(actor, c, "cancel_expected", { shipmentId: c.shipmentId, tripRef: c.ref }));
      // Its legs leave their trips (whose prices are split again over the legs left) and a partner's delivery lines go.
      const legs = ltlLegsOf(c.id, await legRepository.forConsignments(companyId, [c.id], tx));
      for (const l of legs.filter((x) => x.buy && !x.tripId)) owes.push(owed(actor, c, "costs", noCosts(legSourceRef(l.id))));
      await legRepository.retire(tx, companyId, legs.map((l) => l.id));
      for (const tripId of new Set(legs.map((l) => l.tripId).filter((x): x is string => !!x))) {
        const locked = await tripRepository.lock(tx, companyId, tripId);
        if (locked && !locked.cancelledAt) await ltlTrips.settle(tx, actor, locked);
      }
    }
    if (trip && !trip.cancelledAt) {
      await tripRepository.update(tx, companyId, trip.id, { cancelledAt: now, cancelledBy: by, cancelReason: why, status: "CANCELLED", cancelledConsignmentId: c.id }, { live: true });
      await tripRepository.revokeLinks(tx, companyId, trip.id);
      await consignmentRepository.retireLegs(tx, companyId, trip.id);
      owes.push(owed(actor, c, "costs", noCosts(tripSourceRef(trip.id))));
      // A booking cancelled with a truck the haulier had confirmed: a manager records the cancellation
      // charges on the trip, or none (Test Council S8-Q3) - the notice stays on the cancelled booking.
      if (trip.kind === "FTL" && trip.confirmedAt) {
        await this.addNotice(tx, c, cancelChargesNotice(trip, now), { kind: "consignment_updated", summary: `Cancelled after ${trip.haulierName} confirmed trip ${trip.ref}: the cancellation charges are to be recorded, or none`, by });
      }
    }
    await appendEvent(tx, companyId, {
      kind: "consignment_cancelled",
      consignmentId: c.id,
      tripId: trip?.id ?? null,
      byUserId: actor.userID || null,
      byName: by,
      payload: { changes: { status: { before: c.status, after: "CANCELLED" } }, reason: why, summary },
    });
    await truckingOutboxRepository.enqueue(tx, companyId, owes);
    await this.settleBilling(tx, actor, c.shipmentId, c.id, by);
    // The job's other consignments may now all be delivered: it gets its delivery date (F6 · S7).
    await this.settleJobDelivery(tx, actor, row, by);
    return true;
  }

  /**
   * When the truck arrived at a stop and left it (Owl Council 3, R8): any user, as the driver or the
   * place told it. The waiting over the free time is worked out from them on the consignment page.
   */
  async stopTimes(actor: Actor, id: string, input: { stop?: unknown; arrival?: unknown; departure?: unknown; version?: unknown }): Promise<ConsignmentDetail> {
    const companyId = actor.companyID;
    const { c } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (!Number.isInteger(input.version) || input.version !== c.version) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    const which = input.stop === "PICKUP" ? "pickup" : input.stop === "DELIVERY" ? "delivery" : null;
    if (!which) throw APIError.invalidArgument("The stop must be PICKUP or DELIVERY");
    const { arrival, departure } = cleanStopTimes(input.arrival, input.departure, new Date());
    const before = c[which];
    if ((before.actualArrival ?? null) === arrival && (before.actualDeparture ?? null) === departure) return this.get(actor, id);
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, companyId, c.id, { [which]: { ...before, actualArrival: arrival, actualDeparture: departure } }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, companyId, {
        kind: "stop_times_recorded",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { [`${which}Times`]: { before: { arrival: before.actualArrival ?? null, departure: before.actualDeparture ?? null }, after: { arrival, departure } } },
          summary: `${which === "pickup" ? "Pick-up" : "Delivery"}: arrived ${arrival ? stampText(new Date(arrival)) : "—"}, left ${departure ? stampText(new Date(departure)) : "—"}`,
        },
      });
    });
    return this.get(actor, id);
  }

  /**
   * The goods go back to the sender after loading (Owl Council 3, R7 · H6): any user, with the reason,
   * on a full truck picked up and not delivered. The delivery stop becomes the pick-up place (the one
   * it was is kept), an order already sent is to be sent again, and Needs attention asks a manager to
   * record what the haulier and the customer are charged on the trip. `also`: what is written with it
   * (the next step of a failed delivery, exception.service).
   */
  async returnToSender(actor: Actor, id: string, reason: unknown, also?: (tx: Tx, by: string) => Promise<void>): Promise<ConsignmentDetail> {
    const why = cleanReason(reason, "why the goods go back");
    const companyId = actor.companyID;
    const { c, trip } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (c.scope !== "FTL") throw APIError.failedPrecondition("A return after loading is for a full truck");
    if (!c.pickedUpAt) throw APIError.failedPrecondition("The goods are not picked up yet: cancel the booking instead");
    if (c.deliveredAt) throw APIError.failedPrecondition("The goods are delivered");
    if (c.returned) throw APIError.failedPrecondition("The goods are already on their way back to the sender");
    if (!trip || trip.cancelledAt) throw APIError.failedPrecondition("The consignment has no trip");
    const by = await userName(actor.userID);
    const now = new Date();
    // What the order's "changed since it was sent" mark said before the return, so an undo can put it back (Review 4, minor 9).
    const returned: ReturnRecord = {
      at: now.toISOString(),
      by,
      reason: why,
      delivery: c.delivery,
      orderBefore: trip.orderSentAt ? { changedAt: trip.orderChangedAt ? trip.orderChangedAt.toISOString() : null, changes: trip.orderChangedAt ? (trip.orderChanges ?? []) : [] } : null,
    };
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, companyId, c.id, { delivery: returnStop(c.pickup, c.delivery), returned }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      // The haulier's order said another unloading place: it is to be sent again (R5 · S2).
      if (trip.orderSentAt) {
        await tripRepository.update(tx, companyId, trip.id, { orderChangedAt: now, orderChanges: orderChangesOf(["delivery"], trip.orderChangedAt ? trip.orderChanges : []) }, { live: true });
      }
      await consignmentRepository.addNotice(tx, companyId, c.id, {
        key: `returned:${c.id}`,
        code: "RETURNED_TO_SENDER",
        text: `Going back to the sender after loading (${why}): a manager records what the haulier and the customer are charged on trip ${trip.ref}`,
        at: now.toISOString(),
      });
      await appendEvent(tx, companyId, {
        kind: "consignment_returned",
        consignmentId: c.id,
        tripId: trip.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { delivery: { before: c.delivery, after: row.delivery } },
          reason: why,
          summary: `Goods go back to the sender after loading: ${why}`,
        },
      });
      await also?.(tx, by);
    });
    return this.get(actor, id);
  }

  /**
   * Manager, with the reason: takes back a "Return to sender" recorded by mistake (Test Council S11-07) - any user may
   * record one, and it could not be undone: the real consignee survived only in the history, and an order sent again
   * told the haulier to drive the goods back. While the goods are not delivered and no charge of the return is on the
   * trip: the delivery stop is the consignee's again and the notice that asked for the return's charges goes. An order
   * sent again since the return says the sender's address, so it is to be sent once more; one not sent since still
   * says the consignee's, and its "send again" is left for the dispatcher to judge (it cannot be told from an earlier change).
   */
  async undoReturn(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
    requireManager(actor.role, "undo a return to the sender");
    const why = cleanReason(reason, "why the return is undone");
    const companyId = actor.companyID;
    const { c, trip } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (!c.returned) throw APIError.failedPrecondition("The goods are not going back to the sender");
    if (c.deliveredAt) throw APIError.failedPrecondition("The goods are delivered back to the sender: the return can no longer be undone");
    if (trip?.charges?.kind === "RETURNED") {
      throw APIError.failedPrecondition(`The return's charges are recorded on trip ${trip.ref}: the return can no longer be undone here`);
    }
    const by = await userName(actor.userID);
    const now = new Date();
    const back = c.returned.delivery;
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, companyId, c.id, { delivery: back, returned: null }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      // An order sent again since the return tells the haulier to unload at the sender's: it goes out once more.
      const resent = !!trip && !trip.cancelledAt && !!trip.orderSentAt && trip.orderSentAt.toISOString() > c.returned!.at;
      if (trip && resent) {
        await tripRepository.update(tx, companyId, trip.id, { orderChangedAt: now, orderChanges: orderChangesOf(["delivery"], trip.orderChangedAt ? trip.orderChanges : []) }, { live: true });
      } else if (trip && !trip.cancelledAt && c.returned!.orderBefore && trip.orderChangedAt?.toISOString() === c.returned!.at) {
        // Not sent since the return, and nothing else changed on the order since (the mark is still the return's own): the
        // haulier's order says the consignee's address, as it did. The "send again" mark goes back to what it was before
        // the return - none, or an earlier change still waiting (Review 4, minor 9). A return recorded before this was kept
        // has no `orderBefore`: its mark is left, the dispatcher sends the order once more.
        const before = c.returned!.orderBefore;
        await tripRepository.update(tx, companyId, trip.id, { orderChangedAt: before.changedAt ? new Date(before.changedAt) : null, orderChanges: before.changes }, { live: true });
      }
      await consignmentRepository.removeNotices(tx, companyId, c.id, [`returned:${c.id}`]);
      // A failed delivery asks for its next step again.
      await exceptionRepository.clearReturnStep(tx, companyId, c.id);
      await appendEvent(tx, companyId, {
        kind: "consignment_returned",
        consignmentId: c.id,
        tripId: trip?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { delivery: { before: c.delivery, after: back } },
          reason: why,
          summary: `Return to the sender undone: the goods go to the consignee again${resent ? "; the transport order is to be sent again" : ""}: ${why}`,
          facts: { undone: true },
        },
      });
    });
    return this.get(actor, id);
  }

  /**
   * Manager, only while the margin is below the floor and not yet approved - and never their own:
   * not by who booked the consignment or planned its trip (Owl Council 3, M2 · R6).
   */
  async approveMargin(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
    return this.answerMargin(actor, id, reason, true);
  }

  /**
   * "Not at this price" (Owl Council 4, F7): the same manager who may approve it refuses it, with the reason. The
   * transport order stays stopped; it waits for a manager again once the margin is better, or the desk asks again
   * with a note (askMarginAgain). It may still be approved after all.
   */
  async refuseMargin(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
    return this.answerMargin(actor, id, reason, false);
  }

  /**
   * The margin as its page shows it. LTL: judged with its legs' shares of their trips and its partner's price; real
   * where invoiced and approved; with its cancelled trucks' charges and the claims accepted.
   */
  private async moneyNow(companyId: string, c: TruckingConsignmentRecord, trip: TruckingTripRecord | null) {
    const [{ marginFloor }, { legs, tripOf }, real] = await Promise.all([
      settingsService.get(companyId),
      c.scope === "LTL" ? this.ltlContext(companyId, [c.id]) : Promise.resolve({ legs: [], tripOf: new Map<string, TruckingTripRecord>() }),
      consignmentRepository.legRealCosts(companyId, [c.id]),
    ]);
    return moneyOf(c, trip, marginFloor, legs, real, await this.bookingMoney(companyId, [c], legs, tripOf));
  }

  private async answerMargin(actor: Actor, id: string, reason: unknown, approved: boolean): Promise<ConsignmentDetail> {
    requireManager(actor.role, `${approved ? "approve" : "refuse"} a margin below the floor`);
    const why = cleanReason(reason, approved ? "a reason for the approval" : "why not at this price");
    const { c, trip } = await this.load(actor.companyID, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (ownMargin(actor.userID, c, trip)) throw APIError.permissionDenied(OWN_MARGIN);
    // Nor by whoever last changed the price the margin is made of (Test Council S8-Q1).
    const liveTripId = trip && !trip.cancelledAt ? trip.id : null;
    if (lastPricedBy(await listEvents(actor.companyID, { consignmentId: c.id }), liveTripId).includes(actor.userID)) throw APIError.permissionDenied(OWN_MARGIN);
    const m = await this.moneyNow(actor.companyID, c, trip);
    if (!m.belowFloor) throw APIError.failedPrecondition("The margin is not below the floor");
    if (m.marginApproved) throw APIError.failedPrecondition("This margin is already approved");
    if (!approved && m.marginRefused) throw APIError.failedPrecondition("This margin is already refused");
    const by = await userName(actor.userID);
    // The approval line names both people (Test Council S8-Q2): one person with two logins books with
    // one and approves with the other - the server can only compare user ids, the history shows the names.
    const booker = c.createdByUserId ? await userName(c.createdByUserId) : "";
    const planner = trip && !trip.cancelledAt && trip.createdByUserId && trip.createdByUserId !== c.createdByUserId ? await userName(trip.createdByUserId) : "";
    const people = [booker ? `booked by ${booker}` : "", planner ? `trip planned by ${planner}` : ""].filter(Boolean).join(", ");
    const answer = { byUserId: actor.userID, byName: by, at: new Date().toISOString(), reason: why, marginCzk: m.marginCzk };
    // Told in their bell: who booked it, planned its trip, is in Handled By on the job or left the manager a note that still stands (Council Outlay 16, D15).
    const note = await approvalNoteRepository.find(actor.companyID, "margin", id);
    const told = [c.createdByUserId, liveTripId ? trip!.createdByUserId : null, noteAuthorOf(note, marginAnsweredAt(c))];
    const handlers = await handlersOfJobs([c.shipmentId]);
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, actor.companyID, id, approved ? { marginApproval: answer, marginRefusal: null } : { marginRefusal: answer }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: approved ? "margin_approved" : "margin_refused",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          reason: why,
          summary: `Margin ${m.marginCzk === null ? "" : money(m.marginCzk, "CZK")} ${approved ? "approved below the floor" : "refused, not at this price,"} by ${by}${people ? ` (${people})` : ""}: ${why}`,
          facts: { marginCzk: m.marginCzk, marginPercent: m.marginPercent },
          answer: answerOf(`Margin ${approved ? "approved" : "refused"} · ${c.ref}`, `/trucking/consignments/${id}`, told, actor.userID, handlers),
        },
      });
    });
    return this.get(actor, id);
  }

  /**
   * The desk asks for a refused margin again, with a note: it waits for a manager once more. Nothing to do when no refusal
   * stands (false). `alsoInTx` runs in the same transaction (the note that asks: managersApprovals.service saveNote).
   */
  async askMarginAgain(actor: Actor, id: string, text: string, alsoInTx?: (tx: Tx) => Promise<void>): Promise<boolean> {
    const { c, trip } = await this.load(actor.companyID, id);
    const refusal = c.marginRefusal;
    if (c.cancelledAt || !refusal || !(await this.moneyNow(actor.companyID, c, trip)).marginRefused) return false;
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, actor.companyID, id, { marginRefusal: { ...refusal, askedAgainAt: new Date().toISOString() } }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "consignment_updated",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `Asked a manager again about the refused margin: ${text}`, facts: { marginAskedAgain: true } },
      });
      await alsoInTx?.(tx);
    });
    return true;
  }

  // ---- stamps ------------------------------------------------------------------------------------

  /**
   * Any user (POD received without a POD document: a manager). Set once by a guarded UPDATE: a
   * second stamp is refused with "Already stamped". In the lifecycle order; at = null is now, a
   * past time within 7 days is allowed.
   */
  async stamp(actor: Actor, id: string, kind: StampKind, at: string | null, podCheck?: unknown, overrideReason?: unknown): Promise<ConsignmentDetail> {
    // A user who stamps POD received has the POD in front of them: they say how it came back (Owl Council 3, R9 · C2).
    const check = kind === "podReceived" ? cleanPodCheck(podCheck) : undefined;
    if (check) await this.assertCheckFits(actor.companyID, id, check);
    const override = typeof overrideReason === "string" && overrideReason.trim() ? cleanReason(overrideReason, "a reason for stamping it all the same") : undefined;
    await this.stampChecked(actor, id, kind, at, { by: await userName(actor.userID), source: "USER", manager: isManager(actor.role), check, overrideReason: override });
    return this.get(actor, id);
  }

  /**
   * A manager's check sent with a POD's replacement (Review 4, minor 2), refused before anything is stored as a check
   * of its own is: Clean over the replaced file's "with remarks" from the haulier needs the reason, and on LTL our
   * warehouse must not have damaged or missing pieces of the job open.
   */
  async assertReplacementCheck(companyId: string, consignmentId: string, replaced: PodWord, check: PodCheckValues): Promise<void> {
    if (overHaulierRemarks(replaced, check) && !hasPodReason(check)) throw bad(POD_CLEAN_REASON_NEEDED);
    await this.assertCheckFits(companyId, consignmentId, check);
  }

  /** LTL: a clean POD while our warehouse noted damaged or missing pieces of the job is refused. */
  private async assertCheckFits(companyId: string, id: string, check: PodCheckValues): Promise<void> {
    if (check.condition !== "CLEAN") return;
    const { c } = await this.load(companyId, id);
    if (c.scope === "LTL" && (await hubNotedDamageOrRefuse(c.shipmentId))) throw APIError.failedPrecondition(HUB_NOTED_DAMAGE);
  }

  /**
   * Any user: our team's check of a POD that is in - one the haulier uploaded (Owl Council 3, R9 ·
   * C2). Clean, or with remarks, which open a delivery exception of their kind: it holds Billing until
   * it is closed. Billing then settles as for a POD stamped in the app.
   */
  async checkPod(actor: Actor, id: string, input: unknown): Promise<ConsignmentDetail> {
    const check = cleanPodCheck(input);
    const companyId = actor.companyID;
    const { c } = await this.load(companyId, id);
    const early = podCheckRefusal(c, check, false);
    if (early) throw APIError.failedPrecondition(early);
    const refusal = podCheckRefusal(c, check, c.scope === "LTL" && check.condition === "CLEAN" && (await hubNotedDamageOrRefuse(c.shipmentId)));
    if (refusal) throw APIError.failedPrecondition(refusal);
    const pod = await truckingDocumentRepository.podOf(companyId, c.id);
    // The check is of the file the person looked at (Test Council S6-04): one replaced or uploaded again meanwhile is looked at first.
    if (check.documentId && pod && pod.id !== check.documentId) throw APIError.aborted(POD_FILE_CHANGED);
    // Clean over the haulier's "with remarks" needs a few words why, kept in the history (Test Council S6-Q1 (b)).
    const overHaulier = overHaulierRemarks(pod, check);
    if (overHaulier && !hasPodReason(check)) throw bad(POD_CLEAN_REASON_NEEDED);
    const by = await userName(actor.userID);
    const priced = await this.withInternalPrice(c, check);
    await inTx(async (tx) => {
      await this.lockJob(tx, companyId, c.shipmentId);
      // Read again under the job's lock: a POD replaced in this very moment is not checked unseen (S6-04).
      const now = await truckingDocumentRepository.podOf(companyId, c.id, tx);
      if ((pod?.id ?? null) !== (now?.id ?? null)) throw APIError.aborted(POD_FILE_CHANGED);
      await this.writePodCheck(tx, actor, c, priced, by, { version: c.version }, overHaulier ? overHaulierNote(pod, check) : "");
      await this.settleBilling(tx, actor, c.shipmentId, c.id, by);
    });
    await deliverDue(id);
    return this.get(actor, id);
  }

  /**
   * A checked POD replaced by another file (Test Council S9-Q6): podReplaced has taken the old file's check
   * back in this transaction (S6-04); when the manager checked the new file and sent that check with the
   * replacement, it is written at once, as any POD check is - with remarks it opens its exception, clean it
   * settles the job's Billing again. In the caller's transaction, the job locked.
   */
  async checkReplacedPodInTx(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    consignmentId: string,
    check: PodCheckValues,
    by: string,
    /** The file that was replaced: a haulier's "with remarks" on it is said in the history beside a Clean check (Review 4, minor 2) */
    replaced?: PodWord | null,
  ): Promise<void> {
    const row = await consignmentRepository.find(actor.companyID, consignmentId, tx);
    if (!row || !row.podReceivedAt || row.cancelledAt || row.podCheckedAt) return;
    await this.writePodCheck(tx, actor, row, check, by, {}, overHaulierRemarks(replaced, check) ? overHaulierNote(replaced, check) : "");
    await this.settleBilling(tx, actor, row.shipmentId, row.id, by);
  }

  /**
   * A POD check with what an internal job is charged for it, worked out here - before the caller's transaction
   * takes the job's lock (Review 4, B lock minor 1). After the POD the side is frozen, and before it the check's
   * own write is fenced by the version read, so the consignment priced here is the one charged.
   */
  private async withInternalPrice(c: TruckingConsignmentRecord, check: PodCheckValues): Promise<PricedPodCheck> {
    return c.internal ? { ...check, internalPrice: await internalBillingService.price(c.companyId, internalRateRequest(c)) } : check;
  }

  /**
   * In the caller's transaction (the job locked): the POD's check on the consignment - guarded, the
   * POD in and not checked yet - with its event, and with remarks the delivery exception they open.
   */
  private async writePodCheck(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    c: TruckingConsignmentRecord,
    check: PricedPodCheck,
    by: string,
    guard: { version?: number },
    /** Added to the history line: why clean over the haulier's word, or that there is no POD file (Test Council S6-Q1, S6-Q2) */
    note = "",
  ): Promise<TruckingConsignmentRecord> {
    const companyId = actor.companyID;
    const row = await consignmentRepository.update(
      tx,
      companyId,
      c.id,
      { podCheckedAt: new Date(), podCheckedBy: by, podCheckedByUserId: actor.userID || null, podCondition: check.condition, podRemarks: check.remarks },
      { ...guard, podUnchecked: true },
    );
    if (!row) {
      const now = await consignmentRepository.find(companyId, c.id, tx);
      if (now?.podCheckedAt) throw APIError.alreadyExists(POD_ALREADY_CHECKED);
      throw APIError.aborted(CONSIGNMENT_CONFLICT);
    }
    await appendEvent(tx, companyId, {
      kind: "pod_checked",
      consignmentId: c.id,
      tripId: c.tripId,
      byUserId: actor.userID || null,
      byName: by,
      payload: {
        changes: {},
        summary: `${check.condition === "CLEAN" ? "POD checked: clean, no remarks" : `POD checked: with remarks (${check.remarkKind?.toLowerCase()}): ${check.remarks.slice(0, 200)}`}${note}`,
        ...(note && check.reason ? { reason: check.reason } : {}),
        facts: { condition: check.condition, remarkKind: check.remarkKind, ...(note ? { overRemarks: true } : {}) },
      },
    });
    // A job of another department is charged from the Internal tariff once OUR TEAM has checked the POD, as Billing
    // waits for the check (Test Council S6-Q3 (b)): no longer on the haulier's unchecked upload.
    // Its price was worked out before the transaction (withInternalPrice): rating calls other services, and
    // none is called under the job's lock (Review 4, B lock minor 1). Only a check sent with a POD replacement
    // - an API-only path - still prices here.
    if (row.internal) {
      await internalBillingService.chargeDelivered(tx, actor, row, by, check.internalPrice ?? (await internalBillingService.price(companyId, internalRateRequest(row))));
    }
    if (check.condition === "REMARKS") {
      const x = podRemarksException(check);
      const created = await exceptionRepository.insert(tx, {
        companyId,
        consignmentId: c.id,
        legId: null,
        kind: x.kind,
        failedReason: null,
        cause: "UNKNOWN",
        amount: null,
        currency: "CZK",
        description: x.description,
        pieces: null,
        waitingMinutes: null,
        createdByUserId: actor.userID || null,
        createdBy: by,
      });
      await appendEvent(tx, companyId, {
        kind: "exception_created",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary: `${exceptionLineText(created)} recorded from the POD's remarks: ${check.remarks.slice(0, 200)}`,
          facts: { exceptionId: created.id, kind: x.kind, failedReason: null, cause: "UNKNOWN", fromPodCheck: true },
        },
      });
      // The job is told with the check (Owl Council 3, S5): its chat, and a damage or shortage its claims file.
      await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "exception_notice", exceptionNoticeOf(created, c.ref))]);
    }
    return row;
  }

  /**
   * Sets one stamp with every check of `stamp` (the lifecycle order, the trip's transport order,
   * an LTL consignment's legs and gate-in, the time), as `who`: a user, or the haulier through the
   * portal (source HAULIER, never a manager). Delivers what the job is owed.
   */
  async stampChecked(
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    id: string,
    kind: StampKind,
    at: string | null,
    who: { by: string; source: "USER" | "HAULIER"; manager: boolean; check?: PodCheckValues; overrideReason?: string },
  ): Promise<void> {
    if (!STAMP_KINDS.includes(kind)) throw bad("Unknown stamp");
    // A user's POD received comes with its check; the haulier's waits for ours (Owl Council 3, R9 · C2).
    if (kind === "podReceived" && who.source === "USER" && !who.check) throw bad("Say how the POD came back: clean, or with remarks");
    const loaded = await this.load(actor.companyID, id);
    // The POD freezes the consignment's department: take the job's as it is now first (C7).
    const refreshed = kind === "podReceived" && !loaded.c.podReceivedAt && (await this.refreshDepartments(actor, [loaded.c], { warn: false }));
    const { c, trip } = refreshed ? await this.load(actor.companyID, id) : loaded;
    const facts = factsOf(c, trip);
    if (facts[STAMP_COLUMNS[kind].at]) throw APIError.alreadyExists("Already stamped");
    const refusal = await this.stampRefusalOf(c, trip, kind, who.manager);
    if (refusal) throw APIError.failedPrecondition(refusal);
    // A sanctions hit on the haulier found after the order went out (Test Council S10-Q1): the goods are
    // not confirmed or loaded with it - by the haulier never, by us only on a manager's word with the reason.
    const hit = (kind === "confirmed" || kind === "pickedUp") && c.scope !== "LTL" && trip && !trip.cancelledAt ? await haulierHit(trip.haulierCustomerId, actor) : null;
    if (hit && trip) {
      if (who.source === "HAULIER") throw APIError.failedPrecondition(ORDER_ON_HOLD_HAULIER);
      if (!who.manager || !who.overrideReason) {
        throw APIError.failedPrecondition(`${trip.haulierName}: its sanctions screening found ${hitWords(hit)} — only a manager stamps ${STAMP_LABEL[kind]} now, with the reason`);
      }
    }
    // An order a blocked haulier has not confirmed is new work (Council Outlay 16, D25 (c)): it is not confirmed for it, and
    // goods it took all the same are stamped by a manager. An LTL consignment's goods go with its pick-up run: the same
    // while the run is neither confirmed nor gone, as its Departed (ltl.service tripStampChecked).
    const order = await this.unconfirmedOrderOf(c, trip, kind);
    let overBlocked = false;
    let overPapers: HaulierIssue[] = [];
    if (order) {
      const { blocked, papers } = await confirmStopsOf(c.companyId, order.haulierCustomerId);
      overBlocked = blocked && kind === "pickedUp" && who.manager;
      if (blocked && !overBlocked) {
        if (who.source === "HAULIER") throw APIError.failedPrecondition(ORDER_ON_HOLD_HAULIER);
        throw APIError.failedPrecondition(`${order.haulierName} is blocked and had not confirmed the order: ${kind === "confirmed" ? "a manager unblocks it first, or give the trip to another haulier" : "only a manager stamps Picked up now"}`);
      }
      // Its insurance or licence ended since the send, or it became an unreliable VAT payer (Owl Council 4, F5): a manager's, with the reason.
      if (papers.length && !overBlocked) {
        if (who.source === "HAULIER") throw APIError.failedPrecondition(ORDER_ON_HOLD_HAULIER);
        if (!who.manager || !who.overrideReason) {
          throw APIError.failedPrecondition(`${order.haulierName}: ${papers.map((i) => i.message).join("; ")} — only a manager stamps ${STAMP_LABEL[kind]} now, with the reason`);
        }
        overPapers = papers;
      }
    }
    // A manager's POD stamp with no POD file says why, and the history says "without a POD file" (Test Council S6-Q2 (b)).
    if (kind === "podReceived" && who.source === "USER" && who.check && !hasPodReason(who.check)) {
      const onFile = await truckingDocumentRepository.podOf(c.companyId, c.id);
      if (!onFile) throw bad(POD_NO_FILE_REASON_NEEDED);
      // The haulier's file with its "with remarks" stays on record after a manager's void of the stamp: stamping it again
      // "Clean" asks why, as the check does (Review 4, minor 2; Test Council S6-Q1 (b)).
      if (overHaulierRemarks(onFile, who.check)) throw bad(POD_CLEAN_REASON_NEEDED);
    }
    const time = stampTime(at, new Date(), c.createdAt);
    assertAfterEarlier(kind, facts, time);
    // A user's POD stamp is checked with it, and the check charges an internal job: priced before the lock.
    const check = kind === "podReceived" && who.check ? await this.withInternalPrice(c, who.check) : who.check;
    await inTx(async (tx) => {
      await this.stampInTx(tx, actor, c, trip, kind, time, who.by, who.source, check);
      if (hit && trip) {
        await appendEvent(tx, actor.companyID, {
          kind: "consignment_updated",
          consignmentId: c.id,
          tripId: trip.id,
          byUserId: actor.userID || null,
          byName: who.by,
          payload: {
            changes: {},
            reason: who.overrideReason,
            summary: `${STAMP_LABEL[kind]} stamped although ${trip.haulierName}'s sanctions screening found ${hitWords(hit)}: ${who.overrideReason}`,
            facts: { screeningOverride: hit },
          },
        });
      }
      if (overPapers.length && order) {
        await appendEvent(tx, actor.companyID, {
          kind: "consignment_updated",
          consignmentId: c.id,
          tripId: order.id,
          byUserId: actor.userID || null,
          byName: who.by,
          payload: {
            changes: {},
            reason: who.overrideReason,
            summary: `${STAMP_LABEL[kind]} stamped by a manager although ${order.haulierName}: ${overPapers.map((i) => i.message).join("; ")} (${who.overrideReason})`,
            facts: { papersOverride: overPapers.map((i) => i.code) },
          },
        });
      }
      if (overBlocked && order) {
        await appendEvent(tx, actor.companyID, {
          kind: "consignment_updated",
          consignmentId: c.id,
          tripId: order.id,
          byUserId: actor.userID || null,
          byName: who.by,
          payload: {
            changes: {},
            // A reason given is kept, as over the papers: the page asks for one when the haulier's papers ended besides.
            ...(who.overrideReason ? { reason: who.overrideReason } : {}),
            summary: `${STAMP_LABEL[kind]} stamped by a manager although ${order.haulierName} is blocked and had not confirmed the order${who.overrideReason ? ` (${who.overrideReason})` : ""}`,
            facts: { blockedOverride: true },
          },
        });
      }
    });
    await deliverDue(id);
  }

  /** Why the stamp may not be set on the consignment now (FTL or LTL rules), or null. */
  async stampRefusalOf(c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, kind: StampKind, manager: boolean): Promise<string | null> {
    const hasPod = kind === "podReceived" ? await truckingDocumentRepository.hasPod(c.companyId, c.id) : false;
    const opts = { hasPod, manager };
    return c.scope === "LTL"
      ? ltlStampRefusal(kind, c, await this.ltlContext(c.companyId, [c.id]).then((x) => ltlFactsOf(c, x.legs, x.tripOf).legs), opts)
      : stampRefusal(kind, factsOf(c, trip), opts);
  }

  /**
   * The order a Confirmed or Picked up stamp goes on that its haulier has not confirmed, or null: a full truck's trip; an
   * LTL consignment's pick-up run for Picked up, while that run has not left either (once it left it runs, and its goods
   * were taken on its own Departed).
   */
  private async unconfirmedOrderOf(c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, kind: StampKind): Promise<TruckingTripRecord | null> {
    if (kind !== "confirmed" && kind !== "pickedUp") return null;
    // A confirmation kept on the order's copy (our own change cleared it, lib/orderCopies) is the haulier's: running work.
    if (c.scope !== "LTL") return trip && !trip.cancelledAt && !trip.confirmedAt && !confirmationKept(trip) ? trip : null;
    if (kind !== "pickedUp") return null;
    const { legs, tripOf } = await this.ltlContext(c.companyId, [c.id]);
    const pickup = ltlLegsOf(c.id, legs).find((l) => l.kind === "PICKUP" && l.tripId);
    const run = pickup?.tripId ? tripOf.get(pickup.tripId) : undefined;
    return run && !run.cancelledAt && !run.confirmedAt && !confirmationKept(run) && !run.departedAt ? run : null;
  }

  /**
   * Sets one stamp in the caller's transaction (guarded: the stamp still empty, the version as
   * read), with the status, the trip's status, the event and what the job is owed. Throws
   * "Already stamped" (409) when it was set meanwhile, a conflict when anything else changed.
   */
  async stampInTx(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    c: TruckingConsignmentRecord,
    trip: TruckingTripRecord | null,
    kind: StampKind,
    time: Date,
    by: string,
    source: "USER" | "HAULIER",
    /** POD received by a user: its check, written with the stamp (Owl Council 3, R9 · C2) */
    check?: PodCheckValues,
    /**
     * "POD": nobody stamped it - the haulier's POD upload proves it happened and stamps it at the delivery's
     * time. Kept in the event so "Picked up on time" leaves it out (Test Council S9-03).
     */
    from?: "POD",
  ): Promise<TruckingConsignmentRecord> {
    const companyId = actor.companyID;
    // The job first: a POD settles the job's Billing over all its consignments (a no-op when the
    // caller's transaction holds the job already).
    await this.lockJob(tx, companyId, c.shipmentId);
    // Then its trip, as the lock leaves it (services/lockOrder.ts, step 2): a vehicle change committed while this
    // waited cleared the haulier's confirmation and asks for the order to be sent again (Test Council S10-01). A
    // Confirmed or Picked up worked out from the copy read before would confirm the old order over it - and the send
    // again would then keep that confirmation.
    const live = trip && !trip.cancelledAt ? ((await tripRepository.lock(tx, companyId, trip.id)) ?? trip) : null;
    if (live && !live.cancelledAt && live.orderChangedAt && (kind === "confirmed" || kind === "pickedUp")) {
      throw APIError.failedPrecondition(source === "HAULIER" ? ORDER_CHANGED_HAULIER : ORDER_CHANGED_SEND_FIRST);
    }
    const cols = STAMP_COLUMNS[kind];
    const next: ConsignmentFacts = { ...factsOf(c, live ?? trip), [cols.at]: time };
    const status = c.scope === "LTL" ? await this.ltlStatusAfter(tx, companyId, c, { [cols.at]: time }) : consignmentStatus(next);
    const values: ConsignmentValues = { [cols.at]: time, [cols.by]: by, status };
    if (kind === "podReceived") values.podSource = source;
    const row = await consignmentRepository.update(tx, companyId, c.id, values, { stampEmpty: kind, version: c.version });
    if (!row) {
      const now = await consignmentRepository.find(companyId, c.id, tx);
      if (now?.[cols.at]) throw APIError.alreadyExists("Already stamped");
      throw APIError.aborted(CONSIGNMENT_CONFLICT);
    }
    // POD received by a user with no POD file on record (a manager's): said in the history (Test Council S6-Q2 (b)).
    const pod = kind === "podReceived" ? await truckingDocumentRepository.podOf(companyId, c.id, tx) : null;
    const withoutFile = kind === "podReceived" && source === "USER" && !pod;
    if (live && !live.cancelledAt) {
      const tripValues = kind === "confirmed" && !live.confirmedAt ? { confirmedAt: time, confirmedVia: "USER" as const, confirmedBy: by } : {};
      const status = tripStatus({ ...live, ...tripValues }, row);
      if (status !== live.status || Object.keys(tripValues).length) await tripRepository.update(tx, companyId, live.id, { ...tripValues, status }, { live: true });
    }
    await appendEvent(tx, companyId, {
      kind: "stamp_set",
      consignmentId: c.id,
      tripId: trip?.id ?? null,
      byUserId: source === "USER" ? actor.userID || null : null,
      byName: by,
      payload: {
        changes: { [kind]: { before: null, after: time.toISOString() } },
        summary: `${STAMP_LABEL[kind]}: ${stampText(time)}${source === "HAULIER" ? " (by the haulier)" : ""}${from === "POD" ? ", taken from its POD: the real time is not known" : ""}${withoutFile ? ` — without a POD file${check?.reason ? `: ${check.reason}` : ""}` : ""}`,
        ...(withoutFile && check?.reason ? { reason: check.reason } : {}),
        facts: { kind, source, ...(from ? { from } : {}), ...(withoutFile ? { withoutFile: true } : {}) },
      },
    });
    if (kind === "confirmed" || kind === "pickedUp") {
      await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "stamp", { stamp: kind, at: time.toISOString() })]);
    }
    if (kind === "delivered") {
      // The job's delivery date only once every live consignment of it is delivered (Owl Council 3, F6 · S7).
      await this.settleJobDelivery(tx, actor, row, by);
      if (c.scope === "LTL") await this.markDeliveryLeg(tx, companyId, c.id, true);
    }
    if (kind === "podReceived") {
      // A user's stamp is checked with it; a haulier's POD waits for our check before Billing (Owl Council 3, R9 · C2).
      // A job of another department is charged from the Internal tariff with that check (writePodCheck; Test Council S6-Q3 (b)).
      if (check) await this.writePodCheck(tx, actor, row, check, by, {}, overHaulierRemarks(pod, check) ? overHaulierNote(pod, check) : "");
      await this.settleBilling(tx, actor, c.shipmentId, c.id, by);
      // The job's people and its customer ask for the POD on the shipment, not in Trucking.
      if (pod) {
        await truckingOutboxRepository.enqueue(tx, companyId, [
          owed(actor, c, "pod", { fileName: pod.fileName, contentType: pod.contentType, sha256: pod.sha256, storageKey: pod.storageKey, stampedAt: time.toISOString() }),
        ]);
      }
    }
    return row;
  }

  /** The status an LTL consignment gets with `patch` applied to its stamps / gate times. */
  async ltlStatusAfter(tx: Tx, companyId: string, c: TruckingConsignmentRecord, patch: Partial<TruckingConsignmentRecord>): Promise<ConsignmentStatus> {
    const { legs, tripOf } = await this.ltlContext(companyId, [c.id], tx);
    return ltlStatus(ltlFactsOf({ ...c, ...patch }, legs, tripOf));
  }

  // The delivery leg is done when the consignment is delivered (and back to planned when voided).
  private async markDeliveryLeg(tx: Tx, companyId: string, consignmentId: string, done: boolean): Promise<void> {
    const leg = ltlLegsOf(consignmentId, await legRepository.forConsignments(companyId, [consignmentId], tx)).find((l) => l.kind === "DELIVERY");
    if (!leg) return;
    const status = done ? "DONE" : leg.tripId || leg.buy ? "PLANNED" : "OPEN";
    if (leg.status !== status) await legRepository.update(tx, companyId, leg.id, { status });
  }

  /**
   * The job's lock: every consignment of the job, locked in id order. Every transaction that stamps
   * a consignment, cancels one or settles the job's Billing takes it first - before it writes a
   * consignment or inserts a row naming one (a document, a charge: that locks the consignment row
   * too) - and settleBilling then locks the same rows again, which costs nothing. Without it two
   * PODs of one job at the same moment each wrote their own consignment and then waited for the
   * other's in settleBilling: a deadlock.
   */
  /**
   * The job's delivery date (Owl Council 3, F6 · S7): once every live consignment of the job is delivered,
   * the last delivery's day goes to the job; across two months, Needs attention says the invoice's tax
   * date is the last delivery's. Nothing while one is still on its way.
   */
  async settleJobDelivery(tx: Tx, actor: Pick<Actor, "userID" | "role" | "companyID">, c: TruckingConsignmentRecord, by: string): Promise<void> {
    const companyId = actor.companyID;
    const all = await consignmentRepository.forShipmentLocked(tx, companyId, c.shipmentId);
    const { date, months } = jobDelivery(all);
    if (!date) return;
    await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "delivered", { actualDeliveryDate: date })]);
    if (months.length > 1) {
      await this.addNotice(
        tx,
        c,
        { key: `months:${c.shipmentId}`, code: "DELIVERED_ACROSS_MONTHS", text: acrossMonthsText(c.jobNumber, months), at: new Date().toISOString() },
        { kind: "delivered_across_months", summary: `Job ${c.jobNumber} delivered across month-end (${months.join(", ")})`, by },
      );
    }
  }

  async lockJob(tx: Tx, companyId: string, shipmentId: string): Promise<void> {
    await consignmentRepository.forShipmentLocked(tx, companyId, shipmentId);
  }

  /**
   * The Billing rule: when every live (not cancelled) consignment of the job has its POD, checked by
   * our team (Owl Council 3, R9 · C2), and no delivery exception of theirs is open, they become
   * READY_TO_BILL and the job is owed the "Billing" step (once). Runs in the transaction of the
   * change, with the job's consignments locked (checking the last POD or closing the last exception
   * runs it again). Returns how many became ready.
   */
  async settleBilling(tx: Tx, actor: Pick<Actor, "userID" | "role" | "companyID">, shipmentId: string, causedBy: string, by: string): Promise<number> {
    const companyId = actor.companyID;
    const all = await consignmentRepository.forShipmentLocked(tx, companyId, shipmentId);
    const live = all.filter((x) => !x.cancelledAt);
    if (!live.length || !live.every((x) => x.podReceivedAt && x.podCheckedAt)) return 0;
    const open = await exceptionRepository.openCounts(companyId, live.map((x) => x.id), tx);
    if ([...open.values()].some((n) => n > 0)) return 0;
    const pending = live.filter((x) => !x.readyToBillAt);
    if (!pending.length) return 0;
    const now = new Date();
    for (const x of pending) {
      await consignmentRepository.update(tx, companyId, x.id, { readyToBillAt: now, status: "READY_TO_BILL" }, { stampSet: "podReceived", live: true });
      await appendEvent(tx, companyId, {
        kind: "ready_to_bill",
        consignmentId: x.id,
        byUserId: null,
        byName: by,
        payload: { changes: {}, summary: `Every consignment of job ${x.jobNumber} has its POD: ready to bill, the job goes to Billing` },
      });
    }
    await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, { id: causedBy, shipmentId }, "billing", {})]);
    return pending.length;
  }

  /**
   * Clears a stamp with the reason (the event of the stamp stays). A later stamp must be voided
   * first. Any user voids the haulier's confirmation; the later stamps stay with a manager (D7).
   */
  async voidStamp(actor: Actor, id: string, kind: StampKind, reason: unknown): Promise<ConsignmentDetail> {
    if (!STAMP_KINDS.includes(kind)) throw bad("Unknown stamp");
    if (voidNeedsManager(kind)) requireManager(actor.role, "void a stamp");
    const why = cleanReason(reason, "a reason for voiding the stamp");
    const { c, trip } = await this.load(actor.companyID, id);
    const facts = factsOf(c, trip);
    const cols = STAMP_COLUMNS[kind];
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (!facts[cols.at]) throw APIError.failedPrecondition("This stamp is not set");
    const refusal = voidRefusal(kind, facts);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = await userName(actor.userID);
    const companyId = actor.companyID;
    await inTx(async (tx) => {
      // The job first: a voided POD takes the job's other consignments out of Billing (see lockJob).
      await this.lockJob(tx, companyId, c.shipmentId);
      // Then its trip, as the lock leaves it (services/lockOrder.ts, step 2): the trip's status is worked out from the
      // trip as it is now - one confirmed or sent again while this waited is not written back as the copy read before had it.
      const live = trip && !trip.cancelledAt ? ((await tripRepository.lock(tx, companyId, trip.id)) ?? trip) : null;
      const next: ConsignmentFacts = { ...factsOf(c, live ?? trip), [cols.at]: null, ...(kind === "podReceived" ? { readyToBillAt: null } : {}) };
      const status =
        c.scope === "LTL"
          ? await this.ltlStatusAfter(tx, companyId, c, { [cols.at]: null, ...(kind === "podReceived" ? { readyToBillAt: null } : {}) })
          : consignmentStatus(next);
      const values: ConsignmentValues = { [cols.at]: null, [cols.by]: null, status };
      if (c.scope === "LTL" && kind === "delivered") await this.markDeliveryLeg(tx, companyId, c.id, false);
      // A voided delivery takes the job's delivery date away: the job is not delivered as a whole now (F6 · S7).
      if (kind === "delivered") await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "delivered", { actualDeliveryDate: "" })]);
      // A voided POD takes its check with it: the next one is checked again (Owl Council 3, R9 · C2).
      if (kind === "podReceived") {
        Object.assign(values, { podSource: null, readyToBillAt: null, podCheckedAt: null, podCheckedBy: null, podCheckedByUserId: null, podCondition: null, podRemarks: "" });
      }
      const row = await consignmentRepository.update(tx, companyId, id, values, { stampSet: kind, version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      if (live && !live.cancelledAt) {
        const tripValues = kind === "confirmed" ? { confirmedAt: null, confirmedVia: null, confirmedBy: null } : {};
        await tripRepository.update(tx, companyId, live.id, { ...tripValues, status: tripStatus({ ...live, ...tripValues }, row) }, { live: true });
      }
      await appendEvent(tx, companyId, {
        kind: "stamp_voided",
        consignmentId: id,
        tripId: trip?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { [kind]: { before: (facts[cols.at] as Date).toISOString(), after: null } },
          reason: why,
          summary: `${STAMP_LABEL[kind]} voided: ${why}`,
          facts: { kind },
        },
      });
      // The stamp's fact leaves the job's timeline (found by the stamp's instant, see stampFactId).
      const stampedAt = (facts[cols.at] as Date).toISOString();
      if (kind === "confirmed" || kind === "pickedUp") {
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "stamp", { stamp: kind, at: stampedAt, voided: true })]);
      }
      if (kind === "podReceived") {
        // Only the POD's fact is taken back (a stamp that handed no file over added none, and the void
        // then changes nothing). The file it handed over stays in the shipment's Documents: only a
        // manager deletes a document there, and a corrected POD comes as a file of its own.
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "pod", { stampedAt, voided: true })]);
        await this.unsettleBilling(tx, actor, c, by);
        if (c.internal) await internalBillingService.reverseDelivered(tx, actor, c, by, `POD voided: ${why}`);
      }
    });
    await deliverDue(id);
    return this.get(actor, id);
  }

  /**
   * In the caller's transaction, the job locked: a checked POD was replaced by another file (Test Council S6-04). The
   * check was made on the old file, so it is taken back - the new file waits for our check again, the job's consignments
   * leave "ready to bill" as after a void, and an internal job's charge is reversed until the new check charges it again.
   * Nothing when the POD was not checked yet.
   */
  async podReplaced(tx: Tx, actor: Pick<Actor, "userID" | "role" | "companyID">, consignmentId: string, by: string, files: string, how: "replaced" | "arrived" = "replaced"): Promise<void> {
    const companyId = actor.companyID;
    const c = await consignmentRepository.find(companyId, consignmentId, tx);
    if (!c || c.cancelledAt || !c.podReceivedAt || !c.podCheckedAt) return;
    const status = c.readyToBillAt ? "POD_RECEIVED" : c.status;
    const row = await consignmentRepository.update(
      tx,
      companyId,
      c.id,
      { podCheckedAt: null, podCheckedBy: null, podCheckedByUserId: null, podCondition: null, podRemarks: "", readyToBillAt: null, status },
      { stampSet: "podReceived", version: c.version, live: true },
    );
    if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    await appendEvent(tx, companyId, {
      kind: "document_replaced",
      consignmentId: c.id,
      tripId: c.tripId,
      // Arrived from the haulier: the actor is the app's own identity, no user of ours.
      byUserId: how === "arrived" ? null : actor.userID || null,
      byName: by,
      payload: {
        changes: {},
        summary:
          how === "arrived"
            ? `POD check taken back: it was made without a POD file, and a file is in now (${files}) — look at it and check the POD`
            : `POD check taken back: it was made on the replaced file (${files}) — check the new POD`,
        facts: { podCheckCleared: true },
      },
    });
    await this.unsettleBilling(tx, actor, c, by, how === "arrived" ? "uploaded after its check" : "replaced");
    if (c.internal) await internalBillingService.reverseDelivered(tx, actor, c, by, how === "arrived" ? "POD file uploaded after the check: charged again once it is checked" : "POD replaced: charged again once the new POD is checked");
  }

  /**
   * In the caller's transaction, the job locked: a POD FILE has just been stored for a consignment whose POD received
   * was stamped before it - a manager's stamp without a file (Review 4, M1). The check given with that stamp was made
   * on no file, so the file's arrival takes it back, whoever uploaded it (the haulier's link, the portal, a user): the
   * file - and a haulier's "with remarks" on it - is looked at and checked by our team, the job leaves Ready to bill,
   * and the haulier's invoice waits for that check instead of approving itself the moment any file is on record. The
   * file also goes to the job, as a POD's file does with its stamp. False when the POD is not stamped yet (the stamp
   * that follows handles all of it).
   */
  async podFileArrived(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    consignmentId: string,
    by: string,
    file: { fileName: string; contentType: string; sha256: string; storageKey: string },
  ): Promise<boolean> {
    const c = await consignmentRepository.find(actor.companyID, consignmentId, tx);
    if (!c || c.cancelledAt || !c.podReceivedAt) return false;
    await this.podReplaced(tx, actor, consignmentId, by, file.fileName, "arrived");
    await truckingOutboxRepository.enqueue(tx, actor.companyID, [owed(actor, c, "pod", { ...file, stampedAt: c.podReceivedAt.toISOString() })]);
    return true;
  }

  // A POD voided: the job's consignments that were ready to bill go back to POD received. The
  // job's Shipment Status is not changed back (it may be invoiced already); the event says so.
  private async unsettleBilling(tx: Tx, actor: Pick<Actor, "companyID">, c: TruckingConsignmentRecord, by: string, how: "voided" | "replaced" | "uploaded after its check" = "voided"): Promise<void> {
    const all = await consignmentRepository.forShipmentLocked(tx, actor.companyID, c.shipmentId);
    // The job went to Billing on this POD and stays there in Shipments: the desk is told, in Needs attention, to tell
    // whoever invoices it - an invoice may be out already (Test Council S6-Q5 (b), the part inside Trucking).
    if (c.readyToBillAt) {
      await this.addNotice(
        tx,
        c,
        {
          key: `out-of-billing:${c.shipmentId}`,
          code: "OUT_OF_BILLING",
          text: `Job ${c.jobNumber} went to Billing, and the POD of ${c.ref} was ${how} since: the job stays in Billing in Shipments — tell whoever invoices it, an invoice may be out already`,
          at: new Date().toISOString(),
        },
        { kind: "stamp_voided", summary: `Job ${c.jobNumber} was in Billing when the POD of ${c.ref} was ${how}: noted in Needs attention`, by },
      );
    }
    for (const x of all.filter((y) => y.readyToBillAt && y.id !== c.id && !y.cancelledAt)) {
      await consignmentRepository.update(tx, actor.companyID, x.id, { readyToBillAt: null, status: "POD_RECEIVED" }, { live: true });
      await appendEvent(tx, actor.companyID, {
        kind: "stamp_voided",
        consignmentId: x.id,
        byUserId: null,
        byName: by,
        payload: {
          changes: {},
          summary: `No longer ready to bill: the POD of ${c.ref} was ${how}. Job ${c.jobNumber} stays in its Shipment Status — change it in Shipments if needed`,
        },
      });
    }
  }

  // ---- the job was deleted -----------------------------------------------------------------------

  /**
   * Shipments deleted the job: its open consignments are cancelled (with their trips, links and
   * cost lines), those already picked up are kept with an event, and what is still owed to the
   * job is cancelled. Runs without a user (the subscription): what the re-settled trips owe other
   * jobs is sent as the service identity ("Trucking (system)"); idempotent.
   */
  async retireShipment(shipmentId: string, companyId: string): Promise<void> {
    const rows = (await consignmentRepository.list(companyId, { shipmentId })).filter((x) => !x.cancelledAt);
    const system = rows.length ? await serviceActor(companyId) : null;
    for (const c of rows) {
      const trip = c.tripId ? await tripRepository.find(companyId, c.tripId) : null;
      await inTx(async (tx) => {
        const cancelled = !c.pickedUpAt && !c.gateInAt && (await this.cancelInTx(tx, system!, c, trip, "Shipments", "The job was deleted in Shipments", "Cancelled: the job was deleted in Shipments"));
        // A redelivered message notes a kept consignment once.
        if (!cancelled && !(await hasEvent(tx, companyId, c.id, "shipment_deleted"))) {
          await appendEvent(tx, companyId, {
            kind: "shipment_deleted",
            consignmentId: c.id,
            byUserId: null,
            byName: "Shipments",
            payload: { changes: {}, summary: `Job ${c.jobNumber} was deleted in Shipments; the goods are already picked up, so the consignment is kept` },
          });
        }
        // Kept with no job to bill: Needs attention says so until a manager clears it (written once, by its key).
        if (!cancelled) await consignmentRepository.addNotice(tx, companyId, c.id, jobDeletedNotice(c.id, c.jobNumber, new Date()));
      });
    }
    await inTx((tx) => truckingOutboxRepository.cancelForShipment(tx, companyId, shipmentId, "the job was deleted in Shipments"));
  }
}

// ---- helpers ----------------------------------------------------------------------------------------

/**
 * A Road consignment with no customer price: none at all, or the Internal tariff's kept from when its job was another
 * department's (that price is never sold, D20). It may be priced after the pick-up too (update), or it could never be billed.
 */
export function customerPriceMissing(c: Pick<TruckingConsignmentRecord, "internal" | "sell">): boolean {
  return !c.internal && (!c.sell || !!c.sell.internal);
}

/** The key of the price notice that no longer applies once the job is `internal` (or Road's again): the other side's. */
const otherSidePriceNotice = (consignmentId: string, internal: boolean) => (internal ? `customer-price:${consignmentId}` : `internal-price:${consignmentId}`);

/** The notice a consignment kept after its job was deleted in Shipments puts in Needs attention (once per consignment). */
export const jobDeletedNotice = (consignmentId: string, jobNumber: string, at: Date): ConsignmentNotice => ({
  key: `job-deleted:${consignmentId}`,
  code: "JOB_DELETED",
  text: `Job ${jobNumber} was deleted in Shipments after the pick-up: the consignment has no job to bill and cannot be moved to another one - charge it by hand on the right job in Shipments, then a manager clears this`,
  at: at.toISOString(),
});

/**
 * The hour the delivery is promised by: an Express level's own (10:00, 12:00), or an Express fixed
 * date's "by" time - the end of the delivery window when it falls on the agreed day. Printed before,
 * it was never measured: a delivery at 17:00 against "by 14:00" counted on time (Test Council S8-10).
 */
function promisedHour(level: ServiceLevelCode | null | undefined, promisedDate: string | null, delivery: Pick<StopInput, "windowTo">): string | null {
  const own = promisedHourOf(level);
  if (own || level !== FIXED_LEVEL || !promisedDate || !delivery.windowTo) return own;
  const end = new Date(delivery.windowTo);
  return !Number.isNaN(end.getTime()) && businessDay(end) === promisedDate ? businessTime(end) : null;
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A stop with its window moved by whole days, the Prague hours kept (across a clock change too). */
function windowMovedBy<S extends Pick<StopInput, "windowFrom" | "windowTo">>(s: S, days: number): S {
  const moved = (v: string | null): string | null => {
    if (!v || !days) return v;
    const at = new Date(v);
    return Number.isNaN(at.getTime()) ? v : businessInstant(addDays(businessDay(at), days), businessTime(at)).toISOString();
  };
  return { ...s, windowFrom: moved(s.windowFrom), windowTo: moved(s.windowTo) };
}

/** The consignment's fields as stored, in the shape of an input (for comparing). */
function storedFields(c: TruckingConsignmentRecord): ConsignmentFields {
  const stop = ({ id: _id, kind: _kind, actualArrival: _a, actualDeparture: _d, ...s }: Stop): StopInput => s;
  return {
    quoteNumber: c.quoteNumber,
    serviceLevel: c.serviceLevel,
    pickupDate: c.pickupDate,
    pickupTime: c.pickupTime,
    pickup: stop(c.pickup),
    delivery: stop(c.delivery),
    load: c.load,
    price: { source: "TARIFF" },
    scope: c.scope,
    selfDelivered: c.selfDelivered,
    lastMile: c.scope === "LTL" ? c.lastMile : null,
    partnerHaulierCustomerId: c.scope === "LTL" ? c.partnerHaulierCustomerId : null,
    // Last, where fieldsOf puts it (lockedPart compares the two as JSON).
    fixedDeliveryDate: c.serviceLevel === FIXED_LEVEL ? c.promisedDate : null,
  };
}

// What may not change after the pick-up: everything but the stops' notes and references.
/**
 * A load as compared: the ADR document fields a load booked before they were asked lacks read as
 * "" (Owl Council 3, C3), and the keys in one order - so an older load is not "changed" by being read.
 */
function comparableLoad(l: LoadInput | null | undefined): Record<string, unknown> | null {
  if (!l) return null;
  return Object.fromEntries(
    Object.entries({ adrShippingName: "", adrTunnelCode: "", adrQuantity: "", goodsValue: null, goodsValueCurrency: "CZK", goodsValueNotGiven: false, ...l }).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/**
 * What an edit after the pick-up must leave as it is. `valueOpen`: the booking says nothing of what the goods are worth,
 * so that may still be given - the onward order of groupage needs it (Owl Council 4, K1). Once given it is locked as the rest.
 */
function lockedPart(f: ConsignmentFields, price: ConsignmentFields["price"], valueOpen: boolean): string {
  const stop = (s: StopInput) => ({ ...s, notes: "", reference: "" });
  // By value, the order of the keys aside: a stored stop comes back from Postgres in another key
  // order than a typed one, and as plain text the two never matched (Test Council S8-01).
  return stableJson({ ...f, price, pickup: stop(f.pickup), delivery: stop(f.delivery), load: comparableLoad(valueOpen ? { ...f.load, goodsValue: null, goodsValueCurrency: "CZK", goodsValueNotGiven: false } : f.load) });
}

const COMPARED: (keyof ConsignmentValues)[] = [
  "department",
  "internal",
  "quoteNumber",
  "serviceLevel",
  "pickupDate",
  "pickupTime",
  "pickup",
  "delivery",
  "load",
  "promisedDate",
  "promisedTime",
  "sell",
  "selfDelivered",
  "lastMile",
  "partnerHaulierCustomerId",
];

/** What a quote's price covers: its quote, and the lane and load it was priced for (quoteCoverKey). */
const quoteCovers = (quoteNumber: string | null, f: ConsignmentFields): string =>
  `${quoteNumber ?? ""}|${quoteCoverKey(f, { fromPostcode: f.pickup.postcode, toPostcode: f.delivery.postcode })}`;

/**
 * The customer's price an Internal tariff price takes the place of, kept for the day the job comes back to Road (TRC-2326:
 * an agreed price was lost, as no tariff gives it again); nothing more to keep once the consignment is the customer's.
 */
function customerPriceKept(c: TruckingConsignmentRecord, internal: boolean): ConsignmentValues {
  if (!internal) return c.customerPrice ? { customerPrice: null } : {};
  if (!c.sell || c.sell.internal) return {};
  return { customerPrice: { price: c.sell, covers: c.sell.source === "QUOTE" ? quoteCovers(c.quoteNumber, storedFields(c)) : null } };
}

/** The fields an update changes, with before and after. */
function changedFields(c: TruckingConsignmentRecord, v: ConsignmentValues): Record<string, { before: unknown; after: unknown }> {
  const out: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of COMPARED) {
    if (!(key in v)) continue;
    const before = (c as Record<string, unknown>)[key] ?? null;
    const after = (v as Record<string, unknown>)[key] ?? null;
    // By value, the order of the keys aside (Test Council S8-01): the stops, the load and the price are
    // jsonb, which Postgres reads back in its own key order - compared as text, an untouched loading
    // or unloading place was "changed" on every save, and a sent order lost its confirmation.
    const same = key === "load" ? sameValue(comparableLoad(before as LoadInput), comparableLoad(after as LoadInput)) : sameValue(before, after);
    if (!same) out[key] = { before, after };
  }
  return out;
}

const ORDER: StampKind[] = ["confirmed", "pickedUp", "delivered", "podReceived"];

// A stamp's time may not be before the stamp it follows (a delivery before its pick-up).
function assertAfterEarlier(kind: StampKind, facts: ConsignmentFacts, time: Date): void {
  const i = ORDER.indexOf(kind);
  for (const earlier of ORDER.slice(1, i).reverse()) {
    const at = facts[STAMP_COLUMNS[earlier].at];
    if (at) {
      if (time < at) throw bad(`${STAMP_LABEL[kind]} cannot be before ${STAMP_LABEL[earlier].toLowerCase()} (${stampText(at)})`);
      return;
    }
  }
}

/** "15 Oct 2026 10:30" in Prague time. */
export const stampText = (d: Date) =>
  `${formatDay(businessDay(d))} ${new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit", hour12: false }).format(d)}`;

/** The Internal tariff rating of a consignment: its level and scope, rated on the pick-up date; null when it cannot be rated (no level, not CZ → CZ). */
function internalRateRequest(c: TruckingConsignmentRecord): RateRequest | null {
  if (!c.serviceLevel || !bothCz(c)) return null;
  return { ...rateRequestOf(c, null, c.serviceLevel, scopeOf(c)), includeBuy: false, includeInternal: true };
}

/** Why a consignment can no longer be cancelled, or null. */
function cancelRefusal(c: Pick<TruckingConsignmentRecord, "cancelledAt" | "pickedUpAt" | "gateInAt">): string | null {
  if (c.cancelledAt) return "The consignment is already cancelled";
  if (c.pickedUpAt) return "The goods are picked up: the consignment can no longer be cancelled";
  if (c.gateInAt) return "The goods are at our warehouse: the consignment can no longer be cancelled";
  return null;
}

/** No partner names: none needed. */
const NO_PARTNERS: ReadonlyMap<string, string> = new Map();
const PARTNER_NAMES_UNREAD = "The delivery partner's name could not be read from the Customer Database - try again in a moment";

/** An LTL consignment's legs a partner delivers at its own price (not on a trip of ours). */
const partnerLegsOf = (legs: TruckingLegRecord[]) => legs.filter((l) => l.buy && !l.tripId && l.haulierCustomerId);

/** Partners' names from the Customer Database, by id. */
export async function haulierNames(ids: string[]): Promise<Map<string, string>> {
  const { hauliers } = await customers._internalHaulierList({ ids: [...new Set(ids)] });
  return new Map(hauliers.map((h) => [h.id, h.companyName]));
}

/** The trip of an LTL consignment's leg under way (the first planned leg), for the list. */
function currentTrip(consignmentId: string, legs: TruckingLegRecord[], tripOf: Map<string, TruckingTripRecord>): TruckingTripRecord | null {
  const leg = ltlLegsOf(consignmentId, legs).find((l) => l.status === "PLANNED" && l.tripId);
  return leg?.tripId ? (tripOf.get(leg.tripId) ?? null) : null;
}

/** What identifies a stop's place for the legs (the name and address, not the contact or notes). */
const placeKey = (s: StopInput) => JSON.stringify([s.name, s.street, s.postcode, s.city, s.country, s.siteId]);

const emptyCounts = (): ConsignmentCounts => ({
  attention: 0,
  pickupToday: 0,
  deliveryToday: 0,
  podMissing: 0,
  readyToBill: 0,
  openFtlWithoutHaulier: 0,
  avizacePending: 0,
  openExceptions: 0,
  pickupPassed: 0,
  pickupNext: 0,
  notConfirmed: 0,
  late: 0,
});

const DELIVERED_OR_LATER: ConsignmentStatus[] = ["DELIVERED", "POD_RECEIVED", "READY_TO_BILL"];

/** What the list works out per consignment for the views that need more than the list item (ids). */
export interface ViewFlags {
  /** The first working day after today (a Friday: Monday) - "Pick-ups next working day" (R3) */
  nextWorkingDay?: string;
  /** The last day of "soon": two working days ahead (a Friday: Tuesday), for the ADR and Express tiles (Council Outlay 16, D3) */
  soon?: string;
  /** Prague clock now, minutes since midnight: an Express hour passed today is late (R5 · S2) */
  minutes?: number;
  /** Delivered more than 2 working days ago without POD */
  podMissing: ReadonlySet<string>;
  /** Needs an avizace, none recorded, not delivered */
  avizacePending: ReadonlySet<string>;
  /** Groupage the customer brings to our warehouse: no pick-up leg, so no pick-up truck (ltlRules legKindsFor) */
  selfDelivered: ReadonlySet<string>;
}

/** Every consignment in work as the list shows it, with its signals and what they were read from. */
export interface JudgedInWork {
  /** The Prague day judged by */
  day: string;
  judged: { item: ConsignmentListItem; signals: ConsignmentSignal[] }[];
  flags: ViewFlags;
  /** The sanctions screening of the customers and hauliers asked before the pick-up, by company id */
  screenings: ReadonlyMap<string, ScreeningRead>;
  /** The haulier (company id) of each consignment's trip */
  haulierOf: ReadonlyMap<string, string>;
  /** False when the cargo claims of the jobs could not be read: none is said */
  claimsKnown: boolean;
  /** False when the days off of a stop's country abroad could not be read: a stop on its holiday may go unsaid */
  stopDaysKnown: boolean;
  /** The ids of the LTL consignments not delivered that nobody can plan: our warehouse's address is not set */
  ltlWithoutHub: string[];
  /** The ids of those ordered or on their way whose goods value is not known, ticked "the customer gave none" or not: the haulier's cover was not checked */
  coverUnchecked: string[];
  /** The company's own days off around the day; [] when they could not be read */
  holidays: readonly string[];
  /** False when the company's own days off could not be read: weekends and public holidays only */
  holidaysKnown: boolean;
}

const ON_THE_ROAD: readonly ConsignmentStatus[] = ["PICKED_UP", "ON_LINEHAUL", "OUT_FOR_DELIVERY"];

const NO_FLAGS: ViewFlags = { podMissing: new Set(), avizacePending: new Set(), selfDelivered: new Set() };

/** Not picked up, and its pick-up is at most two working days ahead (one whose day has passed too). */
const pickupSoon = (i: ConsignmentListItem, flags: ViewFlags) => !!flags.soon && i.pickupDate <= flags.soon && BEFORE_PICKUP.includes(i.status);

/** Whether a consignment is in a worklist view. */
export function inView(i: ConsignmentListItem, view: ConsignmentView, day: string, flags: ViewFlags = NO_FLAGS): boolean {
  // A cancelled consignment is in no worklist - except Needs attention while a notice is on it (a cancel after the invoice).
  if (i.status === "CANCELLED") return view === "attention" && i.needsAttention.length > 0;
  switch (view) {
    case "attention":
      return i.needsAttention.length > 0;
    case "pickupToday":
      return i.pickupDate === day && ["BOOKED", "PLANNED", "ORDERED", "CONFIRMED"].includes(i.status);
    case "deliveryToday":
      // A late delivery is not dropped at midnight (Owl Council 3, R3): due today or before, not delivered.
      return !!i.promisedDate && i.promisedDate <= day && !DELIVERED_OR_LATER.includes(i.status);
    case "pickupNext":
      // Friday sees Monday's pick-ups (R3).
      return !!flags.nextWorkingDay && i.pickupDate > day && i.pickupDate <= flags.nextWorkingDay && ["BOOKED", "PLANNED", "ORDERED", "CONFIRMED"].includes(i.status);
    case "notConfirmed":
      // As the Trips tab's "Trips not confirmed" reads its trips: the order sent, no confirmation (a rejected one too). FTL only: an LTL run is a trip of its own.
      return i.scope === "FTL" && i.status === "ORDERED";
    case "late":
      return isLate(i.promisedDate, DELIVERED_OR_LATER.includes(i.status), day, i.promisedTime ?? null, flags.minutes ?? null);
    case "podMissing":
      return flags.podMissing.has(i.id);
    case "readyToBill":
      return i.status === "READY_TO_BILL";
    case "avizacePending":
      return flags.avizacePending.has(i.id);
    case "openExceptions":
      return i.openExceptions > 0;
    case "openFtl":
      return i.scope === "FTL" && i.status === "BOOKED" && !i.tripId;
    case "pickupPassed":
      // The dispatcher's most urgent case (User Council T6's other half, mock council R23): the day
      // has gone and no truck is ordered - no trip yet, or its transport order not sent. Groupage the
      // customer brings in gets no pick-up truck, so ordering one cannot clear it: it is not counted.
      return i.pickupDate < day && (i.status === "BOOKED" || i.status === "PLANNED") && !flags.selfDelivered.has(i.id);
    case "onRoad":
      return ON_THE_ROAD.includes(i.status);
    case "atWarehouse":
      return i.status === "AT_HUB";
    case "adrSoon":
      return i.adr && pickupSoon(i, flags);
    case "expressSoon":
      return !!i.serviceLevel?.startsWith("EXP_") && pickupSoon(i, flags);
  }
}

export function countsOf(items: ConsignmentListItem[], day: string, flags: ViewFlags = NO_FLAGS): ConsignmentCounts {
  const n = (view: ConsignmentView) => items.filter((i) => inView(i, view, day, flags)).length;
  return {
    attention: n("attention"),
    pickupToday: n("pickupToday"),
    deliveryToday: n("deliveryToday"),
    podMissing: n("podMissing"),
    readyToBill: n("readyToBill"),
    openFtlWithoutHaulier: n("openFtl"),
    avizacePending: n("avizacePending"),
    openExceptions: n("openExceptions"),
    pickupPassed: n("pickupPassed"),
    pickupNext: n("pickupNext"),
    notConfirmed: n("notConfirmed"),
    late: n("late"),
  };
}

/** The Warehouse's OSD exceptions of a job (read-only); [] when the warehouse cannot be read. */
async function warehouseExceptionsOf(shipmentId: string): Promise<WarehouseExceptionItem[]> {
  try {
    return (await warehouse._internalWarehouseExceptionsForShipments({ shipmentIds: [shipmentId] })).exceptions;
  } catch (err) {
    log.warn("trucking: warehouse exceptions not read", { shipmentId, error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

export const consignmentService = new ConsignmentService();

/** A POD file's own word from the haulier, as the check reads it. */
type PodWord = { source: string; haulierCondition: "CLEAN" | "REMARKS" | null; haulierRemarks: string };

/** Our check says Clean although the haulier said the POD has remarks (Test Council S6-Q1 (b)). */
const overHaulierRemarks = (pod: PodWord | null | undefined, check: PodCheckValues): boolean =>
  check.condition === "CLEAN" && pod?.source === "HAULIER" && pod.haulierCondition === "REMARKS";

/** What the history says of it, with the reason given. */
const overHaulierNote = (pod: PodWord | null | undefined, check: PodCheckValues): string =>
  ` — although the haulier says "with remarks"${pod?.haulierRemarks ? ` (${pod.haulierRemarks.slice(0, 200)})` : ""}: ${check.reason ?? ""}`;

export const HUB_NOT_READ = "Our warehouse could not be asked about damaged or missing pieces of this job just now: try again in a moment, or check the POD with remarks";

/**
 * LTL: whether our warehouse has an open Damaged or Short exception for the job (a clean POD does not fit it). Fails
 * closed (Test Council S6-11): when the warehouse cannot be read a clean check is refused,
 * rather than passed as "none noted".
 */
async function hubNotedDamageOrRefuse(shipmentId: string): Promise<boolean> {
  let exceptions: WarehouseExceptionItem[];
  try {
    exceptions = (await warehouse._internalWarehouseExceptionsForShipments({ shipmentIds: [shipmentId] })).exceptions;
  } catch (err) {
    log.warn("trucking: warehouse exceptions not read for a POD check", { shipmentId, error: err instanceof Error ? err.message : String(err) });
    throw APIError.unavailable(HUB_NOT_READ);
  }
  return exceptions.some((x) => x.status === "open" && (x.kind === "Damaged" || x.kind === "Short"));
}
