import type {
  ConsignmentDetail,
  TripCapacity,
  TripFill,
  TripLeg,
  ConsignmentListItem,
  HaulierIssue,
  HaulierStatus,
  MarginFloor,
  StampKind,
  TakenOffHaulier,
  TransportOrderState,
  TripCover,
  TripDetail,
  TripListItem,
  TruckingEventItem,
} from "../interfaces/interfaces";
import type { ConsignmentException, WarehouseExceptionItem } from "../interfaces/avizace.interfaces";
import type { TruckingConsignmentRecord, TruckingHaulierLinkRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { consignmentSignals, recordFacts, type ConsignmentSignal, type SignalException } from "./consignmentSignals";
import { approvalCovers, goodsValueMissing, marginFloorCzk, marginOf, ownMargin, refusalStands, type ConsignmentFacts, type ScreeningFacts } from "./consignmentRules";
import { warehouseTimeOf } from "./ltlRules";
import { NO_LEG_PARTIES, legItem, ltlLegsOf, type LegParties } from "./ltlView";
import { haulierCostOf, type CostPart, type LegRealCost } from "./haulierCost";
import { avizaceNeeded, avizacePending, secondManagerAboveCzk } from "./avizaceRules";
import { onwardMissing, type ReadFacts } from "./signalFacts";
import { chargedPrice } from "./tripCharges";
import { confirmationKept } from "./orderCopies";
import { roundToStep } from "./rateEngine";

// Rows → API objects for consignments and trips. Pure: the service passes the rows, the margin
// floor, the haulier's status and the day.

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const round2 = (n: number) => roundToStep(n, 0.01);

/** The facts a consignment's status and stamp rules are worked out from. */
export const factsOf = (c: TruckingConsignmentRecord, trip: TruckingTripRecord | null): ConsignmentFacts => ({
  cancelledAt: c.cancelledAt,
  tripId: c.tripId,
  orderSentAt: trip && !trip.cancelledAt ? trip.orderSentAt : null,
  confirmedAt: c.confirmedAt,
  pickedUpAt: c.pickedUpAt,
  deliveredAt: c.deliveredAt,
  podReceivedAt: c.podReceivedAt,
  readyToBillAt: c.readyToBillAt,
  // Test Council S10-01: a changed order moves on only once it is sent again.
  orderChanged: !!(trip && !trip.cancelledAt && trip.orderChangedAt),
});

/**
 * What a booking's margin counts besides its live trip and legs, as the Reports do (repositories/legCost.sql,
 * reports.repository): read by the service, which asks the trips and the claims files for it.
 */
export interface BookingMoney {
  /** Cancelled full trucks with charges recorded (lib/tripCharges), any bookings': this one's are picked */
  cancelledTrips?: TruckingTripRecord[];
  /** The claims accepted against trips and partner deliveries, by the trip's or the delivery's id, in its price's currency (lib/haulierClaims) */
  acceptedClaims?: ReadonlyMap<string, number>;
  /** The trips of the LTL legs: an accepted claim on a run is shared over its legs as its price is */
  tripOf?: ReadonlyMap<string, TruckingTripRecord>;
  /**
   * What is charged for the delivery exceptions, CZK by consignment id: to a Road booking's customer (CHARGE_CUSTOMER,
   * chargedExceptionsCzk), as the job's selling lines and the Reports have it, or in the internal ledger. Part of the sell
   */
  chargedExceptionsCzk?: ReadonlyMap<string, number>;
}

/**
 * The delivery exceptions charged to customers, CZK by consignment: EUR at the ČNB rate of `dayOf` the consignment (its
 * delivery day, the Reports' rule). An EUR amount whose day has no rate is left out and named in `unconverted`, never
 * counted as 0.
 */
export function chargedExceptionsCzk(
  charged: readonly { consignmentId: string; amount: number; currency: "CZK" | "EUR" }[],
  dayOf: ReadonlyMap<string, string>,
  eurRates: ReadonlyMap<string, number | null>,
): { czk: Map<string, number>; unconverted: string[] } {
  const czk = new Map<string, number>();
  const unconverted: string[] = [];
  for (const e of charged) {
    const rate = e.currency === "CZK" ? 1 : (eurRates.get(dayOf.get(e.consignmentId) ?? "") ?? null);
    if (rate === null) {
      unconverted.push(e.consignmentId);
      continue;
    }
    czk.set(e.consignmentId, round2((czk.get(e.consignmentId) ?? 0) + e.amount * rate));
  }
  return { czk, unconverted };
}

/** CZK per unit of a price: 1 for a CZK one or one at 0. */
const czkPerUnit = (p: { total: number; totalCzk: number } | null) => (p && p.total ? p.totalCzk / p.total : 1);

/**
 * The parts of a consignment's buy, as its haulier invoices are matched (repositories/legCost.sql): FTL what the haulier
 * of its live trip is paid (its price, a return's charge and the extras paid on top: lib/tripCharges chargedPrice);
 * LTL its legs' shares of their trips and its partner's delivery price - each less the claims accepted against the trip
 * or the delivery; and what each cancelled full truck of the booking costs in its cancellation charge. `real`: the
 * approved haulier invoice costs of its legs and of those cancelled trucks (consignmentRepository.legRealCosts).
 */
export function costPartsOf(c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, legs: TruckingLegRecord[], real: LegRealCost[], more: BookingMoney = {}): CostPart[] {
  const realOf = (match: (r: LegRealCost) => boolean) => real.find((r) => r.consignmentId === c.id && match(r)) ?? null;
  const claimed = (id: string) => more.acceptedClaims?.get(id) ?? 0;
  const legEst = (l: TruckingLegRecord): number | null => {
    if (!l.tripId) return l.buy ? Math.max(0, round2(l.buy.totalCzk - claimed(l.id) * czkPerUnit(l.buy))) : null;
    const run = more.tripOf?.get(l.tripId);
    if (!claimed(l.tripId) || l.costShareCzk === null || !run?.buyCzk) return l.costShareCzk;
    return round2((l.costShareCzk * Math.max(0, run.buyCzk - claimed(l.tripId) * czkPerUnit(run.buy))) / run.buyCzk);
  };
  const ftlEst = (t: TruckingTripRecord): number | null => {
    const charged = chargedPrice(t);
    return charged ? Math.max(0, round2(charged.totalCzk - claimed(t.id) * czkPerUnit(t.buy))) : null;
  };
  const live: CostPart[] =
    c.scope === "LTL"
      ? ltlLegsOf(c.id, legs).map((l) => ({ estCzk: legEst(l), real: realOf((r) => r.legId === l.id) }))
      : trip && !trip.cancelledAt
        ? [{ estCzk: ftlEst(trip), real: realOf((r) => r.tripId === trip.id) }]
        : [];
  const cancelled = cancelledFor(c, more).flatMap((t) => (t.charges?.kind === "CANCELLED" && t.charges.haulier ? [{ estCzk: t.charges.haulier.amountCzk, real: realOf((r) => r.tripId === t.id) }] : []));
  // A cancelled booking costs only what its cancelled trucks charge: nothing else is driven (TRC-2870).
  if (c.cancelledAt) return cancelled;
  if (!cancelled.length) return live;
  // A cancelled truck's charge is paid on top of the transport: with no live part priced yet (the booking waits for
  // its next truck), on top of the estimate from pricing - not in its place.
  const livePriced = live.some((p) => (p.real?.realCzk ?? p.estCzk) !== null);
  return [...(livePriced ? live : [{ estCzk: c.estBuyCzk, real: null }]), ...cancelled];
}

/** The booking's cancelled full trucks among `more.cancelledTrips`: those whose charges were recorded for it. */
const cancelledFor = (c: TruckingConsignmentRecord, more: BookingMoney): TruckingTripRecord[] =>
  (more.cancelledTrips ?? []).filter((t) => !!t.cancelledAt && t.charges?.consignmentId === c.id);

/** What the booking's customer is charged on its trucks - a return to the sender, a cancelled truck (lib/tripCharges) - CZK; 0 when nothing. */
const customerChargeCzk = (c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, more: BookingMoney): number =>
  [...(trip && !trip.cancelledAt ? [trip] : []), ...cancelledFor(c, more)]
    .filter((t) => t.charges?.consignmentId === c.id)
    .reduce((sum, t) => sum + (t.charges?.customer?.amountCzk ?? 0), 0);

/**
 * The margin of a consignment now, and whether an approval covers it. The buy is worked out as the Reports do: real
 * where an approved haulier invoice covers it, else the estimate less the claims accepted against it (else the
 * estimate from pricing), with the booking's cancelled trucks' charges; the sell is the booking's, what its
 * customer is charged on its trucks and for its delivery exceptions (an internal one's as the internal ledger charged
 * them). `more`: what the service read for it (BookingMoney); without it the cancelled trucks, the claims
 * and the exceptions are not counted. A cancelled booking counts only what is charged for it all the same - its
 * cancelled trucks and its delivery exceptions, as the Reports do - and no margin when nothing is (TRC-2870).
 */
export function moneyOf(c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, floor: MarginFloor, legs: TruckingLegRecord[] = [], real: LegRealCost[] = [], more: BookingMoney = {}) {
  const exceptionsCzk = more.chargedExceptionsCzk?.get(c.id) ?? 0;
  if (c.cancelledAt) {
    const cost = haulierCostOf(costPartsOf(c, trip, legs, real, more), null);
    const sold = round2(customerChargeCzk(c, trip, more) + exceptionsCzk);
    if (!sold && !cost.buyCzk) return { sellCzk: null, ...cost, buyCzk: null, marginCzk: null, marginPercent: null, belowFloor: false, marginApproved: false, marginRefused: false };
    const buyCzk = cost.buyCzk ?? 0;
    // Nothing is left to approve on it: never below the floor, as in the margin tables.
    return { sellCzk: sold, ...cost, buyCzk, ...marginOf(sold, buyCzk, floor), belowFloor: false, marginApproved: false, marginRefused: false };
  }
  const buy = haulierCostOf(costPartsOf(c, trip, legs, real, more), c.estBuyCzk);
  const sellCzk = c.sellCzk === null ? null : round2(c.sellCzk + customerChargeCzk(c, trip, more) + exceptionsCzk);
  const m = marginOf(sellCzk, buy.buyCzk, floor);
  const approved = m.belowFloor && approvalCovers(c.marginApproval, m.marginCzk);
  return { sellCzk, ...buy, ...m, marginApproved: approved, marginRefused: m.belowFloor && !approved && refusalStands(c.marginRefusal, m.marginCzk) };
}

/**
 * `trip`: an FTL consignment's trip; for LTL the trip of the leg under way (shown in the list).
 * `legs`: the LTL legs (any consignments'; this one's are picked). `exceptions`: its
 * delivery exceptions (the closed ones count for nothing). `real`: approved haulier invoice costs of legs (any consignments').
 * `more`: what its margin counts besides its trip and legs (BookingMoney). `facts`: what else was read for its
 * signals (services/signalFacts.service).
 */
export const listItem = (...args: Parameters<typeof judgedItem>): ConsignmentListItem => judgedItem(...args).item;

/** The list row with the signals its "Needs attention" says, each with its kind and whether it is urgent (Trucking → Managers ranks them). */
export function judgedItem(
  c: TruckingConsignmentRecord,
  trip: TruckingTripRecord | null,
  floor: MarginFloor,
  today: string,
  now: Date,
  legs: TruckingLegRecord[] = [],
  exceptions: readonly SignalException[] = [],
  real: LegRealCost[] = [],
  holidays: readonly string[] = [],
  screening?: ScreeningFacts,
  more: BookingMoney = {},
  facts: ReadFacts = {},
): { item: ConsignmentListItem; signals: ConsignmentSignal[] } {
  const money = moneyOf(c, trip, floor, legs, real, more);
  const liveTrip = trip && !trip.cancelledAt ? trip : null;
  const signals = consignmentSignals(
    {
      ...recordFacts(c, trip),
      exceptions,
      belowFloor: money.belowFloor,
      marginApproved: money.marginApproved,
      marginRefusal: money.marginRefused ? c.marginRefusal : null,
      marginCzk: money.marginCzk,
      promiseChanges: c.promiseChanges ?? [],
      customerTold: c.customerTold ?? [],
      notices: (c.notices ?? []).map((n) => n.text),
      findings: [...(c.internal ? [] : (c.sell?.findings ?? [])), ...(liveTrip?.buy?.findings ?? [])],
      podCheckedAt: c.podCheckedAt ?? null,
      goodsValueMissing: goodsValueMissing(c.load),
      truckMissing: !!liveTrip && liveTrip.kind === "FTL" && (!liveTrip.tractorPlate || !liveTrip.driverName),
      // A window agreed after the order last went out (the order prints the agreed window, lib/truckingDocs).
      windowNotOnOrder:
        !!liveTrip && liveTrip.kind === "FTL" && !!liveTrip.orderSentAt && !!c.avizace && !!(c.avizace.agreedFrom || c.avizace.agreedTo) && Date.parse(c.avizace.at) > liveTrip.orderSentAt.getTime(),
      screening,
      noticePending: avizacePending(c),
      onwardMissing: onwardMissing(c, legs),
      ...facts,
    },
    { today, now, holidays },
  );
  const item: ConsignmentListItem = {
    id: c.id,
    ref: c.ref,
    shipmentId: c.shipmentId,
    jobNumber: c.jobNumber,
    customerId: c.customerId,
    customerName: c.customerName,
    reference: c.pickup.reference ?? "",
    scope: c.scope,
    serviceLevel: c.serviceLevel,
    status: c.status,
    pickupDate: c.pickupDate,
    pickupPostcode: c.pickup.postcode,
    pickupCity: c.pickup.city,
    deliveryPostcode: c.delivery.postcode,
    deliveryCity: c.delivery.city,
    promisedDate: c.promisedDate,
    promisedTime: c.promisedTime ?? null,
    palletPlaces: c.load.palletPlaces,
    ldm: c.load.ldm,
    weightKg: c.load.weightKg,
    chargeableKg: c.chargeableKg,
    adr: c.load.adr,
    tripId: liveTrip?.id ?? null,
    tripRef: liveTrip?.ref ?? null,
    haulierName: liveTrip?.haulierName ?? null,
    sellCzk: money.sellCzk,
    buyCzk: money.buyCzk,
    buyReal: money.buyReal,
    buyInvoiceNumbers: money.buyInvoiceNumbers,
    marginCzk: money.marginCzk,
    marginPercent: money.marginPercent,
    belowFloor: money.belowFloor,
    marginApproved: money.marginApproved,
    marginRefused: money.marginRefused,
    podReceivedAt: iso(c.podReceivedAt),
    podCheckedAt: iso(c.podCheckedAt ?? null),
    needsAttention: signals.map((s) => s.text),
    createdAt: c.createdAt.toISOString(),
    avizaceNeeded: avizaceNeeded(c),
    avizaceDone: !!c.avizace,
    openExceptions: exceptions.filter((e) => !e.closedAt).length,
    internal: c.internal,
    pickedUpAt: iso(c.pickedUpAt),
    deliveredAt: iso(c.deliveredAt),
    tractorPlate: liveTrip?.tractorPlate ?? "",
    trailerPlate: liveTrip?.trailerPlate ?? "",
    driverName: liveTrip?.driverName ?? "",
    driverPhone: liveTrip?.driverPhone ?? "",
  };
  return { item, signals };
}

export const eventItem = (e: { id: string; kind: string; at: Date; byName: string; payload: { summary?: string } }): TruckingEventItem => ({
  id: e.id,
  kind: e.kind,
  at: e.at.toISOString(),
  by: e.byName,
  summary: e.payload.summary ?? e.kind.replace(/_/g, " "),
});

const stamp = (at: Date | null, by: string | null) => (at ? { at: at.toISOString(), by: by ?? "" } : null);

/** The consignment's page; the service adds whom a no-show can name, which it reads from the trips (consignment.service get). */
export function detail(
  c: TruckingConsignmentRecord,
  trip: TruckingTripRecord | null,
  floor: MarginFloor,
  events: TruckingEventItem[],
  viewer: { manager: boolean; role: string; userId: string | null; priced?: boolean; takenOff?: TakenOffHaulier[] },
  today: string,
  now: Date,
  legs: TruckingLegRecord[] = [],
  legParties: LegParties = NO_LEG_PARTIES,
  exceptions: ConsignmentException[] = [],
  warehouseExceptions: WarehouseExceptionItem[] = [],
  real: LegRealCost[] = [],
  holidays: readonly string[] = [],
  screening?: ScreeningFacts,
  more: BookingMoney = {},
  facts: ReadFacts = {},
): Omit<ConsignmentDetail, "noShowChoice" | "internalPrice" | "stopDaysKnown"> {
  const { item, signals } = judgedItem(c, trip, floor, today, now, legs, exceptions, real, holidays, screening, more, facts);
  const own = ownMargin(viewer.userId, c, trip) || !!viewer.priced;
  const stamps: Record<StampKind, { at: string; by: string } | null> = {
    confirmed: stamp(c.confirmedAt, c.confirmedBy),
    pickedUp: stamp(c.pickedUpAt, c.pickedUpBy),
    delivered: stamp(c.deliveredAt, c.deliveredBy),
    podReceived: stamp(c.podReceivedAt, c.podReceivedBy),
  };
  const ltl = c.scope === "LTL";
  return {
    ...item,
    lastTripId: c.cancelledAt && trip?.cancelledAt && trip.cancelledConsignmentId === c.id ? trip.id : null,
    selfDelivered: c.selfDelivered,
    lastMile: ltl ? c.lastMile : null,
    partnerHaulierCustomerId: c.partnerHaulierCustomerId,
    legs: ltl ? ltlLegsOf(c.id, legs).map((l) => legItem(l, legParties)) : [],
    gateInAt: iso(c.gateInAt),
    daysOff: [...holidays],
    // The day agreed for Express fixed date is no estimate, also for LTL before the gate-in (Q13).
    promisedFinal: ltl && c.serviceLevel !== "EXP_FIXED" ? c.promisedFinal : c.promisedDate !== null,
    firstPromise: c.firstPromisedDate ? { date: c.firstPromisedDate, time: c.firstPromisedTime ?? null } : null,
    promiseChanges: c.promiseChanges ?? [],
    customerToTell: signals.find((s) => s.kind === "customer_untold")?.tell ?? [],
    customerTold: c.customerTold ?? [],
    pickupTime: c.pickupTime ?? null,
    department: c.department,
    pickup: c.pickup,
    delivery: c.delivery,
    load: c.load,
    // An internal consignment is not sold to the customer here: its price is the internal charge.
    sell: c.internal ? null : c.sell,
    quoteNumber: c.quoteNumber,
    stamps,
    podCheck: c.podCheckedAt
      ? { at: c.podCheckedAt.toISOString(), by: c.podCheckedBy ?? "", condition: c.podCondition ?? null, remarks: c.podRemarks ?? "" }
      : null,
    marginApproval: c.marginApproval
      ? { byName: c.marginApproval.byName, at: c.marginApproval.at, reason: c.marginApproval.reason, marginCzk: c.marginApproval.marginCzk ?? 0 }
      : null,
    marginRefusal: c.marginRefusal ? { byName: c.marginRefusal.byName, at: c.marginRefusal.at, reason: c.marginRefusal.reason, marginCzk: c.marginRefusal.marginCzk } : null,
    marginFloorCzk: marginFloorCzk(item.sellCzk, floor),
    secondManagerAboveCzk: secondManagerAboveCzk(viewer.role),
    version: c.version,
    events,
    takenOff: viewer.takenOff ?? [],
    permissions: {
      canCancel: !c.cancelledAt && !c.pickedUpAt && !c.gateInAt,
      canApproveMargin: viewer.manager && !own && !c.cancelledAt && item.belowFloor && !item.marginApproved,
      ownMargin: own,
      canVoidStamp: viewer.manager && !c.cancelledAt,
      canVoidConfirmation: !c.cancelledAt && !c.pickedUpAt,
      canReturn: c.scope === "FTL" && !!c.pickedUpAt && !c.deliveredAt && !c.cancelledAt && !c.returned && !!c.tripId,
    },
    avizace: c.avizace,
    personalDataClearedAt: c.personalDataClearedAt ? c.personalDataClearedAt.toISOString() : null,
    returned: c.returned ?? null,
    exceptions,
    warehouseExceptions,
    notices: c.notices ?? [],
  };
}

export function transportOrderState(t: TruckingTripRecord, link: TruckingHaulierLinkRecord | null): TransportOrderState | null {
  if (!t.orderSentAt && !t.pinPrinted) return null;
  return {
    number: t.ref,
    sentAt: iso(t.orderSentAt),
    sentBy: t.orderSentBy,
    recordedOnly: t.orderRecordedOnly,
    confirmedAt: iso(t.confirmedAt),
    confirmedVia: t.confirmedVia,
    confirmationKept: !t.confirmedAt && confirmationKept(t),
    rejectedAt: iso(t.rejectedAt),
    rejectReason: t.rejectReason,
    pinPrinted: t.pinPrinted,
    podLinkExpiresAt: link ? link.expiresAt.toISOString() : null,
  };
}

export interface HaulierAssessment {
  status: HaulierStatus;
  issues: HaulierIssue[];
}

export function tripListItem(
  t: TruckingTripRecord,
  consignments: { id: string; ref: string }[],
  haulier: HaulierAssessment,
  link: TruckingHaulierLinkRecord | null,
  load: Pick<TripLoadView, "fill" | "warnings">,
): TripListItem {
  return {
    id: t.id,
    ref: t.ref,
    kind: t.kind,
    status: t.status,
    haulierCustomerId: t.haulierCustomerId,
    haulierName: t.haulierName,
    haulierStatus: haulier.status,
    haulierIssues: haulier.issues,
    vehicleTypeCode: t.vehicleTypeCode,
    tractorPlate: t.tractorPlate,
    trailerPlate: t.trailerPlate,
    driverName: t.driverName,
    driverPhone: t.driverPhone,
    plannedPickupDate: t.plannedPickupDate,
    warehouseTime: t.kind === "FTL" ? null : warehouseTimeOf(t.kind, t.warehouseTime),
    consignmentIds: consignments.map((c) => c.id),
    buy: t.buy,
    transportOrder: transportOrderState(t, link),
    version: t.version,
    consignmentRefs: consignments.map((c) => c.ref),
    fill: load.fill,
    warnings: load.warnings,
  };
}

/** What a trip carries: its legs in stop order (LTL), the vehicle's capacity, the fill and the warnings. */
export interface TripLoadView {
  legs: TripLeg[];
  capacity: TripCapacity | null;
  fill: TripFill;
  warnings: string[];
}

const stampOf = (at: Date | null, by: string | null) => (at ? { at: at.toISOString(), by: by ?? "" } : null);

export function tripDetail(
  t: TruckingTripRecord,
  consignments: { id: string; ref: string; returned?: unknown }[],
  haulier: HaulierAssessment,
  link: TruckingHaulierLinkRecord | null,
  events: TruckingEventItem[],
  load: TripLoadView,
  cover: TripCover | null = null,
  haulierUsesPortal: boolean | null = false,
): TripDetail {
  const { consignmentRefs: _refs, ...item } = tripListItem(t, consignments, haulier, link, load);
  void _refs;
  return {
    ...item,
    buyCandidates: t.buyCandidates,
    events,
    legs: load.legs,
    stopOrder: t.kind === "FTL" ? [] : load.legs.map((l) => l.legId),
    capacity: load.capacity,
    fill: load.fill,
    warnings: load.warnings,
    stamps: { departed: stampOf(t.departedAt, t.departedBy), arrived: stampOf(t.arrivedAt, t.arrivedBy) },
    cover,
    haulierUsesPortal,
    conditionsAccepted: t.conditionsAccepted ?? null,
    personalDataClearedAt: t.personalDataClearedAt ? t.personalDataClearedAt.toISOString() : null,
    extras: (t.extras ?? []).map((x) => ({ label: x.label, amount: x.amount, currency: x.currency, by: x.by })),
    toPay: ((p) => (p ? { total: p.total, currency: p.currency, totalCzk: p.totalCzk } : null))(chargedPrice(t)),
    charges: t.charges ?? null,
    // A cancelled full-truck trip, or one whose goods went back after loading (R7 · H6); the screen offers it to managers.
    canCharge: t.kind === "FTL" && (!!t.cancelledAt || consignments.some((c) => !!c.returned)),
    orderCopies: (t.orderCopies ?? []).map((x) => ({
      id: x.id,
      at: x.at,
      by: x.by,
      fileName: x.fileName,
      sha256: x.sha256,
      sizeBytes: x.sizeBytes,
      sentSha256: x.sentSha256 ?? null,
      kept: x.kept !== false,
    })),
    orderChanged: t.orderChangedAt ? { at: t.orderChangedAt.toISOString(), changes: t.orderChanges ?? [] } : null,
    cancellation: t.cancelledAt ? { at: t.cancelledAt.toISOString(), by: t.cancelledBy ?? "", reason: t.cancelReason ?? "", cause: t.cancelCause ?? null } : null,
  };
}
