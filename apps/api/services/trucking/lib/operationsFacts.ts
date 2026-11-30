import { businessDay, businessMinutes } from "../../../lib/businessDate";
import { chaseNotConfirmed, clockText, isLate, isWorkingDay, noShowFrom, pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import { isCzechHoliday, isWeekend, nextWorkingDay, workingDaysAfter } from "../../../lib/workingDays";
import type { ConsignmentStatus, TruckingConsignmentFacts, TruckingIssue, TruckingShipmentFacts } from "../interfaces/interfaces";
import type { FailedReason } from "../interfaces/avizace.interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import { exceptionLineText, podMissing } from "./avizaceRules";
import { BEFORE_PICKUP, NOT_CONFIRMED, sendAgainText } from "./consignmentRules";
import { ltlLegsOf } from "./ltlView";

// Shipments → Managers (Council Outlay 11, step 5, D29 / D30): Trucking's own judgement of what is
// wrong with a job's consignments, so the operations cockpit and Trucking never disagree. Pure: the
// service reads the rows and the holidays and hands them here.
//
// Trucking's own rules are reused where it has one:
//  - the road worklist's day rules (apps/api/lib/roadWork.ts) with the words of the Consignments
//    list's Needs attention (lib/consignmentRules.ts attentionReasons): no trip, order not sent,
//    rejected, changed after sending, not confirmed, the same-day no-show, late. Test Council S8-02:
//    this file kept an older copy of them (its own 14:00, "within 24 h", no no-show, no late, no
//    "changed after sending"), so a manager's cockpit learned of a no-show a day after the desk did;
//  - lib/avizaceRules.ts podMissing: delivered more than 2 working days ago, the company's holidays
//    counted (the Consignments tab's "POD missing" chip);
//  - an exception not closed keeps the consignment from Ready to bill (schemas/avizace.schema.ts).
// Where Trucking has no number of its own, the step 2 contract's are used (the constants below).

/** An exception not decided: needs attention this many hours after it was recorded… */
export const EXCEPTION_ATTENTION_HOURS = 24;
/** …and is URGENT from this many. A decided one not closed needs attention after the same 24 h from the decision, never urgent. */
export const EXCEPTION_URGENT_HOURS = 48;
/** POD missing turns URGENT this many working days after the delivery (it holds the job's Billing). */
export const POD_MISSING_URGENT_WORKING_DAYS = 5;

/** The status as the Trucking pages show it (apps/web/src/app/trucking/_lib/consignments.ts CONSIGNMENT_STATUS_CHIP). */
export const STATUS_LABEL: Record<ConsignmentStatus, string> = {
  BOOKED: "Booked",
  PLANNED: "Planned",
  ORDERED: "Ordered",
  CONFIRMED: "Confirmed",
  PICKED_UP: "Picked up",
  AT_HUB: "At our warehouse",
  ON_LINEHAUL: "On line haul",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  POD_RECEIVED: "POD received",
  READY_TO_BILL: "Ready to bill",
  CANCELLED: "Cancelled",
};

/** A failed delivery's reason as the Trucking pages show it (apps/web/src/app/trucking/_lib/exceptions.ts). */
export const FAILED_REASON_LABEL: Record<FailedReason, string> = {
  CLOSED: "Closed",
  ABSENT: "Nobody there",
  REFUSED: "Refused",
  WRONG_ADDRESS: "Wrong address",
  REFUSED_DAMAGED: "Refused — damaged",
  NO_AVIZACE: "No delivery notice",
  OTHER: "Other",
};

/** The day and the moment the rules judge by, and the company's own holidays (beyond the statutory ones). */
export interface IssueClock {
  /** Prague day, YYYY-MM-DD */
  today: string;
  now: Date;
  holidays: readonly string[];
}

const HOUR_MS = 3_600_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
type Consignment = Pick<
  TruckingConsignmentRecord,
  | "id"
  | "ref"
  | "shipmentId"
  | "scope"
  | "status"
  | "pickupDate"
  | "pickupTime"
  | "pickup"
  | "promisedDate"
  | "promisedTime"
  | "tripId"
  | "confirmedAt"
  | "deliveredAt"
  | "podReceivedAt"
  | "readyToBillAt"
  | "cancelledAt"
  | "createdAt"
>;
type Trip = Pick<TruckingTripRecord, "id" | "createdAt" | "orderSentAt" | "confirmedAt" | "rejectedAt" | "cancelledAt" | "orderChangedAt" | "orderChanges">;
type OpenException = Pick<TruckingExceptionRecord, "consignmentId" | "kind" | "failedReason" | "decision" | "description" | "waitingMinutes" | "createdAt" | "decidedAt" | "closedAt">;

/**
 * Still in play: not cancelled, and either without its POD or with a delivery exception not closed
 * (that holds Billing). A Ready to bill one only with an exception not closed, as the Trucking
 * worklist keeps it. `openExceptions` undefined = not read: a consignment with its POD, or Ready to
 * bill, is then left out (nothing known keeps it in play).
 */
export function inPlay(c: Pick<Consignment, "cancelledAt" | "readyToBillAt" | "podReceivedAt">, openExceptions: readonly unknown[] | undefined): boolean {
  if (c.cancelledAt) return false;
  if (!c.podReceivedAt && !c.readyToBillAt) return true;
  return !!openExceptions?.length;
}

/**
 * The trip the consignment's haulier is judged on, as the Consignments list shows it: FTL its trip,
 * LTL the trip of its first planned leg (consignment.service.ts currentTrip). A cancelled trip is none.
 */
export function shownTrip<T extends Trip>(c: Pick<Consignment, "id" | "scope" | "tripId">, legs: TruckingLegRecord[], tripOf: ReadonlyMap<string, T>): T | null {
  let trip: T | null = null;
  if (c.scope === "LTL") {
    const leg = ltlLegsOf(c.id, legs).find((l) => l.status === "PLANNED" && l.tripId);
    trip = leg?.tripId ? (tripOf.get(leg.tripId) ?? null) : null;
  } else if (c.tripId) {
    trip = tripOf.get(c.tripId) ?? null;
  }
  return trip && !trip.cancelledAt ? trip : null;
}

/**
 * No haulier, haulier not confirmed, not picked up, late - the Consignments list's Needs attention
 * rules, word for word (attentionReasons; Test Council S8-02). `trip` undefined = the trips were not
 * read: none of these is said (an LTL consignment's confirmation is its trip's).
 *  - BOOKED, pick-up by the next working day (a Friday sees Monday): "Pick-up today / on Mon 23.11. /
 *    date passed and no trip" (no_haulier)
 *  - PLANNED, the same days: "… and the transport order is not sent" (haulier_not_confirmed)
 *  - the trip's order rejected and nothing confirmed: "The haulier rejected the transport order"
 *  - the order changed after it was sent, before the pick-up: "Changed after the transport order was
 *    sent (…): record it as sent again…" (order_changed)
 *  - ORDERED and not confirmed (FTL): on the pick-up day at once, for the next working day from 14:00
 *    Prague: "Ordered, not confirmed by the haulier — pick-up today / on Mon 23.11."
 *  - ORDERED / CONFIRMED on the pick-up day, past the loading window's end (else the pick-up time
 *    and two hours, else 16:00): "No pick-up stamped by 12:00 today" (no_show)
 *  - ORDERED / CONFIRMED and the pick-up day passed: "Pick-up date passed and no pick-up stamped" (not_picked_up)
 *  - the promised day passed, or today's Express hour, and not delivered: "Late: promised …" (late)
 * URGENT when the pick-up day is today or passed; a no-show, a missed pick-up and a late delivery always.
 */
export function haulierIssues(c: Consignment, trip: Trip | null | undefined, clock: IssueClock): TruckingIssue[] {
  if (trip === undefined) return [];
  const { today } = clock;
  const day: RoadDay = { today, nextWorkingDay: nextWorkingDay(today, clock.holidays), minutes: businessMinutes(clock.now), workingDay: isWorkingDay(today, clock.holidays) };
  const pickup = pickupWhen(c.pickupDate, day);
  const due = pickup === "passed" || pickup === "today";
  const when = pickup === "passed" ? "date passed" : pickup === "today" ? "today" : `on ${weekdayDate(c.pickupDate)}`;
  const out: TruckingIssue[] = [];
  if (c.status === "BOOKED" && pickup) out.push({ kind: "no_haulier", text: `Pick-up ${when} and no trip`, urgent: due, since: iso(c.createdAt) });
  if (c.status === "PLANNED" && pickup) {
    out.push({ kind: "haulier_not_confirmed", text: `Pick-up ${when} and the transport order is not sent`, urgent: due, since: iso(trip?.createdAt) });
  }
  const confirmed = c.confirmedAt ?? trip?.confirmedAt ?? null;
  const rejected = !!trip?.rejectedAt && !confirmed;
  if (rejected) out.push({ kind: "haulier_not_confirmed", text: "The haulier rejected the transport order", urgent: due, since: iso(trip?.rejectedAt) });
  if (trip?.orderChangedAt && BEFORE_PICKUP.includes(c.status)) {
    out.push({ kind: "order_changed", text: sendAgainText(trip.orderChanges ?? []), urgent: due, since: iso(trip.orderChangedAt) });
  }
  // A groupage booking is not chased as "not confirmed" (its run is; the Consignments list says the same).
  if (c.status === "ORDERED" && !rejected && !confirmed && c.scope !== "LTL") {
    const chase = chaseNotConfirmed(c.pickupDate, day);
    if (chase) {
      const on = chase === "urgent" ? "today" : `on ${weekdayDate(c.pickupDate)}`;
      out.push({ kind: "haulier_not_confirmed", text: `${NOT_CONFIRMED} — pick-up ${on}`, urgent: chase === "urgent", since: iso(trip?.orderSentAt) });
    }
  }
  if (c.status === "ORDERED" || c.status === "CONFIRMED") {
    if (c.pickupDate === today) {
      const by = noShowFrom(c.pickup?.windowTo ?? null, c.pickupTime, c.pickupDate);
      if (day.minutes >= by) out.push({ kind: "no_show", text: `No pick-up stamped by ${clockText(by)} today`, urgent: true, since: c.pickupDate });
    } else if (c.pickupDate < today) {
      out.push({ kind: "not_picked_up", text: "Pick-up date passed and no pick-up stamped", urgent: true, since: c.pickupDate });
    }
  }
  const promisedTime = c.promisedTime ?? null;
  if (isLate(c.promisedDate, !!c.deliveredAt, today, promisedTime, day.minutes)) {
    const promised = c.promisedDate === today ? `today by ${promisedTime}` : `${weekdayDate(c.promisedDate!)}${promisedTime ? ` by ${promisedTime}` : ""}`;
    out.push({ kind: "late", text: `Late: promised ${promised}, not delivered`, urgent: true, since: c.promisedDate });
  }
  return out;
}

/**
 * The delivery exceptions not closed. `exceptions` undefined = not read: none said.
 *  - a failed delivery while the consignment is not delivered: not decided → URGENT the same day;
 *    decided (a redelivery planned, a charge) → attention until it is delivered or closed (failed_delivery)
 *  - any other (a failed delivery after a later delivery included): not decided → attention from
 *    24 h after it was recorded, URGENT from 48 h; decided and not closed → attention 24 h after the
 *    decision, never urgent (exception_open)
 */
export function exceptionIssues(c: Pick<Consignment, "deliveredAt">, exceptions: readonly OpenException[] | undefined, clock: IssueClock): TruckingIssue[] {
  if (!exceptions) return [];
  const out: TruckingIssue[] = [];
  for (const e of exceptions) {
    if (e.closedAt) continue;
    if (e.kind === "FAILED_DELIVERY" && !c.deliveredAt) {
      const reason = e.failedReason ? FAILED_REASON_LABEL[e.failedReason] : null;
      const decided = e.decision !== "PENDING";
      const text = `${reason ? `Failed delivery: ${reason}` : "Failed delivery"}${decided ? " — decided, not delivered yet" : ""}`;
      out.push({ kind: "failed_delivery", text, urgent: !decided, since: iso(e.createdAt) });
      continue;
    }
    const decided = e.decision !== "PENDING";
    const from = decided ? (e.decidedAt ?? e.createdAt) : e.createdAt;
    const hours = (clock.now.getTime() - from.getTime()) / HOUR_MS;
    if (hours < EXCEPTION_ATTENTION_HOURS) continue;
    out.push({
      kind: "exception_open",
      text: `${exceptionLineText(e)}: ${decided ? "decided, not closed" : "not decided"}`,
      urgent: !decided && hours >= EXCEPTION_URGENT_HOURS,
      since: iso(from),
    });
  }
  return out;
}

/** Working days after `from` up to and including `to`, the company's own holidays left out too. */
export function workingDaysSince(from: string, to: string, holidays: readonly string[]): number {
  const extra = new Set(holidays.filter((h) => h > from && h <= to && !isWeekend(h) && !isCzechHoliday(h)));
  return Math.max(0, workingDaysAfter(from, to) - extra.size);
}

/**
 * POD missing (Trucking's podMissing: delivered more than 2 working days ago, the company's holidays
 * counted), in the Consignments tab's words: "Delivered 3 working days ago — POD missing". URGENT once
 * 5 working days have passed since the delivery day (as the cockpit's own timeline rule counts "at 5").
 */
export function podIssue(c: Pick<Consignment, "deliveredAt" | "podReceivedAt" | "cancelledAt">, clock: IssueClock): TruckingIssue | null {
  if (!c.deliveredAt || !podMissing(c, clock.today, clock.holidays)) return null;
  const day = businessDay(c.deliveredAt);
  const days = workingDaysSince(day, clock.today, clock.holidays);
  return {
    kind: "pod_missing",
    text: `Delivered ${days} working day${days === 1 ? "" : "s"} ago — POD missing`,
    urgent: days >= POD_MISSING_URGENT_WORKING_DAYS,
    since: iso(c.deliveredAt),
  };
}

/** What was read; a part left undefined was not (its issues are not said). */
export interface OperationsFactsInput {
  /** The asked jobs, in the order asked */
  shipmentIds: string[];
  /** The jobs' consignments not cancelled (Ready to bill ones too: in play while an exception is open); undefined = not read */
  consignments: Consignment[] | undefined;
  /** The LTL legs and the trips (FTL and LTL) by id; undefined = not read */
  trips: { legs: TruckingLegRecord[]; tripOf: ReadonlyMap<string, Trip> } | undefined;
  /** The exceptions not closed of those consignments; undefined = not read */
  exceptions: OpenException[] | undefined;
  /** Updates to the job waiting longer than the stale limit / failed, by job; undefined = not read */
  updates: ReadonlyMap<string, { waiting: number; failed: number }> | undefined;
  clock: IssueClock;
}

/** One consignment's facts, issues in the order: haulier, exceptions, POD. */
export function consignmentFacts(c: Consignment, trip: Trip | null | undefined, exceptions: OpenException[] | undefined, clock: IssueClock): TruckingConsignmentFacts {
  const pod = podIssue(c, clock);
  return {
    id: c.id,
    ref: c.ref,
    status: STATUS_LABEL[c.status] ?? c.status,
    pickupDate: c.pickupDate,
    deliveryDate: c.promisedDate,
    issues: [...haulierIssues(c, trip, clock), ...exceptionIssues(c, exceptions, clock), ...(pod ? [pod] : [])],
  };
}

/**
 * The jobs Trucking has something on: a consignment still in play, or an update waiting too long or
 * failed. A job with neither is left out. Consignments by planned pick-up, then ref.
 */
export function truckingShipmentFacts(input: OperationsFactsInput): TruckingShipmentFacts[] {
  const exceptionsOf = new Map<string, OpenException[]>();
  for (const e of input.exceptions ?? []) {
    if (e.closedAt) continue;
    const list = exceptionsOf.get(e.consignmentId) ?? [];
    list.push(e);
    exceptionsOf.set(e.consignmentId, list);
  }
  const byJob = new Map<string, Consignment[]>();
  for (const c of input.consignments ?? []) {
    const mine = input.exceptions ? (exceptionsOf.get(c.id) ?? []) : undefined;
    if (!inPlay(c, mine)) continue;
    const list = byJob.get(c.shipmentId) ?? [];
    list.push(c);
    byJob.set(c.shipmentId, list);
  }
  const out: TruckingShipmentFacts[] = [];
  for (const shipmentId of input.shipmentIds) {
    const mine = (byJob.get(shipmentId) ?? []).sort((a, b) => a.pickupDate.localeCompare(b.pickupDate) || a.ref.localeCompare(b.ref));
    const updates = input.updates ? (input.updates.get(shipmentId) ?? { waiting: 0, failed: 0 }) : null;
    if (!mine.length && !(updates && (updates.waiting || updates.failed))) continue;
    out.push({
      shipmentId,
      consignments: mine.map((c) =>
        consignmentFacts(
          c,
          input.trips ? shownTrip(c, input.trips.legs, input.trips.tripOf) : undefined,
          input.exceptions ? (exceptionsOf.get(c.id) ?? []) : undefined,
          input.clock,
        ),
      ),
      updatesWaiting: updates ? updates.waiting : null,
      updatesFailed: updates ? updates.failed : null,
    });
  }
  return out;
}
