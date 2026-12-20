import type { ConsignmentStatus, TruckingConsignmentFacts, TruckingIssue, TruckingIssueKind, TruckingShipmentFacts } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import { consignmentSignals, recordFacts, shownOnShipments, type SignalClock, type SignalConsignment, type SignalException, type SignalFacts, type SignalTrip } from "./consignmentSignals";
import { ltlLegsOf } from "./ltlView";
import type { ScreeningRead } from "./haulierScreening";
import { runsOf, screeningFactsOf, type RunTrip } from "./signalFacts";

// Shipments → Managers (Council Outlay 11, step 5, D29 / D30): Trucking's own judgement of what is
// wrong with a job's consignments, so the operations cockpit and Trucking never disagree. Pure: the
// service reads the rows and the holidays and hands them here. The judgement itself is the one rule
// the Consignments list reads too (lib/consignmentSignals): nothing is judged here.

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

type Consignment = SignalConsignment & Pick<TruckingConsignmentRecord, "id" | "ref" | "shipmentId" | "tripId" | "customerId">;
type Trip = SignalTrip & RunTrip & Pick<TruckingTripRecord, "id" | "haulierCustomerId" | "haulierName">;
type OpenException = SignalException & Pick<TruckingExceptionRecord, "consignmentId">;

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

/** The signals the trips are needed for: none is said when they were not read. */
const NEEDS_TRIP: ReadonlySet<TruckingIssueKind> = new Set(["no_haulier", "order_not_sent", "haulier_not_confirmed", "order_changed", "no_show", "not_picked_up", "late", "adr_stopped"]);

/**
 * What Trucking says of a consignment on Shipments → Managers: its signals of the kinds shown there.
 * `trip` / `exceptions` undefined = not read: their signals are not said.
 */
export function consignmentIssues(c: Consignment, trip: Trip | null | undefined, exceptions: readonly OpenException[] | undefined, clock: SignalClock, more: Pick<SignalFacts, "runs" | "redeliveryAt" | "adrStops" | "screening"> = {}): TruckingIssue[] {
  return (
    consignmentSignals({ ...recordFacts(c, trip ?? null), exceptions, ...more }, clock)
      // Which exception it is about is Trucking's own: Shipments is told the issue only.
      .map(({ exceptionId, ...signal }) => signal)
      .filter(shownOnShipments)
      .filter((s) => trip !== undefined || !NEEDS_TRIP.has(s.kind))
  );
}

/** What was read; a part left undefined was not (its issues are not said). */
export interface OperationsFactsInput {
  /** The asked jobs, in the order asked */
  shipmentIds: string[];
  /** The jobs' consignments (Ready to bill ones too: in play while an exception is open; cancelled ones: a job with no other is said so); undefined = not read */
  consignments: Consignment[] | undefined;
  /** The LTL legs and the trips (FTL and LTL) by id; undefined = not read */
  trips: { legs: TruckingLegRecord[]; tripOf: ReadonlyMap<string, Trip> } | undefined;
  /** The exceptions not closed of those consignments; undefined = not read */
  exceptions: OpenException[] | undefined;
  /** When the last redelivery of a consignment was recorded, the closed ones too */
  redeliveries?: ReadonlyMap<string, Date>;
  /** What stops the order of each dangerous load, by consignment; undefined = not read */
  adrStops?: ReadonlyMap<string, readonly string[]>;
  /** The sanctions screenings of the customers and hauliers asked before the pick-up, by company; undefined = not read */
  screenings?: ReadonlyMap<string, ScreeningRead>;
  /** Updates to the job waiting longer than the stale limit / failed, by job; undefined = not read */
  updates: ReadonlyMap<string, { waiting: number; failed: number }> | undefined;
  clock: SignalClock;
}

/**
 * The jobs Trucking has something on: a consignment still in play, only cancelled ones (D35), or an
 * update waiting too long or failed. A job with none is left out. Consignments by planned pick-up, then ref.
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
  // Jobs whose every consignment is cancelled, with their refs (D35).
  const cancelled = new Map<string, string[]>();
  for (const c of input.consignments ?? []) if (c.cancelledAt) cancelled.set(c.shipmentId, [...(cancelled.get(c.shipmentId) ?? []), c.ref]);
  for (const c of input.consignments ?? []) if (!c.cancelledAt) cancelled.delete(c.shipmentId);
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
    const cancelledRefs = (cancelled.get(shipmentId) ?? []).sort();
    if (!mine.length && !cancelledRefs.length && !(updates && (updates.waiting || updates.failed))) continue;
    out.push({
      shipmentId,
      consignments: mine.map((c): TruckingConsignmentFacts => {
        const trip = input.trips ? shownTrip(c, input.trips.legs, input.trips.tripOf) : undefined;
        return {
          id: c.id,
          ref: c.ref,
          status: STATUS_LABEL[c.status] ?? c.status,
          pickupDate: c.pickupDate,
          deliveryDate: c.promisedDate,
          issues: consignmentIssues(c, trip, input.exceptions ? (exceptionsOf.get(c.id) ?? []) : undefined, input.clock, {
            runs: input.trips ? runsOf(c, input.trips.legs, input.trips.tripOf) : [],
            redeliveryAt: input.redeliveries?.get(c.id),
            adrStops: input.adrStops?.get(c.id),
            screening: input.screenings && screeningFactsOf(c, trip ?? null, input.screenings),
          }),
        };
      }),
      cancelledRefs,
      updatesWaiting: updates ? updates.waiting : null,
      updatesFailed: updates ? updates.failed : null,
    });
  }
  return out;
}
