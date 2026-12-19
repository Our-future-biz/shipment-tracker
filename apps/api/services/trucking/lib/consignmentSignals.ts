import { businessDay, businessMinutes, businessTime } from "../../../lib/businessDate";
import { clockText, isLate, isWorkingDay, noShowFrom, pickupPresses, pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import { addWorkingDays, nextWorkingDay, workingDaysSince } from "../../../lib/workingDays";
import type { ConsignmentScope, ConsignmentStatus, CustomerTold, CustomerToTell, LtlTripKind, PromiseChange, TruckingIssue, TruckingIssueKind } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import { exceptionLineText, FAILED_REASON_LABEL, podMissing } from "./avizaceRules";
import { customerToTell, toTellText } from "./customerToTell";
import { TRANSIT_DAYS, TRIP_KIND_LABEL } from "./ltlRules";
import { deliveryStopOf } from "./truckingDocs";
import {
  BEFORE_PICKUP,
  FIXED_DAY_MISSING,
  NO_GOODS_VALUE,
  NOT_CONFIRMED,
  POD_TO_CHECK,
  promiseUntoldText,
  screeningReasons,
  sendAgainText,
  TRUCK_NOT_GIVEN,
  WINDOW_NOT_ON_ORDER,
  type ConsignmentFacts,
  type ScreeningFacts,
  marginRefusedText,
} from "./consignmentRules";
import { QUOTE_PRICE_NOTE } from "./fuelAtBooking";

// What is wrong with a consignment now: ONE rule, read by everyone who says it (Council Outlay 16,
// step 1). The Consignments list and the consignment's page show every signal's text as "Needs
// attention" (lib/consignmentView); Shipments → Managers shows the kinds of SHOWN_ON_SHIPMENTS as
// "Trucking · TCZ…" tags (lib/operationsFacts); Trucking → Managers ranks them in its two cards
// (lib/managersCockpit). There were two copies of these rules, and they drifted twice: Test Council
// S8-02 (the cockpit learned of a no-show a day after the desk) and Council Outlay 16 F8 (one
// missing POD in two wordings). A new signal is added here and nowhere else. Pure: no database. tests/consignmentSignals.test.ts fails when the two screens differ.

/** Signals the Trucking pages say and Shipments → Managers does not. */
export type ListOnlySignalKind =
  | "notice"
  | "price_fallback"
  | "goods_value_missing"
  | "truck_missing"
  | "window_not_on_order"
  | "promise_untold"
  | "screening"
  | "margin_below_floor"
  | "margin_negative"
  | "fixed_day_missing"
  | "pod_to_check"
  // Council Outlay 16, step 3.
  | "hub_no_onward"
  | "notice_due"
  | "delivery_unstamped"
  | "no_promise"
  | "waiting_uncharged"
  | "job_claim"
  // Owl Council 4, step 2.
  | "not_gated_in"
  | "planned_late"
  | "at_loading"
  // Owl Council 4, step 4.
  | "margin_refused"
  // Owl Council 4, step 6.
  | "customer_untold"
  | "slot_missed";

export type ConsignmentSignalKind = TruckingIssueKind | ListOnlySignalKind;

export interface ConsignmentSignal extends Omit<TruckingIssue, "kind"> {
  kind: ConsignmentSignalKind;
  /** Too fresh for a manager (D12): the Consignments list says it, Trucking → Managers does not yet */
  early?: true;
  /** What the customer is still to be told, each with the key its record keeps (customer_untold) */
  tell?: CustomerToTell[];
}

/** Which signals become tags on Shipments → Managers; a new kind has to say. */
export const SHOWN_ON_SHIPMENTS: Readonly<Record<TruckingIssueKind, true> & Record<ListOnlySignalKind, false>> = {
  no_haulier: true,
  // The two legal stops (Owl Council 4, K27): who lives on Shipments → Managers must not read "no trip" only.
  adr_stopped: true,
  screening_hit: true,
  order_not_sent: true,
  haulier_not_confirmed: true,
  order_changed: true,
  no_show: true,
  not_picked_up: true,
  late: true,
  failed_delivery: true,
  exception_open: true,
  pod_missing: true,
  notice: false,
  price_fallback: false,
  goods_value_missing: false,
  truck_missing: false,
  window_not_on_order: false,
  promise_untold: false,
  screening: false,
  margin_below_floor: false,
  margin_refused: false,
  margin_negative: false,
  fixed_day_missing: false,
  pod_to_check: false,
  hub_no_onward: false,
  notice_due: false,
  delivery_unstamped: false,
  no_promise: false,
  waiting_uncharged: false,
  // Shipments → Managers says the job's claims itself.
  job_claim: false,
  not_gated_in: false,
  planned_late: false,
  at_loading: false,
  customer_untold: false,
  slot_missed: false,
};

export const shownOnShipments = (s: ConsignmentSignal): s is TruckingIssue => SHOWN_ON_SHIPMENTS[s.kind];

/** How Needs attention starts what the customer is still to be told (apps/web trucking/_lib/customerTold). */
export const CUSTOMER_NOT_TOLD = "Customer not told: ";

/** A margin nobody answered for so long is URGENT (Owl Council 4, K8). */
const MARGIN_URGENT_WORKING_DAYS = 1;

// The exceptions' clocks count working days (D8): one recorded on a Friday evening is not URGENT on Sunday.
/** An exception not decided needs attention from this many working days after it was recorded… */
export const EXCEPTION_ATTENTION_WORKING_DAYS = 1;
/** …and is URGENT from this many. A decided one not closed needs attention after 1 working day from the decision, never urgent. */
export const EXCEPTION_URGENT_WORKING_DAYS = 2;
/** Damage, a shortage or a refusal needs attention at once, and is URGENT from this many working days: the haulier must be told in time. */
export const DAMAGE_URGENT_WORKING_DAYS = 1;
/** POD missing turns URGENT this many working days after the delivery (it holds the job's Billing). */
export const POD_MISSING_URGENT_WORKING_DAYS = 5;

/** A POD nobody checked is a manager's from this many working days after it came in, and URGENT from the second (D12). */
export const POD_CHECK_ATTENTION_WORKING_DAYS = 1;
export const POD_CHECK_URGENT_WORKING_DAYS = 3;
/** A delivery promised today and not stamped is asked about from this Prague minute, 15:00 (D9). */
export const DELIVERY_UNSTAMPED_FROM = 15 * 60;
/** LTL goods at our warehouse with no onward trip are asked about this many working days before the promised day (D11). */
export const HUB_ONWARD_WORKING_DAYS = 2;
/** Goods picked up this many working days ago with no promised day can never turn Late. The day can be given only before the pick-up, so it is asked for then too. */
export const NO_PROMISE_WORKING_DAYS = 2;
/** An Express pick-up of the next working day, not confirmed by this Prague minute (12:00), is URGENT: there is no day to lose. */
export const EXPRESS_NOT_CONFIRMED_FROM = 12 * 60;

/** A delivery slot that ended with no delivery needs attention at once, and is URGENT after this many minutes (Owl Council 4, K16). */
export const SLOT_MISSED_URGENT_MINUTES = 60;

/** Minutes since midnight from which goods with no loading hour, on a pick-up run that has left, are asked about. */
const RUN_NO_SHOW_FROM = 16 * 60;

/** A pick-up run at our warehouse whose goods have no gate-in is asked about from this many hours after it arrived (Owl Council 4, F3), and is URGENT from the next working day. */
export const NOT_GATED_IN_HOURS = 2;

/** The day and the moment the rules judge by, and the company's own holidays (beyond the statutory ones). */
export interface SignalClock {
  /** Prague day, YYYY-MM-DD */
  today: string;
  now: Date;
  holidays: readonly string[];
}

/** A delivery exception as stored (dates) or as the API gives it (ISO). */
export type SignalException = Pick<TruckingExceptionRecord, "kind" | "failedReason" | "decision" | "description" | "waitingMinutes"> & {
  id?: string;
  createdAt: Date | string;
  decidedAt: Date | string | null;
  closedAt: Date | string | null;
};

/** What the rule reads of a consignment. The optional parts are said only by a caller that gives them. */
export interface SignalFacts extends Omit<ConsignmentFacts, "tripId" | "orderChanged"> {
  status: ConsignmentStatus;
  pickupDate: string;
  promisedDate: string | null;
  createdAt?: Date | null;
  /** FTL or LTL: "not confirmed" is an FTL trip's (an LTL consignment's orders go per run) */
  scope?: ConsignmentScope;
  /** Its service level: an Express fixed date one without its agreed day is named (mock council R24) */
  serviceLevel?: string | null;
  /** The Express hour it is promised by ("10:00") */
  promisedTime?: string | null;
  /** "HH:MM" agreed at booking, and the loading window's end (ISO, Prague): when no pick-up is a no-show */
  pickupTime?: string | null;
  pickupWindowTo?: string | null;
  tripCreatedAt?: Date | null;
  /** An LTL consignment is confirmed with its run */
  tripConfirmedAt?: Date | null;
  tripRejectedAt: Date | null;
  /** The order changed after it was sent and is not sent again yet: when, and what changed (R5 · S2) */
  orderChangedAt?: Date | null;
  orderChanges?: string[] | null;
  /** Its delivery exceptions (the closed ones are passed over) */
  exceptions?: readonly SignalException[];
  belowFloor?: boolean;
  marginApproved?: boolean;
  /** The manager's refusal of the margin while it stands (Owl Council 4, F7) */
  marginRefusal?: { byName: string; reason: string; at: string } | null;
  /** Since when the margin waits for a manager (consignmentRules marginAskedAt) */
  marginAskedAt?: Date | null;
  marginCzk?: number | null;
  /** The texts of the consignment's notices (a price change after the invoice, a credit from the haulier, …) */
  notices?: string[];
  /** What the rate engine priced on a fallback (a missing or an earlier month's fuel index) */
  findings?: string[];
  /** Our team checked the POD (Owl Council 3, R9 · C2): null = known to be missing */
  podCheckedAt?: Date | null;
  /** The sanctions screening of the customer and the trip's haulier, before the pick-up (Owl Council 3, C7) */
  screening?: ScreeningFacts;
  /** Moves of the promise, the customer to be told of the last untold one (D11) */
  promiseChanges?: PromiseChange[] | null;
  /** What the customer was told of, by key (lib/customerToTell) */
  customerTold?: CustomerTold[] | null;
  /** When the consignee takes the goods: the window agreed in the delivery notice, else the booking's; null without an end */
  deliverySlot?: DeliverySlot | null;
  /** When the truck arrived at the delivery, as recorded (ISO) */
  arrivedAtDelivery?: string | null;
  /** The goods go back to the sender */
  returning?: boolean;
  /** No goods value on the booking, nor the tick that the customer gave none: its order is refused (Owl Council 4, F4) */
  goodsValueMissing?: boolean;
  /** The trip has no truck plate or driver yet - the haulier confirmed with "not known yet", or by phone (S10-Q3) */
  truckMissing?: boolean;
  /** A window agreed with the consignee after the pick-up that the haulier's order does not say (S8-04) */
  windowNotOnOrder?: boolean;
  /** When the goods came to our warehouse (LTL): a consignment the customer brought in has no pick-up stamp */
  gateInAt?: Date | null;
  /** The consignee is to be told before the delivery, and nobody was (avizaceRules avizacePending) */
  noticePending?: boolean;
  /** LTL at our warehouse whose next leg is on no trip (a partner's delivery: not given to it yet) */
  onwardMissing?: boolean;
  /** Why its ADR order cannot go out (lib/signalFacts adrStops); none or left out = nothing stops it */
  adrStops?: readonly string[];
  /** The stops where the truck stood beyond the free time, and how many waiting times were recorded */
  waiting?: WaitingFacts;
  /** The open cargo claims of its road job, as Shipments judges them */
  jobClaims?: readonly JobClaimFact[];
  /** LTL: the customer brings the goods to our warehouse, no truck of ours picks them up */
  selfDelivered?: boolean;
  /** LTL: the live runs its legs still to be done are on, in road order (lib/signalFacts runsOf) */
  runs?: readonly RunFacts[];
  /** The promised day counts from the confirmed gate-in, or was agreed; else it is an estimate */
  promisedFinal?: boolean;
  /** When the truck arrived at the pick-up and left it, as recorded (ISO) */
  atPickup?: { arrived?: string | null; left?: string | null };
  /** The free minutes at a stop, to say it stands beyond them */
  freeMinutes?: number;
  /** What was arranged for the goods, each with its moment: sent back, a delivery notice given (a failed delivery asks for a next step) */
  arrangedAt?: readonly string[];
  /** When its last redelivery was recorded, a closed one too */
  redeliveryAt?: Date | null;
}

/** The delivery slot (ISO), and when it was agreed with the consignee; null for the one given at booking. */
export interface DeliverySlot {
  from: string | null;
  to: string;
  agreedAt: string | null;
}

/** A run that carries a leg of the consignment, with what the rule asks of it: as of a full truck (Owl Council 4, F1). */
export interface RunFacts {
  ref: string;
  kind: LtlTripKind;
  /** Its planned day */
  day: string;
  createdAt: Date;
  orderSentAt: Date | null;
  confirmedAt: Date | null;
  rejectedAt: Date | null;
  /** No plate or no driver yet */
  truckMissing: boolean;
  departedAt: Date | null;
  arrivedAt: Date | null;
}

/** A truck that stood at the stops longer than the free time (lib/signalFacts waitingFactsOf). */
export interface WaitingFacts {
  stops: readonly { place: "pick-up" | "delivery"; minutes: number; over: number }[];
  /** Waiting-time exceptions recorded on the consignment, closed ones too */
  recorded: number;
}

/** A cargo claim of the job in the words of Shipments' claim rule. */
export interface JobClaimFact {
  text: string;
  urgent: boolean;
}

export type SignalConsignment = Pick<
  TruckingConsignmentRecord,
  | "scope"
  | "status"
  | "serviceLevel"
  | "pickupDate"
  | "pickupTime"
  | "pickup"
  | "delivery"
  | "promisedDate"
  | "promisedTime"
  | "confirmedAt"
  | "pickedUpAt"
  | "gateInAt"
  | "deliveredAt"
  | "podReceivedAt"
  | "readyToBillAt"
  | "cancelledAt"
  | "createdAt"
  | "selfDelivered"
  | "promisedFinal"
  | "returned"
  | "avizace"
>;
export type SignalTrip = Pick<TruckingTripRecord, "createdAt" | "orderSentAt" | "confirmedAt" | "rejectedAt" | "cancelledAt" | "orderChangedAt" | "orderChanges">;

function slotOf(c: Pick<SignalConsignment, "delivery" | "avizace">): DeliverySlot | null {
  const agreed = c.avizace && (c.avizace.agreedFrom || c.avizace.agreedTo) ? c.avizace.at : null;
  const stop = c.delivery && deliveryStopOf(c.delivery, { ...c, promisedDate: null });
  return stop?.windowTo ? { from: stop.windowFrom, to: stop.windowTo, agreedAt: agreed } : null;
}

/** The facts a consignment's and its trip's rows give, for the list and for Shipments → Managers alike. A cancelled trip is none. */
export function recordFacts(c: SignalConsignment, shown: SignalTrip | null): SignalFacts {
  const trip = shown && !shown.cancelledAt ? shown : null;
  return {
    status: c.status,
    scope: c.scope,
    serviceLevel: c.serviceLevel,
    pickupDate: c.pickupDate,
    pickupTime: c.pickupTime,
    pickupWindowTo: c.pickup?.windowTo ?? null,
    promisedDate: c.promisedDate,
    promisedTime: c.promisedTime ?? null,
    createdAt: c.createdAt,
    confirmedAt: c.confirmedAt,
    pickedUpAt: c.pickedUpAt,
    gateInAt: c.gateInAt,
    deliveredAt: c.deliveredAt,
    podReceivedAt: c.podReceivedAt,
    readyToBillAt: c.readyToBillAt,
    cancelledAt: c.cancelledAt,
    orderSentAt: trip?.orderSentAt ?? null,
    tripCreatedAt: trip?.createdAt ?? null,
    tripConfirmedAt: trip?.confirmedAt ?? null,
    tripRejectedAt: trip?.rejectedAt ?? null,
    orderChangedAt: trip?.orderChangedAt ?? null,
    orderChanges: trip?.orderChangedAt ? (trip.orderChanges ?? []) : null,
    selfDelivered: c.scope === "LTL" && c.selfDelivered,
    promisedFinal: c.promisedFinal || c.serviceLevel === "EXP_FIXED",
    deliverySlot: slotOf(c),
    arrivedAtDelivery: c.delivery?.actualArrival ?? null,
    returning: !!c.returned,
    atPickup: { arrived: c.pickup?.actualArrival, left: c.pickup?.actualDeparture },
    arrangedAt: [c.returned?.at, c.avizace?.at].filter((at): at is string => !!at),
  };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * The delivery exceptions not closed (D8), by working days since the day each was recorded:
 *  - a failed delivery while the consignment is not delivered: URGENT until somebody decided who bears it
 *    AND the goods have a next step - a redelivery, a delivery day agreed, a new trip, the way back (Owl
 *    Council 4, K15: the decision is about the money, not the goods); then attention until it is
 *    delivered or closed (failed_delivery)
 *  - damage, a shortage, a refusal, not decided → attention at once, URGENT after 1 working day
 *  - any other not decided (a failed delivery after a later delivery included) → attention after 1
 *    working day, URGENT after 2
 *  - decided and not closed → attention 1 working day after the decision, never urgent
 */
function exceptionSignals(c: SignalFacts, clock: SignalClock): ConsignmentSignal[] {
  const out: ConsignmentSignal[] = [];
  for (const e of c.exceptions ?? []) {
    if (e.closedAt) continue;
    const decided = e.decision !== "PENDING";
    const recorded = new Date(e.createdAt);
    if (e.kind === "FAILED_DELIVERY" && !c.deliveredAt) {
      const reason = e.failedReason ? FAILED_REASON_LABEL[e.failedReason] : null;
      const next = hasNextStep(c, recorded);
      const text = `${reason ? `Failed delivery: ${reason}` : "Failed delivery"}${decided ? (next ? " — decided, not delivered yet" : " — decided, but no redelivery or return arranged") : ""}`;
      out.push({ kind: "failed_delivery", text, urgent: !decided || !next, since: iso(recorded) });
      continue;
    }
    const from = decided && e.decidedAt ? new Date(e.decidedAt) : recorded;
    const days = workingDaysSince(businessDay(from), clock.today, clock.holidays);
    const fresh = !decided && (e.kind === "DAMAGE" || e.kind === "SHORTAGE" || e.failedReason === "REFUSED" || e.failedReason === "REFUSED_DAMAGED");
    if (!fresh && days < EXCEPTION_ATTENTION_WORKING_DAYS) continue;
    out.push({
      kind: "exception_open",
      text: `${exceptionLineText(e)}: ${decided ? "decided, not closed" : "not decided"}`,
      urgent: !decided && days >= (fresh ? DAMAGE_URGENT_WORKING_DAYS : EXCEPTION_URGENT_WORKING_DAYS),
      since: iso(from),
    });
  }
  return out;
}

/** Whether something was arranged for the goods since their delivery failed. */
const hasNextStep = (c: SignalFacts, failed: Date): boolean =>
  (c.arrangedAt ?? []).some((at) => new Date(at) > failed) ||
  [c.tripCreatedAt, c.redeliveryAt, ...(c.runs ?? []).map((r) => r.createdAt)].some((at) => !!at && at > failed);

/** "Delivered 3 working days ago — POD missing" (D33): the one wording, as the consignment's page says it too. */
function podSignal(c: SignalFacts, clock: SignalClock): ConsignmentSignal | null {
  if (!c.deliveredAt || !podMissing(c, clock.today, clock.holidays)) return null;
  const days = workingDaysSince(businessDay(c.deliveredAt), clock.today, clock.holidays);
  return {
    kind: "pod_missing",
    text: `Delivered ${days} working day${days === 1 ? "" : "s"} ago — POD missing`,
    urgent: days >= POD_MISSING_URGENT_WORKING_DAYS,
    since: iso(c.deliveredAt),
  };
}

/**
 * The slot the consignee takes the goods in has ended and no delivery is stamped, nor the truck's arrival (Owl Council 4,
 * K16): a retail or car plant refuses or fines it, and the day may still be saved. Not said once something newer holds: a
 * failed delivery, a redelivery or a move of the promise beyond the slot, or the late signal.
 */
function slotSignal(c: SignalFacts, clock: SignalClock): ConsignmentSignal | null {
  const slot = c.deliverySlot;
  if (!slot || c.deliveredAt || c.returning || c.arrivedAtDelivery) return null;
  const end = new Date(slot.to);
  const over = (clock.now.getTime() - end.getTime()) / 60_000;
  if (!(over >= 0)) return null;
  const day = businessDay(end);
  const replaced =
    (c.exceptions ?? []).some((e) => e.kind === "FAILED_DELIVERY" && !e.closedAt) ||
    (!!c.redeliveryAt && c.redeliveryAt > end) ||
    (c.promiseChanges ?? []).some((x) => !!x.to && x.to > day && (!slot.agreedAt || x.at > slot.agreedAt));
  if (replaced) return null;
  const from = slot.from ? new Date(slot.from) : null;
  const hours = from && businessDay(from) === day ? `${businessTime(from)}–${businessTime(end)}` : `by ${businessTime(end)}`;
  return {
    kind: "slot_missed",
    text: `Delivery slot missed: ${slot.agreedAt ? "agreed" : "booked for"} ${day === clock.today ? "today" : weekdayDate(day)} ${hours}, no delivery stamped`,
    urgent: over >= SLOT_MISSED_URGENT_MINUTES,
    since: slot.to,
  };
}

/** "3 h 10 min" */
const duration = (minutes: number) => [minutes >= 60 ? `${Math.floor(minutes / 60)} h` : "", minutes % 60 ? `${minutes % 60} min` : ""].filter(Boolean).join(" ");

/** The truck stood beyond the free time and nobody recorded it (D23 (a): said, never recorded by itself): the haulier will ask for it. */
function waitingText(w: WaitingFacts | undefined): string | null {
  if (!w || w.stops.length <= w.recorded) return null;
  const stood = w.stops.map((s) => `${duration(s.minutes)} at the ${s.place} (${duration(s.over)} over the free time)`).join(" and ");
  return `The truck waited ${stood}: ${w.recorded ? `only ${w.recorded} waiting time recorded` : "no waiting time recorded"}`;
}

/**
 * The runs an LTL consignment waits for or is on, by the limits of a full truck (Owl Council 4, F1): the order not
 * sent, rejected or not confirmed, no plate - for every leg still to be done, as the delivery run of tomorrow is
 * missing a truck while the goods are still being collected. Then what only a run can do: arrive with goods
 * nobody gated in (F3), or be planned so that the goods come after the promised day (F2).
 */
function runSignals(c: SignalFacts, day: RoadDay, clock: SignalClock, late: boolean): ConsignmentSignal[] {
  const out: ConsignmentSignal[] = [];
  const say = (kind: ConsignmentSignalKind, text: string, urgent: boolean, from: Date | null) => void out.push({ kind, text, urgent, since: iso(from) });
  for (const r of c.runs ?? []) {
    const name = `${TRIP_KIND_LABEL[r.kind].en} ${r.ref}`;
    // Goods stamped picked up have their truck.
    if (!r.departedAt && !(r.kind === "PICKUP_RUN" && c.pickedUpAt)) {
      // A run planned after the agreed pick-up day is judged by that day: the customer waits with the goods then.
      const tooLate = r.kind === "PICKUP_RUN" && c.pickupDate < r.day;
      const dueDay = tooLate ? c.pickupDate : r.day;
      const near = pickupWhen(dueDay, day);
      const runDay = r.day === clock.today ? "today" : `${weekdayDate(r.day)}${r.day < clock.today ? " (passed)" : ""}`;
      const run = `${name}, ${runDay}${tooLate ? ` for a pick-up on ${weekdayDate(c.pickupDate)}` : ""}`;
      const presses = pickupPresses(dueDay, day);
      if (!r.orderSentAt) {
        if (near) say("order_not_sent", `${run}: the transport order is not sent`, presses, r.createdAt);
      } else if (r.confirmedAt) {
        if (r.truckMissing && near) say("truck_missing", `${run}: ${TRUCK_NOT_GIVEN.charAt(0).toLowerCase()}${TRUCK_NOT_GIVEN.slice(1)}`, near !== "next", r.confirmedAt);
      } else if (r.rejectedAt) say("haulier_not_confirmed", `${run}: the haulier rejected the transport order`, true, r.rejectedAt);
      // A pick-up whose day has passed is said once, as not picked up.
      else if (presses && !(r.kind === "PICKUP_RUN" && c.pickupDate < clock.today)) say("haulier_not_confirmed", `${run}: not confirmed by the haulier`, true, r.orderSentAt);
    }
    if (r.kind === "PICKUP_RUN" && r.arrivedAt && !c.gateInAt && clock.now.getTime() - r.arrivedAt.getTime() >= NOT_GATED_IN_HOURS * 3_600_000) {
      const arrived = businessDay(r.arrivedAt);
      say(
        "not_gated_in",
        `${name} arrived ${arrived === clock.today ? "" : `${weekdayDate(arrived)} `}at ${businessTime(r.arrivedAt)} and the goods have no gate-in: find them, or mark them Not loaded on the run`,
        workingDaysSince(arrived, clock.today, clock.holidays) >= 1,
        r.arrivedAt,
      );
    }
  }
  // The onward run that gets there last. One that has not left by its day leaves today at the earliest.
  const onward = (c.runs ?? []).filter((r) => r.kind === "LINEHAUL" || (r.kind === "DELIVERY_RUN" && !r.departedAt));
  const there = onward
    .map((r) => ({ r, day: addWorkingDays(r.departedAt ? businessDay(r.departedAt) : r.day < clock.today ? clock.today : r.day, TRANSIT_DAYS[r.kind], [...clock.holidays]) }))
    .sort((a, b) => b.day.localeCompare(a.day))[0];
  if (there && !late && !c.deliveredAt && c.promisedDate && there.day > c.promisedDate) {
    say(
      "planned_late",
      `${TRIP_KIND_LABEL[there.r.kind].en} ${there.r.ref} gets there ${weekdayDate(there.day)} at the earliest, ${c.promisedFinal ? "promised" : "estimated for"} ${weekdayDate(c.promisedDate)}: ${c.promisedFinal ? `${there.r.departedAt ? "" : "plan a faster trip or "}move the promised day` : "plan a faster trip"}`,
      !!c.promisedFinal,
      there.r.createdAt,
    );
  }
  return out;
}

/** What the stop times say of the truck at the pick-up while no pick-up is stamped (Owl Council 4, m2): it stands there beyond the free time - somebody can still call - or has left. */
function atLoadingText(c: SignalFacts, clock: SignalClock): string | null {
  if (!c.atPickup?.arrived) return null;
  const at = (moment: Date) => `${businessDay(moment) === clock.today ? "" : `${weekdayDate(businessDay(moment))} `}${businessTime(moment)}`;
  if (c.atPickup.left) return `The truck left the pick-up at ${at(new Date(c.atPickup.left))}: stamp the pick-up`;
  const arrived = new Date(c.atPickup.arrived);
  const over = c.freeMinutes === undefined ? 0 : Math.floor((clock.now.getTime() - arrived.getTime()) / 60_000) - c.freeMinutes;
  return over > 0 ? `At loading since ${at(arrived)}, ${duration(over)} over the free time, still standing` : null;
}

/**
 * Everything that needs someone on the consignment now ([] when nothing does), in the order the list
 * says it. Counted by working day (Owl Council 3, R3): on a Friday Monday's pick-ups are seen. `due`
 * below: the pick-up day is today or passed.
 */
export function consignmentSignals(c: SignalFacts, clock: SignalClock): ConsignmentSignal[] {
  const { today } = clock;
  const out: ConsignmentSignal[] = [];
  const since = (at: Date | string) => workingDaysSince(businessDay(new Date(at)), today, clock.holidays);
  const say = (kind: ConsignmentSignalKind, text: string, urgent = false, from: string | null = null) => void out.push({ kind, text, urgent, since: from });

  // A notice stays until a manager clears it, also on a cancelled consignment (a cancel after the invoice).
  for (const text of c.notices ?? []) say("notice", text);
  if (c.cancelledAt) return out;
  // A price on a fallback matters until the job is billed.
  // A note on a quote's price as it is (a fuel line kept as Sales changed it, Test Council S12-Q1) is no fallback: shown as written.
  if (!c.readyToBillAt) for (const f of c.findings ?? []) say("price_fallback", f.startsWith(QUOTE_PRICE_NOTE) ? f : `Priced on a fallback: ${f}`);

  const day: RoadDay = { today, nextWorkingDay: nextWorkingDay(today, clock.holidays), minutes: businessMinutes(clock.now), workingDay: isWorkingDay(today, clock.holidays) };
  // Today and up to the next working day (a Friday: through Monday); a day already gone says so (User Council T6).
  const pickup = pickupWhen(c.pickupDate, day);
  const due = pickup === "passed" || pickup === "today";
  const when = pickup === "passed" ? "date passed" : pickup === "today" ? "today" : `on ${weekdayDate(c.pickupDate)}`;
  const beforePickup = BEFORE_PICKUP.includes(c.status);
  // URGENT from 14:00 the working day before: in the morning there is no truck to buy (Owl Council 4, K13).
  const presses = pickupPresses(c.pickupDate, day);
  // Groupage: what its runs still miss is said of the runs (runSignals), named; with none for the pick-up there is no trip.
  const onRun = !!c.runs?.length;

  if (c.status === "BOOKED" && pickup && !c.selfDelivered && !c.runs?.some((r) => r.kind === "PICKUP_RUN")) say("no_haulier", `Pick-up ${when} and no trip`, presses, iso(c.createdAt));
  if (c.status === "PLANNED" && pickup && !onRun && !c.selfDelivered) say("order_not_sent", `Pick-up ${when} and the transport order is not sent`, presses, iso(c.tripCreatedAt));
  // Dangerous goods whose order cannot go out, or whose haulier may not carry them: URGENT while there is still a day to mend it (D13).
  if (c.adrStops?.length && beforePickup && pickup) say("adr_stopped", `ADR, the goods cannot go: ${c.adrStops.join("; ")} — pick-up ${when}`, true);
  const confirmed = c.confirmedAt ?? c.tripConfirmedAt ?? null;
  const rejected = !!c.tripRejectedAt && !confirmed;
  // URGENT whatever the pick-up day (D7), as the bell rings it: there is no truck, and nobody else will look for one.
  if (rejected && !onRun) say("haulier_not_confirmed", "The haulier rejected the transport order", true, iso(c.tripRejectedAt));
  if (c.orderChanges && beforePickup) say("order_changed", sendAgainText(c.orderChanges), due, iso(c.orderChangedAt));
  // Said once a trip or a run is planned and until its order goes out: the order is refused without it (Owl Council 4, F4).
  const orderToGo = onRun ? c.runs!.some((r) => !r.orderSentAt) : c.status === "PLANNED" || !!c.orderChanges;
  if (c.goodsValueMissing && orderToGo && !c.deliveredAt) say("goods_value_missing", NO_GOODS_VALUE);
  if (c.truckMissing && c.status === "CONFIRMED" && pickup) say("truck_missing", `${TRUCK_NOT_GIVEN} — pick-up ${when}`, due, iso(confirmed));
  if (c.windowNotOnOrder && c.pickedUpAt && !c.deliveredAt) say("window_not_on_order", WINDOW_NOT_ON_ORDER);
  const untold = promiseUntoldText(c.promiseChanges);
  if (untold) {
    // At once, and URGENT from the next working day, while there is a delivery to expect. A day the customer moved is
    // no news to them: it is confirmed, never urgent (Owl Council 4, m11).
    const open = (c.promiseChanges ?? []).filter((x) => !x.toldAt);
    const first = (of: typeof open) => of.map((x) => x.at).sort()[0];
    const moved = first(open.filter((x) => x.cause !== "CUSTOMER"));
    say("promise_untold", untold, !c.deliveredAt && !!moved && since(moved) >= 1, moved ?? first(open));
  }
  for (const { text, hit } of screeningReasons(c.screening)) say(hit ? "screening_hit" : "screening", text, hit);
  // Ordered and not confirmed: from 14:00 the working day before (R3, M7). A groupage booking's run is judged, not the booking.
  if (c.status === "ORDERED" && !rejected && !confirmed && c.scope !== "LTL") {
    const express = !!c.serviceLevel?.startsWith("EXP_") && pickup === "next" && (!day.workingDay || day.minutes >= EXPRESS_NOT_CONFIRMED_FROM);
    if (express || (presses && pickup !== "passed")) say("haulier_not_confirmed", `${NOT_CONFIRMED} — pick-up ${when}`, true, iso(c.orderSentAt));
  }
  if (c.selfDelivered) {
    // No truck of ours comes for them: only the customer can be late.
    if (beforePickup && pickup === "passed") say("not_picked_up", "The customer was to bring the goods: the day has passed and they are not at our warehouse", true, c.pickupDate);
  } else if (c.status === "ORDERED" || c.status === "CONFIRMED") {
    // A no-show is seen the same day, from the end of the loading window (R3).
    // A pick-up run on its way stamps its pick-ups when it arrives at our warehouse (usually 14:00): with no hour of its own it is asked later.
    const collecting = !c.pickupWindowTo && !c.pickupTime && !!c.runs?.some((r) => r.kind === "PICKUP_RUN" && r.departedAt);
    const by = collecting ? RUN_NO_SHOW_FROM : noShowFrom(c.pickupWindowTo, c.pickupTime, c.pickupDate);
    if (pickup === "passed") say("not_picked_up", "Pick-up date passed and no pick-up stamped", true, c.pickupDate);
    // A truck recorded at the ramp came (Owl Council 4, m2).
    else if (pickup === "today" && day.minutes >= by && !c.atPickup?.arrived) say("no_show", `No pick-up stamped by ${clockText(by)} today`, true, c.pickupDate);
  }
  const atLoading = beforePickup && !c.pickedUpAt ? atLoadingText(c, clock) : null;
  if (atLoading) say("at_loading", atLoading, false, c.atPickup?.arrived ?? null);
  // Late stays on the list after midnight (R3).
  const late = isLate(c.promisedDate, !!c.deliveredAt, today, c.promisedTime ?? null, day.minutes);
  if (late) {
    const promised = c.promisedDate === today ? `today by ${c.promisedTime}` : `${weekdayDate(c.promisedDate!)}${c.promisedTime ? ` by ${c.promisedTime}` : ""}`;
    say("late", `Late: promised ${promised}, not delivered`, true, c.promisedDate);
  }
  const slot = late ? null : slotSignal(c, clock);
  if (slot) out.push(slot);
  // At once, and URGENT from the next working day (Owl Council 4, K17).
  const tell = customerToTell(c, today, day.minutes);
  if (tell.length) {
    const first = tell.map((t) => t.since).sort()[0]!;
    out.push({ kind: "customer_untold", text: `${CUSTOMER_NOT_TOLD}${toTellText(tell)}`, urgent: workingDaysSince(first, today, clock.holidays) >= 1, since: first, tell: tell.map(({ key, text }) => ({ key, text })) });
  }
  out.push(...runSignals(c, day, clock, late));
  // Given by the service level, and only before the pick-up (the edit refuses it after).
  if (beforePickup && pickup && !c.promisedDate && c.serviceLevel === null) say("no_promise", "No promised delivery day: choose a service level before the pick-up, or it can never turn late", false, c.pickupDate);
  const here = c.pickedUpAt ?? c.gateInAt ?? null;
  if (here && !c.deliveredAt) {
    const failed = (c.exceptions ?? []).some((e) => e.kind === "FAILED_DELIVERY" && !e.closedAt);
    // Not late yet, and not known to have failed: somebody asks the driver while it is still today (D9).
    if (c.promisedDate === today && !late && !failed && !slot && day.minutes >= DELIVERY_UNSTAMPED_FROM) say("delivery_unstamped", `Promised today and no delivery stamped by ${clockText(DELIVERY_UNSTAMPED_FROM)}`, false, c.promisedDate);
    if (!c.promisedDate && since(here) >= NO_PROMISE_WORKING_DAYS) say("no_promise", "On the way with no promised delivery day: it can never turn late, watch the delivery by hand", false, iso(here));
    if (c.onwardMissing && c.promisedDate && c.promisedDate <= addWorkingDays(today, HUB_ONWARD_WORKING_DAYS, [...clock.holidays])) {
      say("hub_no_onward", `At our warehouse with no onward trip — promised ${c.promisedDate === today ? "today" : weekdayDate(c.promisedDate)}`, c.promisedDate <= day.nextWorkingDay, iso(c.gateInAt));
    }
  }
  // The consignee is told the working day before, at the latest on the day (D10).
  if (c.noticePending && !c.deliveredAt && c.promisedDate && c.promisedDate <= day.nextWorkingDay) {
    say("notice_due", `Delivery notice not made — delivery ${c.promisedDate <= today ? (c.promisedDate === today ? "today" : `was promised ${weekdayDate(c.promisedDate)}`) : `on ${weekdayDate(c.promisedDate)}`}`, c.promisedDate <= today, c.promisedDate);
  }
  out.push(...exceptionSignals(c, clock));
  if (!c.readyToBillAt) {
    const waited = waitingText(c.waiting);
    if (waited) say("waiting_uncharged", waited);
    for (const claim of c.jobClaims ?? []) say("job_claim", claim.text, claim.urgent);
  }
  // The order cannot go out without the approval: URGENT while it has not gone and the pick-up is up to the next working
  // day, when it has to go. The Approvals tab reads its level here (Owl Council 4, F6).
  // No answer for a working day is URGENT too, however far the pick-up is (K8). One refused waits for the desk: its price, or a note.
  if (c.belowFloor && !c.marginApproved) {
    const stopsOrder = beforePickup && (!c.orderSentAt || !!c.orderChanges);
    if (c.marginRefusal) say("margin_refused", marginRefusedText(c.marginRefusal), stopsOrder && !!pickup, c.marginRefusal.at);
    else say("margin_below_floor", "Margin below the floor: needs a manager's approval", stopsOrder && (!!pickup || (!!c.marginAskedAt && since(c.marginAskedAt) >= MARGIN_URGENT_WORKING_DAYS)), iso(c.marginAskedAt));
  }
  if ((c.marginCzk ?? 0) < 0) say("margin_negative", "Negative margin");
  // One booked before the agreed day was asked (User Council Q13) has none; its edits pass without
  // it, so it is found here before its delivery day (mock council R24, X-4). After the pick-up the
  // day can no longer be given, so it is not asked for then.
  if (c.serviceLevel === "EXP_FIXED" && !c.promisedDate && beforePickup) say("fixed_day_missing", FIXED_DAY_MISSING);
  const pod = podSignal(c, clock);
  if (pod) out.push(pod);
  // Only when the check is known to be missing (null): a caller that passes no check says nothing of it.
  if (c.podReceivedAt && c.podCheckedAt === null) {
    const days = since(c.podReceivedAt);
    out.push({ kind: "pod_to_check", text: POD_TO_CHECK, urgent: days >= POD_CHECK_URGENT_WORKING_DAYS, since: iso(c.podReceivedAt), ...(days < POD_CHECK_ATTENTION_WORKING_DAYS ? { early: true as const } : {}) });
  }
  return out;
}
