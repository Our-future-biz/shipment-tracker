import { randomUUID } from "node:crypto";
import { acrossMonthsText, jobDelivery } from "../lib/jobDelivery";
import { cleanStopTimes } from "../lib/stopTimes";
import { sameValue, stableJson } from "../lib/sameValue";
import { returnStop, type ReturnRecord } from "../lib/tripCharges";
import { czHolidays } from "../lib/czHolidays";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, quotes, shipments, warehouseConcept } from "~encore/clients";
import { db, inTx, type Tx } from "../db/db";
import { consignmentRepository, type WorklistFilter, STAMP_COLUMNS, type ConsignmentValues } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { truckingOutboxRepository, type TruckingOutboxInput } from "../repositories/truckingOutbox.repository";
import { appendEvent, hasEvent, listEvents } from "../repositories/event.repository";
import { exceptionRepository } from "../repositories/exception.repository";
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
  ConsignmentStatus,
  ConsignmentView,
  HubAddress,
  LegKind,
  PriceLine,
  PriceSnapshot,
  PricedSide,
  RateRequest,
  ServiceLevelCode,
  StampKind,
  Stop,
  LoadInput,
  StopInput,
  TariffScope,
} from "../interfaces/interfaces";
import type { WarehouseExceptionItem } from "../interfaces/avizace.interfaces";
import type { QuoteRoadPricing } from "../../quotes/interfaces/interfaces";
import { addDays, businessDay, businessMinutes, isRealYmd } from "../../../lib/businessDate";
import { isLate } from "../../../lib/roadWork";
import { isScreeningHit } from "../../../lib/screening";
import { screeningsOf } from "./screeningRead";
import { promisedHourOf } from "../lib/settingsRules";
import { nextWorkingDay } from "../../../lib/workingDays";
import { isUuid } from "../../../lib/uuid";
import type { Actor } from "../../../lib/rbac";
import { sameSalesReference } from "../../../lib/salesReference";
import {
  agreedPriceChanged,
  BEFORE_PICKUP,
  cleanFields,
  cleanPodCheck,
  cleanReason,
  consignmentStatus,
  HUB_NOTED_DAMAGE,
  marginOf,
  orderChangesOf,
  promiseIsFinal,
  promiseMove,
  promiseStateOf,
  OWN_MARGIN,
  ownMargin,
  POD_ALREADY_CHECKED,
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
import { detail, eventItem, factsOf, listItem, moneyOf } from "../lib/consignmentView";
import { buyCosts, consignmentSourceRef, differenceLabel, internalSourceRef, legSourceRef, noCosts, partnerLegCosts, sellCosts, tripSourceRef } from "../lib/truckingLinks";
import { departmentPlan, isInternalDepartment, ROAD_DEPARTMENT, type DepartmentPlan } from "../lib/internalRules";
import { avizacePending, exceptionItem, exceptionLineText, podMissing } from "../lib/avizaceRules";
import { exceptionNoticeOf } from "../lib/exceptionNotice";
import { jobBeforeCutoverRefusal } from "../lib/switchOver";
import { truckingSwitchService } from "./truckingSwitch.service";
import { cleanLtlChoice, hubPlace, LEG_SEQ, legEnds, legKindsFor, ltlPromise, ltlStampRefusal, ltlStatus, type LtlChoice } from "../lib/ltlRules";
import { ltlFactsOf, ltlLegsOf } from "../lib/ltlView";
import { assertLtlWarehouse } from "../lib/warehouseLink";
import { isPriced, promise, roundToStep, showPostcode } from "../lib/rateEngine";
import { fuelRepriced } from "../lib/fuelAtBooking";
import { tariffRepository } from "../repositories/tariff.repository";
import { fuelIndexService } from "./fuelIndex.service";
import { formatDay } from "../lib/format";
import { LINK_DAYS_AFTER_PICKUP, linkExpiry } from "../lib/haulierToken";
import { carriedApproval, quoteBookingRefusal, quoteRefusal, quoteSellLines, type QuoteFacts } from "../lib/quoteRules";
import { constraintOf, isUniqueViolation } from "../../../lib/db/errors";
import { isManager, requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { eurRate, rateService } from "./rate.service";
import { settingsService } from "./settings.service";
import { addUnsentReasons, deliverDue } from "./truckingOutbox.service";
import { ltlTrips } from "./ltlTrips";
import { internalBillingService } from "./internalBilling.service";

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

/**
 * The fields of a create or an update, checked; the fixed delivery date is kept only for Express
 * fixed date - and while the level is not known yet: priced from a quote with no level of its own,
 * the consignment takes the quote's, which may be Express fixed date. The level the price gives
 * then decides (price): the day is checked for Express fixed date and ignored for the others.
 */
function fieldsOf(input: ConsignmentFields): ConsignmentFields {
  const f = cleanFields(input);
  const levelFromQuote = !f.serviceLevel && f.price.source === "QUOTE";
  return { ...f, fixedDeliveryDate: f.serviceLevel === FIXED_LEVEL || levelFromQuote ? (input.fixedDeliveryDate ?? null) : null };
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
}

export interface ConsignmentListQuery {
  status?: ConsignmentStatus;
  view?: ConsignmentView;
  search?: string;
  shipmentId?: string;
  /** 1-based; the worklist is listed a page at a time (Owl Council 3, T4) */
  page?: number;
  pageSize?: number;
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
      c.scope === "LTL" ? warehouseExceptionsOf(c.shipmentId) : Promise.resolve([]),
      consignmentRepository.legRealCosts(actor.companyID, [c.id]),
      this.holidaysAround(actor.companyID, today()),
    ]);
    const legs = ltl?.legs ?? [];
    const tripRefs = new Map([...(ltl?.tripOf.values() ?? [])].map((t) => [t.id, t.ref]));
    const shownTrip = ltl ? currentTrip(c.id, legs, ltl.tripOf) : trip;
    // The customer's and the haulier's sanctions screening, before the pick-up (Owl Council 3, C7).
    const liveShown = shownTrip && !shownTrip.cancelledAt ? shownTrip : null;
    const early = BEFORE_PICKUP.includes(c.status) && !c.cancelledAt;
    const screened = early ? await screeningsOf([c.customerId, ...(liveShown ? [liveShown.haulierCustomerId] : [])]) : null;
    const screening = screened ? { customer: screened.get(c.customerId), haulier: liveShown ? screened.get(liveShown.haulierCustomerId) : undefined, haulierName: liveShown?.haulierName ?? "" } : undefined;
    return detail(
      c,
      shownTrip,
      settings.marginFloor,
      events.map(eventItem),
      { manager: isManager(actor.role), userId: actor.userID || null },
      today(),
      new Date(),
      legs,
      tripRefs,
      exceptions.map(exceptionItem),
      warehouseExceptions,
      real,
      holidays,
      screening,
    );
  }

  /**
   * The company's own days off from a few weeks back ("POD missing" counts working days) to two
   * weeks ahead (the next working day, Owl Council 3, R3); [] when they cannot be read - the
   * weekends and statutory holidays still count (lib/workingDays).
   */
  private async holidaysAround(companyId: string, day: string): Promise<string[]> {
    try {
      return await czHolidays(companyId, addDays(day, -HOLIDAY_WINDOW_DAYS), addDays(day, 14));
    } catch (err) {
      log.warn("trucking: company holidays not read", { error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  }

  /**
   * The worklist (Owl Council 3, T4): searched in the database, its tiles and chips counted over
   * every consignment still in work (ready to bill in the database), and listed a page at a time -
   * a view's consignments, or every consignment the status, job and search match, newest pick-up first.
   */
  async list(actor: Actor, q: ConsignmentListQuery): Promise<{ consignments: ConsignmentListItem[]; counts: ConsignmentCounts; total: number; page: number; pageSize: number }> {
    const pageSize = Math.min(Math.max(Math.trunc(Number(q.pageSize)) || WORKLIST_PAGE, 1), WORKLIST_PAGE_MAX);
    const page = Math.max(Math.trunc(Number(q.page)) || 1, 1);
    if (q.shipmentId && !isUuid(q.shipmentId)) return { consignments: [], counts: emptyCounts(), total: 0, page, pageSize };
    const companyId = actor.companyID;
    const filter: WorklistFilter = { status: q.status, shipmentId: q.shipmentId, search: (q.search ?? "").trim().slice(0, 100) };
    const found = await consignmentRepository.inWork(companyId, filter);
    // Before the POD a consignment follows its job's department as Shipments has it now (C7).
    const inWork = (await this.refreshDepartments(actor, found, { warn: false })) ? await consignmentRepository.inWork(companyId, filter) : found;
    const day = today();
    const [built, readyToBill] = await Promise.all([
      this.listItems(actor, inWork, day),
      !q.status || q.status === "READY_TO_BILL" ? consignmentRepository.count(companyId, { ...filter, status: "READY_TO_BILL" }) : Promise.resolve(0),
    ]);
    const counts = { ...countsOf(built.items, day, built.flags), readyToBill };
    const offset = (page - 1) * pageSize;
    if (q.view && q.view !== "readyToBill") {
      const matched = built.items.filter((i) => inView(i, q.view!, day, built.flags));
      return { consignments: matched.slice(offset, offset + pageSize), counts, total: matched.length, page, pageSize };
    }
    const pageFilter = q.view === "readyToBill" ? { ...filter, status: "READY_TO_BILL" as const } : filter;
    const [rows, total] = await Promise.all([consignmentRepository.page(companyId, pageFilter, offset, pageSize), consignmentRepository.count(companyId, pageFilter)]);
    const known = new Map(built.items.map((i) => [i.id, i]));
    const missing = rows.filter((r) => !known.has(r.id));
    const extra = missing.length ? (await this.listItems(actor, missing, day)).items : [];
    for (const i of extra) known.set(i.id, i);
    return { consignments: rows.map((r) => known.get(r.id)!).filter(Boolean), counts, total, page, pageSize };
  }

  /** The list rows of these consignments, with what the views need beside them (ViewFlags). */
  private async listItems(actor: Actor, rows: TruckingConsignmentRecord[], day: string): Promise<{ items: ConsignmentListItem[]; flags: ViewFlags }> {
    const companyId = actor.companyID;
    const tripIds = [...new Set(rows.map((r) => r.tripId).filter((x): x is string => !!x))];
    const [trips, settings, ltl, openExceptions, real, extraHolidays] = await Promise.all([
      tripRepository.findMany(companyId, tripIds),
      settingsService.get(companyId),
      this.ltlContext(companyId, rows.filter((r) => r.scope === "LTL").map((r) => r.id)),
      exceptionRepository.openCounts(companyId, rows.map((r) => r.id)),
      consignmentRepository.legRealCosts(companyId, rows.map((r) => r.id)),
      // Company holidays of the last weeks ("POD missing" in working days) and the next two (the next working day, R3).
      this.holidaysAround(companyId, day),
    ]);
    const tripOf = new Map([...trips.map((t) => [t.id, t] as const), ...ltl.tripOf]);
    const tripFor = (c: TruckingConsignmentRecord) => (c.scope === "LTL" ? currentTrip(c.id, ltl.legs, ltl.tripOf) : c.tripId ? (tripOf.get(c.tripId) ?? null) : null);
    // The sanctions screening of the customers and their hauliers, asked before the pick-up (Owl Council 3, C7).
    const early = rows.filter((r) => BEFORE_PICKUP.includes(r.status) && !r.cancelledAt);
    const screenings = await screeningsOf(early.flatMap((r) => [r.customerId, ...(tripFor(r) ? [tripFor(r)!.haulierCustomerId] : [])]));
    const screeningFor = (c: TruckingConsignmentRecord) => {
      if (!BEFORE_PICKUP.includes(c.status) || c.cancelledAt) return undefined;
      const trip = tripFor(c);
      return { customer: screenings.get(c.customerId), haulier: trip && !trip.cancelledAt ? screenings.get(trip.haulierCustomerId) : undefined, haulierName: trip?.haulierName ?? "" };
    };
    const now = new Date();
    const flags: ViewFlags = {
      nextWorkingDay: nextWorkingDay(day, extraHolidays),
      minutes: businessMinutes(now),
      podMissing: new Set(rows.filter((c) => podMissing(c, day, extraHolidays)).map((c) => c.id)),
      avizacePending: new Set(rows.filter(avizacePending).map((c) => c.id)),
      selfDelivered: new Set(rows.filter((c) => c.scope === "LTL" && c.selfDelivered).map((c) => c.id)),
    };
    const listed = rows.map((c) => listItem(c, tripFor(c), settings.marginFloor, day, now, ltl.legs, openExceptions.get(c.id) ?? 0, real, extraHolidays, screeningFor(c)));
    // Job updates that failed or wait too long need attention too.
    return { items: await addUnsentReasons(companyId, listed), flags };
  }

  // ---- pricing -----------------------------------------------------------------------------------

  /**
   * The promised delivery date of a level for a pick-up (D+N in working days); null without a level.
   * Express fixed date: `fixedDate`, the day agreed at booking (Q13).
   */
  async promiseFor(companyId: string, level: ServiceLevelCode | null, pickupDate: string, pickupTime: string | null, fixedDate: string | null = null): Promise<string | null> {
    if (!level) return null;
    if (level === FIXED_LEVEL) return fixedDate;
    const [settings, extra] = await Promise.all([
      settingsService.get(companyId),
      czHolidays(companyId, pickupDate, addDays(pickupDate, HOLIDAY_WINDOW_DAYS)),
    ]);
    const setting = settings.serviceLevels.find((l) => l.code === level);
    return setting ? promise(setting, pickupDate, pickupTime, "FTL", extra).promisedDate : null;
  }

  /**
   * The sell price of a consignment from its source; Express fixed date promises the day agreed at
   * booking (Q13). `fixedMissingAllowed`: an older one with no agreed day yet (fixedDeliveryOf).
   */
  async price(companyId: string, customerId: string, f: ConsignmentFields, consignmentId?: string, fixedMissingAllowed = false): Promise<Priced> {
    const priced = await this.sourcePrice(companyId, customerId, f, consignmentId);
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
      promisedDate: await this.promiseFor(companyId, f.serviceLevel, f.pickupDate, f.pickupTime),
      chargeableKg: null,
    };
  }

  // The cheapest usable buy price for an agreed sell price, for the margin; null when it cannot be rated.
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
    // The quote's price covers only what it was priced for (Owl Council 3, S1, D21): its level, its load, its extras.
    const outside = quoteBookingRefusal(quote, f);
    if (outside) throw APIError.failedPrecondition(outside);
    await this.assertQuoteFree(companyId, quote.quoteNumber, exceptId);
    const quoted = quoteSellLines(quote);
    if (!quoted.ok) throw APIError.failedPrecondition(quoted.reason);
    const rp = (quote.data as { roadPricing: QuoteRoadPricing }).roadPricing;
    // The fuel surcharge set again by the loading month's index (Owl Council 3, D23 (b)), as the quote's clause says.
    const [version, months] = await Promise.all([tariffRepository.findVersion(companyId, rp.sell.tariffVersionId), fuelIndexService.list(companyId)]);
    const fuel = fuelRepriced(quoted.lines, version?.input ?? null, months, f.pickupDate);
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
      },
      estBuyCzk: rp.buy?.totalCzk ?? null,
      serviceLevel: level,
      promisedDate: await this.promiseFor(companyId, level, f.pickupDate, f.pickupTime),
      chargeableKg: null,
      quoteNumber: quote.quoteNumber,
      quote,
    };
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
  async promiseFromGateIn(companyId: string, level: ServiceLevelCode | null, gateInAt: Date, fallback: string | null): Promise<string | null> {
    if (!level) return fallback;
    const day = businessDay(gateInAt);
    const [settings, extra] = await Promise.all([
      settingsService.get(companyId),
      czHolidays(companyId, day, addDays(day, HOLIDAY_WINDOW_DAYS)),
    ]);
    const setting = settings.serviceLevels.find((l) => l.code === level) ?? null;
    return ltlPromise(setting, gateInAt, day, extra)?.promisedDate ?? fallback;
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
  private async job(companyId: string, shipmentId: string, customerId: string): Promise<{ shipmentId: string; jobNumber: string; department: string }> {
    if (!isUuid(shipmentId)) throw bad("Unknown job");
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: [shipmentId] });
    const job = found[0];
    if (!job) throw APIError.notFound("Job not found");
    if (job.customerId && job.customerId !== customerId) throw APIError.failedPrecondition(`Job ${job.jobNumber} is for another customer`);
    // A job opened before the company's cut-over day finishes the old way (Owl Council 3, T6).
    const late = jobBeforeCutoverRefusal(await truckingSwitchService.of(companyId), { jobNumber: job.jobNumber, createdDay: job.createdAt ? businessDay(new Date(job.createdAt)) : "" });
    if (late) throw APIError.failedPrecondition(late);
    return { shipmentId: job.id, jobNumber: job.jobNumber, department: job.department ?? "" };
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
    const ltl = f.scope === "LTL" ? cleanLtlChoice(f) : null;
    // LTL only for a company whose warehouse works in Warehouse Concept (Owl Council 3, D6): refused before a job is made.
    if (ltl) await assertLtlWarehouse();
    const customerName = await this.customerName(input.customerId);
    // A customer the sanctions screening found is not booked (Owl Council 3, C7); one not screened warns on the worklist.
    const screening = (await screeningsOf([input.customerId])).get(input.customerId);
    if (screening && screening !== "unread" && isScreeningHit(screening)) {
      throw APIError.failedPrecondition(`${customerName}: its sanctions screening found ${screening === "match" ? "a match" : "a possible match"} - a manager clears it in the Customer Database first`);
    }
    const existingJob = input.shipmentId ? await this.job(companyId, input.shipmentId, input.customerId) : null;
    const priced = await this.price(companyId, input.customerId, f);
    // A quote priced from was checked with its price; one named at another price is checked here.
    if (priced.sell.source !== "QUOTE") await this.assertQuoteFree(companyId, f.quoteNumber);
    const { marginFloor, hub } = await settingsService.get(companyId);
    const margin = marginOf(priced.sell.totalCzk, priced.estBuyCzk, marginFloor);
    const belowFloor = margin.belowFloor;
    // A margin a manager approved on the quote is not asked again when it is the same or better (Owl Council 3, S10).
    // Not the approval of the person booking: that would be their own margin (Test Council S8-03).
    const carried = belowFloor && priced.quote ? carriedApproval(priced.quote, margin.marginCzk, [actor.userID]) : null;
    const by = await userName(actor.userID);
    // A domestic-only order gets its Road / Domestic job first (another database: no shared transaction).
    const job = existingJob ?? { department: ROAD_DEPARTMENT, ...(await shipments._internalShipmentCreateRoad({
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
    })) };
    // A job of another department is billed internally (no customer selling lines).
    const internal = isInternalDepartment(job.department);
    const now = new Date();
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
        promisedTime: promisedHourOf(priced.serviceLevel),
        // The first promise kept from the booking (D11); an LTL one's once the gate-in makes it final.
        ...(promiseIsFinal(ltl ? "LTL" : "FTL", priced.serviceLevel, false, priced.promisedDate)
          ? { firstPromisedDate: priced.promisedDate, firstPromisedTime: promisedHourOf(priced.serviceLevel) }
          : {}),
        chargeableKg: priced.chargeableKg,
        sell: priced.sell,
        sellCzk: priced.sell.totalCzk,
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
          summary: `Created ${ref}${ltl ? " (groupage)" : ""} for job ${job.jobNumber}: ${routeText(f.pickup, f.delivery)}, ${money(priced.sell.total, priced.sell.currency)} (${priced.sell.source.toLowerCase()})`,
          facts: { source: priced.sell.source, belowFloor, jobCreated: !input.shipmentId, scope: row.scope, internal, department: job.department, ...(carried ? { marginApprovalFromQuote: carried.byName } : {}) },
        },
      });
      if (ltl) await legRepository.insertMany(tx, newLegs(companyId, row, ltl, hub));
      if (!internal) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "costs", sellCosts(row))]);
      // The day agreed with the customer is known now: an existing job learns it at once (a job made
      // above was given it); the other levels tell the job when the trip is planned.
      if (existingJob && row.serviceLevel === FIXED_LEVEL && row.promisedDate) {
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, row, "planned", { plannedDeliveryDate: row.promisedDate })]);
      }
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
   * Any user, with the version read. After the pick-up only notes and references may change.
   * `reprice` prices again from the source; a changed agreed price is taken as it is given;
   * otherwise the stored price stays as it is.
   */
  async update(actor: Actor, id: string, input: ConsignmentUpdateInput): Promise<ConsignmentDetail> {
    const companyId = actor.companyID;
    const { c, trip } = await this.load(companyId, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (!Number.isInteger(input.version) || input.version !== c.version) throw APIError.aborted(CONSIGNMENT_CONFLICT);
    const f = fieldsOf({ ...input, scope: input.scope ?? c.scope });
    if (f.scope !== c.scope) throw APIError.failedPrecondition("FTL / LTL cannot change: cancel the consignment and book it again");
    const ltl = c.scope === "LTL" ? cleanLtlChoice(f) : null;
    const legPlan = ltl ? await this.ltlLegPlan(companyId, c, f, ltl) : null;
    // A changed agreed price is the new price: taken as "Price again" takes one (mock test run F2).
    // Its costs push goes the way a reprice's does, so a lower price after the customer invoice is
    // still a credit owed through Invoicing's difference lines (Y1 / P1).
    const repriced = input.reprice || agreedPriceChanged(f.price, c.sell);
    if (c.pickedUpAt || c.gateInAt) {
      if (repriced) throw APIError.failedPrecondition("After the pick-up the price cannot change");
      if (lockedPart(f, f.price) !== lockedPart(storedFields(c), f.price)) throw APIError.failedPrecondition("After the pick-up only notes and references can change");
    }
    // An Express fixed date one booked before the agreed day was asked has none: its edits pass while
    // the day is still missing, and Needs attention asks for it (mock council R24, X-4). One moved to
    // Express fixed date gives the day.
    const fixedMissingAllowed = c.serviceLevel === FIXED_LEVEL && !c.promisedDate;
    const priced = repriced ? await this.price(companyId, c.customerId, f, c.id, fixedMissingAllowed) : null;
    const level = priced?.serviceLevel ?? f.serviceLevel;
    // Express fixed date: the agreed day is edited like the other fields; after the pick-up it stays
    // as stored (checked above with the rest), so an older one without a date keeps its notes editable.
    const fixed = c.pickedUpAt || c.gateInAt ? (f.fixedDeliveryDate ?? null) : fixedDeliveryOf(level, f.fixedDeliveryDate, f.pickupDate, fixedMissingAllowed);
    const fixedMoved = level === FIXED_LEVEL && fixed !== c.promisedDate;
    // Away from Express fixed date: the job holds the old agreed day, so it learns the new promise too.
    const leftFixed = c.serviceLevel === FIXED_LEVEL && level !== FIXED_LEVEL;
    const dateMoved = f.pickupDate !== c.pickupDate || f.pickupTime !== c.pickupTime || level !== c.serviceLevel || fixedMoved;
    // A plain agreed-price change is priced again for its costs only: the promised day stays as it is, as no job is
    // told of a new one (mock test run F2, m2). "Price again" or a moved date or level promises anew.
    const promisedAgain = input.reprice || dateMoved;
    let promisedDate = priced && promisedAgain ? priced.promisedDate : dateMoved ? await this.promiseFor(companyId, level, f.pickupDate, f.pickupTime, fixed) : c.promisedDate;
    // LTL after the gate-in: the date counts from the confirmed gate-in (the level may have changed).
    if (ltl && c.promisedFinal && c.gateInAt) promisedDate = level === c.serviceLevel ? c.promisedDate : await this.promiseFromGateIn(companyId, level, c.gateInAt, c.promisedDate);
    const { marginFloor, hub } = await settingsService.get(companyId);
    const sell = priced?.sell ?? c.sell;
    const estBuyCzk = priced ? priced.estBuyCzk : c.estBuyCzk;
    const liveTrip = trip && !trip.cancelledAt ? trip : null;
    const editMargin = marginOf(sell?.totalCzk ?? null, liveTrip?.buyCzk ?? estBuyCzk, marginFloor);
    const belowFloor = editMargin.belowFloor;
    // Priced from a quote again with no approval yet: the quote's carries when the margin is the same or better (S10).
    // Not the approval of who booked it or planned its live trip - the edit's margin counts that trip's
    // buy price - as the Approve button refuses the same two (Test Council S8-03).
    const carriedOnEdit =
      belowFloor && !c.marginApproval && priced?.quote ? carriedApproval(priced.quote, editMargin.marginCzk, [c.createdByUserId, liveTrip?.createdByUserId]) : null;
    // The job's department: followed before the POD, frozen after it (decision 8).
    const plan = departmentPlan(c, await this.departmentOf(c));
    const department = plan.kind === "refresh" || plan.kind === "fill" ? plan.department : c.department;
    const internal = plan.kind === "refresh" ? plan.internal : c.internal;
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
      promisedTime: promisedHourOf(level),
      ...(ltl ? { selfDelivered: ltl.selfDelivered, lastMile: ltl.lastMile, partnerHaulierCustomerId: ltl.partnerHaulierCustomerId } : {}),
      ...(priced ? { sell: priced.sell, sellCzk: priced.sell.totalCzk, estBuyCzk: priced.estBuyCzk, chargeableKg: priced.chargeableKg } : {}),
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
      ),
    );
    const changes = changedFields(c, values);
    // An FTL order already sent that now says something else (date, place, load, level): the haulier's
    // confirmation no longer holds - it is cleared and the order is to be sent again (Owl Council 3, R5 · S2).
    const resend =
      liveTrip && liveTrip.kind === "FTL" && liveTrip.orderSentAt && !c.pickedUpAt
        ? orderChangesOf([...Object.keys(changes), ...(c.promisedTime !== values.promisedTime ? ["promisedTime"] : [])], liveTrip.orderChangedAt ? liveTrip.orderChanges : [])
        : [];
    if (resend.length && c.confirmedAt) Object.assign(values, { confirmedAt: null, confirmedBy: null, status: consignmentStatus({ ...factsOf(c, liveTrip), confirmedAt: null }) });
    // A quote the consignment names from now on is held to one consignment per quote (one priced
    // from the quote was checked with its price).
    const namesNewQuote = !!values.quoteNumber && !(c.quoteNumber && sameSalesReference(values.quoteNumber, c.quoteNumber));
    if (namesNewQuote && priced?.sell.source !== "QUOTE") await this.assertQuoteFree(companyId, values.quoteNumber ?? null, id);
    if (plan.kind === "frozen") await this.warnFrozenDepartment(c, plan.department, await userName(actor.userID));
    if (!Object.keys(changes).length && !priced) return this.get(actor, id);
    if (legPlan?.refusal && legPlan.changed) throw APIError.failedPrecondition(legPlan.refusal);
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, companyId, id, values, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      const owes: TruckingOutboxInput[] = [];
      if (internal !== c.internal) owes.push(...(await this.costsAfterFlip(tx, actor, row, liveTrip)));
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
          { ...cleared, orderChangedAt: new Date(), orderChanges: resend, status: tripStatus({ ...liveTrip, ...cleared }, row) },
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
      } else if ((fixedMoved || leftFixed) && promisedDate) {
        // No trip yet: the job still learns the new agreed day, or the new level's day in place of it.
        owes.push(owed(actor, row, "planned", { plannedDeliveryDate: promisedDate }));
      }
      await appendEvent(tx, companyId, {
        kind: "consignment_updated",
        consignmentId: id,
        tripId: liveTrip?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes,
          summary: priced
            ? `${input.reprice ? "Repriced" : "Agreed price changed"}: ${money(priced.sell.total, priced.sell.currency)} (${priced.sell.source.toLowerCase()})`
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
    await this.update(actor, c.id, { ...storedFields(c), pickupDate, version: c.version, reprice: false, promiseReason: "The job's pick-up date moved in Shipments" });
  }

  /** Any user: the customer was told of the promise's moves (Owl Council 3, D11); Needs attention stops asking. */
  async promiseTold(actor: Actor, id: string): Promise<ConsignmentDetail> {
    const { c } = await this.load(actor.companyID, id);
    const untold = (c.promiseChanges ?? []).filter((x) => !x.toldAt);
    if (!untold.length) throw APIError.failedPrecondition("No move of the promise waits for the customer to be told");
    const by = await userName(actor.userID);
    const at = new Date().toISOString();
    await inTx(async (tx) => {
      const promiseChanges = (c.promiseChanges ?? []).map((x) => (x.toldAt ? x : { ...x, toldAt: at, toldBy: by }));
      const row = await consignmentRepository.update(tx, actor.companyID, id, { promiseChanges }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "consignment_updated",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `The customer was told the promised day moved to ${untold.at(-1)!.to ?? "—"}` },
      });
    });
    return this.get(actor, id);
  }

  /**
   * The job's department changed sides (Road ↔ another department): what the job's Costs get
   * instead. Internal now: the selling lines and the haulier's costs leave the job (an LTL trip
   * is settled again without the job), the internal line is sent as it stands. Road again: the
   * selling lines, the trip's or the partner's buying lines come back, the internal line goes.
   */
  private async costsAfterFlip(tx: Tx, actor: BillingActor, row: TruckingConsignmentRecord, trip: TruckingTripRecord | null): Promise<TruckingOutboxInput[]> {
    const companyId = actor.companyID;
    const internal = row.internal;
    const owes: TruckingOutboxInput[] = [owed(actor, row, "costs", internal ? noCosts(consignmentSourceRef(row.id), differenceLabel(row.ref)) : sellCosts(row))];
    if (trip && row.scope === "FTL") owes.push(owed(actor, row, "costs", internal ? noCosts(tripSourceRef(trip.id)) : buyCosts(trip)));
    if (row.scope === "LTL") {
      const legs = ltlLegsOf(row.id, await legRepository.forConsignments(companyId, [row.id], tx));
      const partnerLegs = legs.filter((l) => l.buy && !l.tripId && l.haulierCustomerId);
      const names = partnerLegs.length && !internal ? await haulierNames(partnerLegs.map((l) => l.haulierCustomerId!)) : new Map<string, string>();
      for (const l of partnerLegs) {
        const partner = { id: l.haulierCustomerId!, name: names.get(l.haulierCustomerId!) ?? "" };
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
    const system = plan.kind === "refresh" && plan.internal !== c.internal ? await serviceActor(companyId) : null;
    return inTx(async (tx) => {
      const values: ConsignmentValues = plan.kind === "refresh" ? { department: plan.department, internal: plan.internal } : { department: plan.department };
      const row = await consignmentRepository.update(tx, companyId, c.id, values, plan.kind === "refresh" ? { version: c.version, stampEmpty: "podReceived" } : { version: c.version, live: true });
      if (!row) return false;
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
      if (flipped) await truckingOutboxRepository.enqueue(tx, companyId, await this.costsAfterFlip(tx, system ?? (await serviceActor(companyId)), row, liveTrip));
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
    await inTx(async (tx) => {
      const removed = await consignmentRepository.removeNotices(tx, actor.companyID, id, [key]);
      if (!removed.length) return;
      await appendEvent(tx, actor.companyID, {
        kind: "notice_cleared",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, reason: why, summary: `Cleared: ${removed[0]!.text} — ${why}`, facts: { noticeKey: key, code: removed[0]!.code } },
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
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is already cancelled");
    if (c.pickedUpAt) throw APIError.failedPrecondition("The goods are picked up: the consignment can no longer be cancelled");
    if (c.gateInAt) throw APIError.failedPrecondition("The goods are at our warehouse: the consignment can no longer be cancelled");
    const by = await userName(actor.userID);
    await inTx((tx) => this.cancelInTx(tx, actor, c, trip, by, why, `Cancelled: ${why}`));
    await deliverDue(c.scope === "LTL" ? undefined : id);
    return this.get(actor, id);
  }

  /**
   * Cancels a consignment (not picked up) and its live trip in the caller's transaction: the
   * haulier's link is revoked, the leg retired, the cost lines of both removed and the job's
   * Billing settled again (the others may now all have POD). False when it was picked up or
   * cancelled meanwhile.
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
    // The job first: the cancel settles the job's Billing again (see lockJob).
    await this.lockJob(tx, companyId, c.shipmentId);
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
   * record what the haulier and the customer are charged on the trip.
   */
  async returnToSender(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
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
    const returned: ReturnRecord = { at: now.toISOString(), by, reason: why, delivery: c.delivery };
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
    });
    return this.get(actor, id);
  }

  /**
   * Manager, only while the margin is below the floor and not yet approved - and never their own:
   * not by who booked the consignment or planned its trip (Owl Council 3, M2 · R6).
   */
  async approveMargin(actor: Actor, id: string, reason: unknown): Promise<ConsignmentDetail> {
    requireManager(actor.role, "approve a margin below the floor");
    const why = cleanReason(reason, "a reason for the approval");
    const { c, trip } = await this.load(actor.companyID, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (ownMargin(actor.userID, c, trip)) throw APIError.permissionDenied(OWN_MARGIN);
    const { marginFloor } = await settingsService.get(actor.companyID);
    // LTL: judged with its legs' shares of their trips and its partner's price; real where invoiced and approved.
    const [legs, real] = await Promise.all([
      c.scope === "LTL" ? this.ltlContext(actor.companyID, [c.id]).then((x) => x.legs) : Promise.resolve([]),
      consignmentRepository.legRealCosts(actor.companyID, [c.id]),
    ]);
    const m = moneyOf(c, trip, marginFloor, legs, real);
    if (!m.belowFloor) throw APIError.failedPrecondition("The margin is not below the floor");
    if (m.marginApproved) throw APIError.failedPrecondition("This margin is already approved");
    const by = await userName(actor.userID);
    const approval = { byUserId: actor.userID, byName: by, at: new Date().toISOString(), reason: why, marginCzk: m.marginCzk };
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, actor.companyID, id, { marginApproval: approval }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "margin_approved",
        consignmentId: id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          reason: why,
          summary: `Margin ${m.marginCzk === null ? "" : money(m.marginCzk, "CZK")} approved below the floor: ${why}`,
          facts: { marginCzk: m.marginCzk, marginPercent: m.marginPercent },
        },
      });
    });
    return this.get(actor, id);
  }

  // ---- stamps ------------------------------------------------------------------------------------

  /**
   * Any user (POD received without a POD document: a manager). Set once by a guarded UPDATE: a
   * second stamp is refused with "Already stamped". In the lifecycle order; at = null is now, a
   * past time within 7 days is allowed.
   */
  async stamp(actor: Actor, id: string, kind: StampKind, at: string | null, podCheck?: unknown): Promise<ConsignmentDetail> {
    // A user who stamps POD received has the POD in front of them: they say how it came back (Owl Council 3, R9 · C2).
    const check = kind === "podReceived" ? cleanPodCheck(podCheck) : undefined;
    if (check) await this.assertCheckFits(actor.companyID, id, check);
    await this.stampChecked(actor, id, kind, at, { by: await userName(actor.userID), source: "USER", manager: isManager(actor.role), check });
    return this.get(actor, id);
  }

  /** LTL: a clean POD while our warehouse noted damaged or missing pieces of the job is refused. */
  private async assertCheckFits(companyId: string, id: string, check: PodCheckValues): Promise<void> {
    if (check.condition !== "CLEAN") return;
    const { c } = await this.load(companyId, id);
    if (c.scope === "LTL" && (await hubNotedDamage(c.shipmentId))) throw APIError.failedPrecondition(HUB_NOTED_DAMAGE);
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
    const refusal = podCheckRefusal(c, check, c.scope === "LTL" && check.condition === "CLEAN" && (await hubNotedDamage(c.shipmentId)));
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      await this.lockJob(tx, companyId, c.shipmentId);
      await this.writePodCheck(tx, actor, c, check, by, { version: c.version });
      await this.settleBilling(tx, actor, c.shipmentId, c.id, by);
    });
    await deliverDue(id);
    return this.get(actor, id);
  }

  /**
   * In the caller's transaction (the job locked): the POD's check on the consignment - guarded, the
   * POD in and not checked yet - with its event, and with remarks the delivery exception they open.
   */
  private async writePodCheck(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    c: TruckingConsignmentRecord,
    check: PodCheckValues,
    by: string,
    guard: { version?: number },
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
        summary: check.condition === "CLEAN" ? "POD checked: clean, no remarks" : `POD checked: with remarks (${check.remarkKind?.toLowerCase()}): ${check.remarks.slice(0, 200)}`,
        facts: { condition: check.condition, remarkKind: check.remarkKind },
      },
    });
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
    who: { by: string; source: "USER" | "HAULIER"; manager: boolean; check?: PodCheckValues },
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
    const time = stampTime(at, new Date());
    assertAfterEarlier(kind, facts, time);
    await inTx((tx) => this.stampInTx(tx, actor, c, trip, kind, time, who.by, who.source, who.check));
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
  ): Promise<TruckingConsignmentRecord> {
    const companyId = actor.companyID;
    // The job first: a POD settles the job's Billing over all its consignments (a no-op when the
    // caller's transaction holds the job already).
    await this.lockJob(tx, companyId, c.shipmentId);
    const cols = STAMP_COLUMNS[kind];
    const next: ConsignmentFacts = { ...factsOf(c, trip), [cols.at]: time };
    const status = c.scope === "LTL" ? await this.ltlStatusAfter(tx, companyId, c, { [cols.at]: time }) : consignmentStatus(next);
    const values: ConsignmentValues = { [cols.at]: time, [cols.by]: by, status };
    if (kind === "podReceived") values.podSource = source;
    const row = await consignmentRepository.update(tx, companyId, c.id, values, { stampEmpty: kind, version: c.version });
    if (!row) {
      const now = await consignmentRepository.find(companyId, c.id, tx);
      if (now?.[cols.at]) throw APIError.alreadyExists("Already stamped");
      throw APIError.aborted(CONSIGNMENT_CONFLICT);
    }
    if (trip && !trip.cancelledAt) {
      const tripValues = kind === "confirmed" && !trip.confirmedAt ? { confirmedAt: time, confirmedVia: "USER" as const, confirmedBy: by } : {};
      const status = tripStatus({ ...trip, ...tripValues }, row);
      if (status !== trip.status || Object.keys(tripValues).length) await tripRepository.update(tx, companyId, trip.id, { ...tripValues, status }, { live: true });
    }
    await appendEvent(tx, companyId, {
      kind: "stamp_set",
      consignmentId: c.id,
      tripId: trip?.id ?? null,
      byUserId: source === "USER" ? actor.userID || null : null,
      byName: by,
      payload: { changes: { [kind]: { before: null, after: time.toISOString() } }, summary: `${STAMP_LABEL[kind]}: ${stampText(time)}${source === "HAULIER" ? " (by the haulier)" : ""}`, facts: { kind, source } },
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
      // A job of another department is charged from the Internal tariff once the POD is in.
      if (row.internal) await internalBillingService.chargeDelivered(tx, actor, row, by, internalRateRequest(row));
      // A user's stamp is checked with it; a haulier's POD waits for our check before Billing (Owl Council 3, R9 · C2).
      if (check) await this.writePodCheck(tx, actor, row, check, by, {});
      await this.settleBilling(tx, actor, c.shipmentId, c.id, by);
      // The job's people and its customer ask for the POD on the shipment, not in Trucking.
      const pod = await truckingDocumentRepository.podOf(companyId, c.id, tx);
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
      const next: ConsignmentFacts = { ...facts, [cols.at]: null, ...(kind === "podReceived" ? { readyToBillAt: null } : {}) };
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
      if (trip && !trip.cancelledAt) {
        const tripValues = kind === "confirmed" ? { confirmedAt: null, confirmedVia: null, confirmedBy: null } : {};
        await tripRepository.update(tx, companyId, trip.id, { ...tripValues, status: tripStatus({ ...trip, ...tripValues }, row) }, { live: true });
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

  // A POD voided: the job's consignments that were ready to bill go back to POD received. The
  // job's Shipment Status is not changed back (it may be invoiced already); the event says so.
  private async unsettleBilling(tx: Tx, actor: Pick<Actor, "companyID">, c: TruckingConsignmentRecord, by: string): Promise<void> {
    const all = await consignmentRepository.forShipmentLocked(tx, actor.companyID, c.shipmentId);
    for (const x of all.filter((y) => y.readyToBillAt && y.id !== c.id && !y.cancelledAt)) {
      await consignmentRepository.update(tx, actor.companyID, x.id, { readyToBillAt: null, status: "POD_RECEIVED" }, { live: true });
      await appendEvent(tx, actor.companyID, {
        kind: "stamp_voided",
        consignmentId: x.id,
        byUserId: null,
        byName: by,
        payload: {
          changes: {},
          summary: `No longer ready to bill: the POD of ${c.ref} was voided. Job ${c.jobNumber} stays in its Shipment Status — change it in Shipments if needed`,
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
      });
    }
    await inTx((tx) => truckingOutboxRepository.cancelForShipment(tx, companyId, shipmentId, "the job was deleted in Shipments"));
  }
}

// ---- helpers ----------------------------------------------------------------------------------------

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
    Object.entries({ adrShippingName: "", adrTunnelCode: "", adrQuantity: "", goodsValue: null, goodsValueCurrency: "CZK", ...l }).sort(([a], [b]) => a.localeCompare(b)),
  );
}

function lockedPart(f: ConsignmentFields, price: ConsignmentFields["price"]): string {
  const stop = (s: StopInput) => ({ ...s, notes: "", reference: "" });
  // By value, the order of the keys aside: a stored stop comes back from Postgres in another key
  // order than a typed one, and as plain text the two never matched (Test Council S8-01).
  return stableJson({ ...f, price, pickup: stop(f.pickup), delivery: stop(f.delivery), load: comparableLoad(f.load) });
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

/** Partners' names from the Customer Database, by id. */
async function haulierNames(ids: string[]): Promise<Map<string, string>> {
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
  /** Prague clock now, minutes since midnight: an Express hour passed today is late (R5 · S2) */
  minutes?: number;
  /** Delivered more than 2 working days ago without POD */
  podMissing: ReadonlySet<string>;
  /** Needs an avizace, none recorded, not delivered */
  avizacePending: ReadonlySet<string>;
  /** Groupage the customer brings to our warehouse: no pick-up leg, so no pick-up truck (ltlRules legKindsFor) */
  selfDelivered: ReadonlySet<string>;
}

const NO_FLAGS: ViewFlags = { podMissing: new Set(), avizacePending: new Set(), selfDelivered: new Set() };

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
      // As the Trips tab's "Ordered, not confirmed": the order sent, no confirmation (a rejected one too).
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
    return (await warehouseConcept._internalWarehouseExceptionsForShipments({ shipmentIds: [shipmentId] })).exceptions;
  } catch (err) {
    log.warn("trucking: warehouse exceptions not read", { shipmentId, error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

export const consignmentService = new ConsignmentService();

/** LTL: whether our warehouse has an open Damaged or Short exception for the job (a clean POD does not fit it). Best effort: not read = none. */
async function hubNotedDamage(shipmentId: string): Promise<boolean> {
  return (await warehouseExceptionsOf(shipmentId)).some((x) => x.status === "open" && (x.kind === "Damaged" || x.kind === "Short"));
}
