import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { workingDaysSince } from "../../../lib/workingDays";
import { consignmentIssues, inPlay, shownTrip, truckingShipmentFacts } from "../lib/operationsFacts";
import { type SignalClock } from "../lib/consignmentSignals";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import { DAMAGE_URGENT_WORKING_DAYS, EXCEPTION_ATTENTION_WORKING_DAYS, EXCEPTION_URGENT_WORKING_DAYS, POD_MISSING_URGENT_WORKING_DAYS } from "../lib/managersLimits";

// Shipments → Managers, step 5: Trucking's own judgement of a job's consignments - the haulier and
// pick-up rules of the Consignments list, the open delivery exceptions, POD missing in working days -
// and which consignments are still in play. Wed 18 Nov 2026; Tue 17 Nov is a Czech public holiday.

const TODAY = "2026-11-18";
/** 09:00 Prague (CET = UTC+1) */
const MORNING = new Date("2026-11-18T08:00:00Z");
const clock = (now = MORNING, holidays: string[] = []): SignalClock => ({ today: TODAY, now, holidays });
const hoursAgo = (h: number, from = MORNING) => new Date(from.getTime() - h * 3_600_000);

const consignment = (over: Partial<TruckingConsignmentRecord> = {}) =>
  ({
    id: "c1",
    ref: "TCZ2026000001",
    shipmentId: "s1",
    scope: "FTL",
    status: "BOOKED",
    pickupDate: TODAY,
    pickupTime: null,
    pickup: { windowFrom: null, windowTo: null },
    promisedDate: "2026-11-20",
    promisedTime: null,
    tripId: null,
    confirmedAt: null,
    deliveredAt: null,
    podReceivedAt: null,
    readyToBillAt: null,
    cancelledAt: null,
    createdAt: new Date("2026-11-10T09:00:00Z"),
    ...over,
  }) as TruckingConsignmentRecord;

const trip = (over: Partial<TruckingTripRecord> = {}) =>
  ({
    id: "t1",
    createdAt: new Date("2026-11-12T09:00:00Z"),
    orderSentAt: null,
    confirmedAt: null,
    rejectedAt: null,
    cancelledAt: null,
    orderChangedAt: null,
    orderChanges: [],
    ...over,
  }) as TruckingTripRecord;

const exception = (over: Partial<TruckingExceptionRecord> = {}) =>
  ({
    consignmentId: "c1",
    kind: "DAMAGE",
    failedReason: null,
    decision: "PENDING",
    description: "",
    waitingMinutes: null,
    createdAt: hoursAgo(1),
    decidedAt: null,
    closedAt: null,
    ...over,
  }) as TruckingExceptionRecord;

// The issues by family, as Shipments → Managers gets them of one consignment.
const haulierIssues = (c: TruckingConsignmentRecord, t: TruckingTripRecord | null | undefined, at: SignalClock) =>
  consignmentIssues(c, t, [], at).filter((i) => i.kind !== "pod_missing");
const exceptionIssues = (c: TruckingConsignmentRecord, exceptions: TruckingExceptionRecord[] | undefined, at: SignalClock) =>
  consignmentIssues(c, undefined, exceptions, at).filter((i) => i.kind !== "pod_missing");
const podIssue = (c: TruckingConsignmentRecord, at: SignalClock) => consignmentIssues(c, undefined, [], at)[0] ?? null;

describe("no haulier and the haulier not confirmed (the Consignments list's rules)", () => {
  it("says nothing when the trips were not read", () => {
    expect(haulierIssues(consignment(), undefined, clock())).toEqual([]);
  });

  it("BOOKED up to the next working day: no trip, urgent on the pick-up day or after it, nothing further out", () => {
    const at = (pickupDate: string) => haulierIssues(consignment({ pickupDate }), null, clock());
    expect(at("2026-11-19")).toEqual([{ kind: "no_haulier", text: "Pick-up on Thu 19.11. and no trip", urgent: false, since: "2026-11-10T09:00:00.000Z" }]);
    expect(at(TODAY)[0]).toMatchObject({ kind: "no_haulier", text: "Pick-up today and no trip", urgent: true });
    expect(at("2026-11-16")[0]).toMatchObject({ kind: "no_haulier", text: "Pick-up date passed and no trip", urgent: true });
    expect(at("2026-11-17")[0]!.text).toBe("Pick-up date passed and no trip");
    expect(at("2026-11-20")).toEqual([]);
  });

  it("PLANNED up to the next working day: the transport order is not sent, since the trip was made", () => {
    const t = trip();
    expect(haulierIssues(consignment({ status: "PLANNED", tripId: "t1", pickupDate: "2026-11-19" }), t, clock())).toEqual([
      { kind: "order_not_sent", text: "Pick-up on Thu 19.11. and the transport order is not sent", urgent: false, since: "2026-11-12T09:00:00.000Z" },
    ]);
    expect(haulierIssues(consignment({ status: "PLANNED", tripId: "t1", pickupDate: TODAY }), t, clock())[0]).toMatchObject({
      text: "Pick-up today and the transport order is not sent",
      urgent: true,
    });
    // A pick-up day already gone (User Council T6).
    expect(haulierIssues(consignment({ status: "PLANNED", tripId: "t1", pickupDate: "2026-10-13" }), t, clock())[0]).toMatchObject({
      text: "Pick-up date passed and the transport order is not sent",
      urgent: true,
    });
    expect(haulierIssues(consignment({ status: "PLANNED", tripId: "t1", pickupDate: "2026-11-20" }), t, clock())).toEqual([]);
  });

  it("ORDERED, not confirmed: pick-up today is urgent at any hour", () => {
    const t = trip({ orderSentAt: new Date("2026-11-16T10:00:00Z") });
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1" }), t, clock())).toEqual([
      { kind: "haulier_not_confirmed", text: "Ordered, not confirmed by the haulier — pick-up today", urgent: true, since: "2026-11-16T10:00:00.000Z" },
    ]);
  });

  it("ORDERED, not confirmed: the next working day's pick-up is URGENT from 14:00 Prague (Owl Council 4, K13); later days not at all", () => {
    const t = trip({ orderSentAt: new Date("2026-11-16T10:00:00Z") });
    const c = consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-19" });
    expect(haulierIssues(c, t, clock(new Date("2026-11-18T12:59:00Z")))).toEqual([]);
    expect(haulierIssues(c, t, clock(new Date("2026-11-18T13:00:00Z")))).toEqual([
      { kind: "haulier_not_confirmed", text: "Ordered, not confirmed by the haulier — pick-up on Thu 19.11.", urgent: true, since: "2026-11-16T10:00:00.000Z" },
    ]);
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-20" }), t, clock(new Date("2026-11-18T16:00:00Z")))).toEqual([]);
  });

  it("the next working day: on a Friday afternoon a Monday pick-up counts, and the weekend between", () => {
    // Fri 20 Nov 2026, 14:00 Prague.
    const friday = (holidays: string[] = []): SignalClock => ({ today: "2026-11-20", now: new Date("2026-11-20T13:00:00Z"), holidays });
    const t = trip({ orderSentAt: new Date("2026-11-19T10:00:00Z") });
    const far = { promisedDate: "2026-11-30" };
    const booked = (pickupDate: string, at = friday()) => haulierIssues(consignment({ pickupDate, ...far }), null, at);
    const ordered = (pickupDate: string, at = friday()) => haulierIssues(consignment({ status: "ORDERED", tripId: "t1", pickupDate, ...far }), t, at);
    // The day is named, as the Consignments list names it (Test Council S8-02: the old "within 24 h" is gone).
    expect(booked("2026-11-23")).toEqual([{ kind: "no_haulier", text: "Pick-up on Mon 23.11. and no trip", urgent: true, since: "2026-11-10T09:00:00.000Z" }]);
    expect(booked("2026-11-21")[0]).toMatchObject({ kind: "no_haulier", text: "Pick-up on Sat 21.11. and no trip", urgent: true });
    expect(booked("2026-11-24")).toEqual([]);
    expect(haulierIssues(consignment({ status: "PLANNED", tripId: "t1", pickupDate: "2026-11-23", ...far }), t, friday())[0]).toMatchObject({
      text: "Pick-up on Mon 23.11. and the transport order is not sent",
      urgent: true,
    });
    expect(ordered("2026-11-23")).toEqual([
      { kind: "haulier_not_confirmed", text: "Ordered, not confirmed by the haulier — pick-up on Mon 23.11.", urgent: true, since: "2026-11-19T10:00:00.000Z" },
    ]);
    expect(ordered("2026-11-21")[0]!.text).toBe("Ordered, not confirmed by the haulier — pick-up on Sat 21.11.");
    expect(ordered("2026-11-24")).toEqual([]);
    // Before 14:00 on the Friday, not yet.
    expect(ordered("2026-11-23", { today: "2026-11-20", now: new Date("2026-11-20T12:59:00Z"), holidays: [] })).toEqual([]);
    // A company holiday on the Monday: the next working day is the Tuesday.
    expect(booked("2026-11-24", friday(["2026-11-23"]))[0]).toMatchObject({ kind: "no_haulier", text: "Pick-up on Tue 24.11. and no trip" });
    expect(ordered("2026-11-24", friday(["2026-11-23"]))[0]!.text).toBe("Ordered, not confirmed by the haulier — pick-up on Tue 24.11.");
    // A public holiday: on Mon 16 Nov the next working day is Wed 18 (17 Nov).
    const monday: SignalClock = { today: "2026-11-16", now: new Date("2026-11-16T13:00:00Z"), holidays: [] };
    expect(haulierIssues(consignment({ pickupDate: "2026-11-18" }), null, monday)[0]).toMatchObject({ kind: "no_haulier", text: "Pick-up on Wed 18.11. and no trip", urgent: true });
    // Today and a passed day say so (User Council T6).
    expect(haulierIssues(consignment({ pickupDate: "2026-11-16" }), null, monday)[0]).toMatchObject({ text: "Pick-up today and no trip", urgent: true });
    expect(haulierIssues(consignment({ pickupDate: "2026-11-13" }), null, monday)[0]).toMatchObject({ text: "Pick-up date passed and no trip", urgent: true });
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-18" }), t, monday)[0]!.text).toBe("Ordered, not confirmed by the haulier — pick-up on Wed 18.11.");
  });

  it("an LTL consignment is confirmed with its trip: ORDERED with the trip confirmed is fine, and one not confirmed is its run's to chase", () => {
    const t = trip({ orderSentAt: hoursAgo(30), confirmedAt: hoursAgo(20) });
    expect(haulierIssues(consignment({ scope: "LTL", status: "ORDERED" }), t, clock())).toEqual([]);
    // Test Council S8-02: the cockpit chased a groupage booking the Consignments list does not.
    expect(haulierIssues(consignment({ scope: "LTL", status: "ORDERED" }), trip({ orderSentAt: hoursAgo(30) }), clock())).toEqual([]);
  });

  it("a rejected order: urgent whatever the pick-up day (D7); no longer once confirmed", () => {
    const rejected = trip({ orderSentAt: hoursAgo(30), rejectedAt: new Date("2026-11-17T15:00:00Z") });
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-24", promisedDate: "2026-11-26" }), rejected, clock())).toEqual([
      { kind: "haulier_not_confirmed", text: "The haulier rejected the transport order", urgent: true, since: "2026-11-17T15:00:00.000Z" },
    ]);
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1" }), rejected, clock())).toEqual([
      { kind: "haulier_not_confirmed", text: "The haulier rejected the transport order", urgent: true, since: "2026-11-17T15:00:00.000Z" },
    ]);
    const confirmedAfter = consignment({ status: "CONFIRMED", tripId: "t1", confirmedAt: hoursAgo(2) });
    expect(haulierIssues(confirmedAfter, rejected, clock())).toEqual([]);
  });

  it("the pick-up day passed (ORDERED or CONFIRMED): not picked up, urgent, since that day - and not also 'not confirmed'", () => {
    const t = trip({ orderSentAt: hoursAgo(60) });
    expect(haulierIssues(consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-16" }), t, clock())).toEqual([
      { kind: "not_picked_up", text: "Pick-up date passed and no pick-up stamped", urgent: true, since: "2026-11-16" },
    ]);
    expect(haulierIssues(consignment({ status: "CONFIRMED", tripId: "t1", confirmedAt: hoursAgo(50), pickupDate: "2026-11-16" }), t, clock())[0]).toMatchObject({ kind: "not_picked_up" });
    expect(haulierIssues(consignment({ status: "CONFIRMED", tripId: "t1", confirmedAt: hoursAgo(50) }), t, clock())).toEqual([]);
    expect(haulierIssues(consignment({ status: "PICKED_UP", tripId: "t1", pickupDate: "2026-11-16" }), t, clock())).toEqual([]);
  });
});

// Test Council S8-02: the cockpit kept an older copy of the road rules, so a manager saw a no-show
// and a missed Express hour a day after the desk, and never "changed after sending".
describe("the worklist's same-day rules reach Shipments → Managers (Test Council S8-02)", () => {
  const t = trip({ orderSentAt: hoursAgo(40), confirmedAt: hoursAgo(30) });
  const confirmed = (over: Partial<TruckingConsignmentRecord> = {}) => consignment({ status: "CONFIRMED", tripId: "t1", confirmedAt: hoursAgo(30), ...over });
  /** 13:00 Prague */
  const afternoon = clock(new Date("2026-11-18T12:00:00Z"));

  it("a no-show is said the same day: from the loading window's end, else the pick-up time and two hours, else 12:00", () => {
    const window = { ...consignment().pickup, windowFrom: "2026-11-18T08:00", windowTo: "2026-11-18T12:00" } as TruckingConsignmentRecord["pickup"];
    expect(haulierIssues(confirmed({ pickup: window }), t, afternoon)).toEqual([{ kind: "no_show", text: "No pick-up stamped by 12:00 today", urgent: true, since: TODAY }]);
    expect(haulierIssues(confirmed({ pickup: window }), t, clock(new Date("2026-11-18T10:59:00Z")))).toEqual([]);
    expect(haulierIssues(confirmed({ pickupTime: "10:30" }), t, afternoon)[0]!.text).toBe("No pick-up stamped by 12:30 today");
    expect(haulierIssues(confirmed(), t, clock(new Date("2026-11-18T10:59:00Z")))).toEqual([]);
    expect(haulierIssues(confirmed(), t, clock(new Date("2026-11-18T11:00:00Z")))[0]!.text).toBe("No pick-up stamped by 12:00 today");
    // Picked up: nothing.
    expect(haulierIssues(consignment({ status: "PICKED_UP", tripId: "t1", pickup: window }), t, afternoon)).toEqual([]);
  });

  it("an Express hour missed is late the same day; a promised day gone is late until delivered", () => {
    const express = consignment({ status: "PICKED_UP", tripId: "t1", pickupDate: "2026-11-16", promisedDate: TODAY, promisedTime: "10:00" });
    expect(haulierIssues(express, t, clock(new Date("2026-11-18T09:30:00Z")))).toEqual([
      { kind: "late", text: "Late: promised today by 10:00, not delivered", urgent: true, since: TODAY },
    ]);
    expect(haulierIssues(express, t, clock(new Date("2026-11-18T08:59:00Z")))).toEqual([]);
    const gone = consignment({ status: "PICKED_UP", tripId: "t1", pickupDate: "2026-11-12", promisedDate: "2026-11-16" });
    expect(haulierIssues(gone, t, clock())[0]).toMatchObject({ kind: "late", text: "Late: promised Mon 16.11., not delivered", urgent: true });
    expect(haulierIssues({ ...gone, deliveredAt: hoursAgo(3) }, t, clock())).toEqual([]);
  });

  it("an order changed after it was sent is said until it is sent again, before the pick-up only", () => {
    const changed = trip({ orderSentAt: hoursAgo(40), orderChangedAt: hoursAgo(2), orderChanges: ["pick-up date", "load"] });
    const c = consignment({ status: "ORDERED", tripId: "t1", pickupDate: "2026-11-24", promisedDate: "2026-11-26" });
    expect(haulierIssues(c, changed, clock())).toEqual([
      {
        kind: "order_changed",
        text: "Changed after the transport order was sent (pick-up date, load): record it as sent again — the haulier confirms it again",
        urgent: false,
        since: hoursAgo(2).toISOString(),
      },
    ]);
    expect(haulierIssues({ ...c, status: "PICKED_UP" }, changed, clock())).toEqual([]);
  });
});

describe("the trip a consignment is judged on", () => {
  const leg = (over: Partial<TruckingLegRecord>) => ({ consignmentId: "c1", kind: "PICKUP", seq: 1, status: "OPEN", tripId: null, ...over }) as TruckingLegRecord;
  it("FTL its trip; LTL the trip of its first planned leg; a cancelled trip is none", () => {
    const a = trip({ id: "a" });
    const b = trip({ id: "b" });
    const gone = trip({ id: "g", cancelledAt: new Date() });
    const trips = new Map([a, b, gone].map((t) => [t.id, t]));
    expect(shownTrip(consignment({ tripId: "a" }), [], trips)).toBe(a);
    expect(shownTrip(consignment({ tripId: "g" }), [], trips)).toBeNull();
    expect(shownTrip(consignment({ tripId: null }), [], trips)).toBeNull();
    const legs = [leg({ seq: 1, status: "DONE", tripId: "a" }), leg({ seq: 2, kind: "LINEHAUL", status: "PLANNED", tripId: "b" }), leg({ consignmentId: "other", status: "PLANNED", tripId: "a" })];
    expect(shownTrip(consignment({ scope: "LTL" }), legs, trips)).toBe(b);
    expect(shownTrip(consignment({ scope: "LTL" }), [leg({ status: "OPEN" })], trips)).toBeNull();
  });
});

describe("delivery exceptions not closed", () => {
  it("says nothing when the exceptions were not read", () => {
    expect(exceptionIssues(consignment(), undefined, clock())).toEqual([]);
  });

  it("a failed delivery not yet delivered again is urgent the same day, with its reason", () => {
    expect(exceptionIssues(consignment(), [exception({ kind: "FAILED_DELIVERY", failedReason: "ABSENT", createdAt: hoursAgo(1) })], clock())).toEqual([
      { kind: "failed_delivery", text: "Failed delivery: Nobody there", urgent: true, since: hoursAgo(1).toISOString() },
    ]);
    expect(exceptionIssues(consignment(), [exception({ kind: "FAILED_DELIVERY", failedReason: "REFUSED_DAMAGED" })], clock())[0]!.text).toBe("Failed delivery: Refused — damaged");
  });

  it("a failed delivery decided stays urgent until the goods have a next step, then attention until delivered or closed (Owl Council 4, K15)", () => {
    const decided = exception({ kind: "FAILED_DELIVERY", failedReason: "ABSENT", decision: "CHARGE_CUSTOMER", createdAt: hoursAgo(5), decidedAt: hoursAgo(2) });
    expect(exceptionIssues(consignment(), [decided], clock())).toEqual([
      { kind: "failed_delivery", text: "Failed delivery: Nobody there — decided, but no redelivery or return arranged", urgent: true, since: hoursAgo(5).toISOString() },
    ]);
    expect(consignmentIssues(consignment(), null, [decided], clock(), { redeliveryAt: hoursAgo(1) }).filter((i) => i.kind === "failed_delivery")).toEqual([
      { kind: "failed_delivery", text: "Failed delivery: Nobody there — decided, not delivered yet", urgent: false, since: hoursAgo(5).toISOString() },
    ]);
    // Delivered since: a decided exception not closed, 1 working day after the decision.
    expect(exceptionIssues(consignment({ deliveredAt: hoursAgo(1) }), [decided], clock())).toEqual([]);
    expect(exceptionIssues(consignment({ deliveredAt: hoursAgo(1) }), [{ ...decided, decidedAt: hoursAgo(50) }], clock())[0]).toMatchObject({
      kind: "exception_open",
      text: "Failed delivery: decided, not closed",
      urgent: false,
    });
    expect(exceptionIssues(consignment(), [{ ...decided, closedAt: hoursAgo(1) }], clock())).toEqual([]);
  });

  it("a failed delivery delivered since is an exception to decide like any other; a refusal is fresh damage's rule", () => {
    const delivered = consignment({ deliveredAt: hoursAgo(1) });
    const failed = (over: Partial<TruckingExceptionRecord>) => exceptionIssues(delivered, [exception({ kind: "FAILED_DELIVERY", failedReason: "ABSENT", ...over })], clock());
    expect(failed({ createdAt: hoursAgo(2) })).toEqual([]);
    expect(failed({ createdAt: new Date("2026-11-16T12:00:00Z") })).toEqual([
      { kind: "exception_open", text: "Failed delivery: not decided", urgent: false, since: "2026-11-16T12:00:00.000Z" },
    ]);
    expect(failed({ createdAt: hoursAgo(2), failedReason: "REFUSED" })).toMatchObject([{ kind: "exception_open", urgent: false }]);
    expect(failed({ createdAt: new Date("2026-11-16T12:00:00Z"), failedReason: "REFUSED_DAMAGED" })).toMatchObject([{ urgent: true }]);
  });

  // Wed 18 Nov; Tue 17 Nov is a public holiday, so Mon 16 Nov is 1 working day ago and Fri 13 Nov 2.
  const on = (ymd: string) => new Date(`${ymd}T12:00:00Z`);

  it("not decided: attention after 1 working day, urgent after 2, in Trucking's line text (D8)", () => {
    expect([EXCEPTION_ATTENTION_WORKING_DAYS, EXCEPTION_URGENT_WORKING_DAYS]).toEqual([1, 2]);
    const at = (createdAt: Date, over: Partial<TruckingExceptionRecord> = {}, when = clock()) => exceptionIssues(consignment(), [exception({ kind: "OVERAGE", createdAt, ...over })], when);
    expect(at(hoursAgo(1))).toEqual([]);
    // 45 hours ago, over the holiday: one working day.
    expect(at(on("2026-11-16"))).toEqual([{ kind: "exception_open", text: "Overage: not decided", urgent: false, since: "2026-11-16T12:00:00.000Z" }]);
    expect(at(on("2026-11-13"))[0]!.urgent).toBe(true);
    // The company's own day off does not count.
    expect(at(on("2026-11-13"), {}, clock(MORNING, ["2026-11-16"]))[0]!.urgent).toBe(false);
    expect(at(on("2026-11-16"), { kind: "WAITING_TIME", waitingMinutes: 45 })[0]!.text).toBe("Waiting time 45 min: not decided");
    expect(at(on("2026-11-16"), { kind: "OTHER", description: "Pallet left at the gate" })[0]!.text).toBe("Pallet left at the gate: not decided");
  });

  it("one recorded on a Friday evening is not chased over the weekend", () => {
    const friday = exception({ kind: "OVERAGE", createdAt: new Date("2026-11-20T17:00:00Z") });
    const at = (today: string) => exceptionIssues(consignment({ pickupDate: "2026-11-30", promisedDate: null }), [friday], { today, now: new Date(`${today}T08:00:00Z`), holidays: [] });
    expect(at("2026-11-21")).toEqual([]);
    expect(at("2026-11-22")).toEqual([]);
    expect(at("2026-11-23")).toMatchObject([{ urgent: false }]);
    expect(at("2026-11-24")).toMatchObject([{ urgent: true }]);
  });

  it("damage and a shortage: attention at once, urgent after 1 working day (D8)", () => {
    expect(DAMAGE_URGENT_WORKING_DAYS).toBe(1);
    for (const kind of ["DAMAGE", "SHORTAGE"] as const) {
      expect(exceptionIssues(consignment(), [exception({ kind, createdAt: hoursAgo(1) })], clock())).toMatchObject([{ kind: "exception_open", urgent: false }]);
      expect(exceptionIssues(consignment(), [exception({ kind, createdAt: on("2026-11-16") })], clock())).toMatchObject([{ urgent: true }]);
    }
  });

  it("decided and not closed: attention 1 working day after the decision, never urgent; a closed one says nothing", () => {
    const decided = (decidedAt: Date) => exception({ decision: "ABSORB", createdAt: hoursAgo(200), decidedAt });
    expect(exceptionIssues(consignment(), [decided(hoursAgo(2))], clock())).toEqual([]);
    expect(exceptionIssues(consignment(), [decided(on("2026-11-12"))], clock())).toEqual([
      { kind: "exception_open", text: "Damage: decided, not closed", urgent: false, since: "2026-11-12T12:00:00.000Z" },
    ]);
    expect(exceptionIssues(consignment(), [exception({ createdAt: hoursAgo(100), decision: "ABSORB", decidedAt: hoursAgo(90), closedAt: hoursAgo(80) })], clock())).toEqual([]);
  });
});

describe("POD missing in working days (Trucking's podMissing)", () => {
  const delivered = (at: string) => consignment({ status: "DELIVERED", deliveredAt: new Date(at) });

  it("more than 2 working days after the delivery day, holidays skipped; nothing without a delivery or with the POD", () => {
    expect(podIssue(consignment(), clock())).toBeNull();
    // Fri 13 Nov: Mon 16 and Wed 18 (17 Nov a holiday) are 2 → not yet.
    expect(podIssue(delivered("2026-11-13T10:00:00Z"), clock())).toBeNull();
    // Thu 12 Nov: Fri 13, Mon 16, Wed 18 → 3.
    expect(podIssue(delivered("2026-11-12T10:00:00Z"), clock())).toEqual({
      kind: "pod_missing",
      text: "Delivered 3 working days ago — POD missing",
      urgent: false,
      since: "2026-11-12T10:00:00.000Z",
    });
    expect(podIssue({ ...delivered("2026-11-12T10:00:00Z"), podReceivedAt: new Date() }, clock())).toBeNull();
  });

  it("counts the delivery day in Prague", () => {
    // 23:30 Prague on Thu 12 Nov is still the 12th; 00:30 Prague on the 13th is the 13th.
    expect(podIssue(delivered("2026-11-12T22:30:00Z"), clock())).not.toBeNull();
    expect(podIssue(delivered("2026-11-12T23:30:00Z"), clock())).toBeNull();
  });

  it("counts the company's own holidays too", () => {
    expect(podIssue(delivered("2026-11-12T10:00:00Z"), clock(MORNING, ["2026-11-16"]))).toBeNull();
    expect(workingDaysSince("2026-11-12", TODAY, ["2026-11-16"])).toBe(2);
    // A company holiday on a weekend or a public holiday is not taken off twice.
    expect(workingDaysSince("2026-11-12", TODAY, ["2026-11-15", "2026-11-17"])).toBe(3);
  });

  it("urgent once 5 working days have passed", () => {
    expect(POD_MISSING_URGENT_WORKING_DAYS).toBe(5);
    // Wed 11 Nov: 12, 13, 16, 18 → 4; Tue 10 Nov: 11, 12, 13, 16, 18 → 5.
    expect(podIssue(delivered("2026-11-11T10:00:00Z"), clock())).toMatchObject({ urgent: false, text: "Delivered 4 working days ago — POD missing" });
    expect(podIssue(delivered("2026-11-10T10:00:00Z"), clock())).toMatchObject({ urgent: true, text: "Delivered 5 working days ago — POD missing" });
  });
});

describe("still in play", () => {
  it("not cancelled; without the POD, or (with it, or Ready to bill) with an exception not closed", () => {
    expect(inPlay(consignment(), [])).toBe(true);
    expect(inPlay(consignment({ cancelledAt: new Date() }), [])).toBe(false);
    // Ready to bill: in play only while a delivery exception is open, as the Trucking worklist keeps it (T13).
    expect(inPlay(consignment({ podReceivedAt: new Date(), readyToBillAt: new Date() }), [{}])).toBe(true);
    expect(inPlay(consignment({ podReceivedAt: new Date(), readyToBillAt: new Date() }), [])).toBe(false);
    expect(inPlay(consignment({ readyToBillAt: new Date() }), [])).toBe(false);
    expect(inPlay(consignment({ podReceivedAt: new Date(), readyToBillAt: new Date() }), undefined)).toBe(false);
    expect(inPlay(consignment({ podReceivedAt: new Date(), readyToBillAt: new Date(), cancelledAt: new Date() }), [{}])).toBe(false);
    expect(inPlay(consignment({ podReceivedAt: new Date() }), [])).toBe(false);
    expect(inPlay(consignment({ podReceivedAt: new Date() }), [{}])).toBe(true);
    // The exceptions not read: one with its POD is left out, one without stays.
    expect(inPlay(consignment({ podReceivedAt: new Date() }), undefined)).toBe(false);
    expect(inPlay(consignment(), undefined)).toBe(true);
  });
});

describe("the jobs' facts", () => {
  const base = {
    shipmentIds: ["s1", "s2", "s3"],
    trips: { legs: [], tripOf: new Map() },
    exceptions: [] as TruckingExceptionRecord[],
    updates: new Map([["s3", { waiting: 2, failed: 1 }]]),
    clock: clock(),
  };

  it("in the order asked; consignments by pick-up then ref with the status as Trucking shows it; a job with nothing is left out", () => {
    const facts = truckingShipmentFacts({
      ...base,
      consignments: [
        consignment({ id: "b", ref: "TCZ2026000009", shipmentId: "s1", pickupDate: "2026-11-25" }),
        consignment({ id: "a", ref: "TCZ2026000005", shipmentId: "s1", status: "PICKED_UP", pickupDate: "2026-11-17" }),
        consignment({ id: "done", shipmentId: "s2", status: "POD_RECEIVED", podReceivedAt: new Date() }),
      ],
    });
    expect(facts.map((f) => f.shipmentId)).toEqual(["s1", "s3"]);
    expect(facts[0]).toEqual({
      shipmentId: "s1",
      consignments: [
        { id: "a", ref: "TCZ2026000005", status: "Picked up", pickupDate: "2026-11-17", deliveryDate: "2026-11-20", issues: [] },
        { id: "b", ref: "TCZ2026000009", status: "Booked", pickupDate: "2026-11-25", deliveryDate: "2026-11-20", issues: [] },
      ],
      cancelledRefs: [],
      updatesWaiting: 0,
      updatesFailed: 0,
    });
    expect(facts[1]).toEqual({ shipmentId: "s3", consignments: [], cancelledRefs: [], updatesWaiting: 2, updatesFailed: 1 });
  });

  it("a part not read gives none of its issues or figures", () => {
    const c = consignment({ shipmentId: "s1", status: "DELIVERED", deliveredAt: new Date("2026-11-10T10:00:00Z") });
    const facts = truckingShipmentFacts({ ...base, consignments: [c], trips: undefined, exceptions: undefined, updates: undefined });
    expect(facts).toEqual([
      {
        shipmentId: "s1",
        consignments: [expect.objectContaining({ status: "Delivered", issues: [expect.objectContaining({ kind: "pod_missing", urgent: true })] })],
        cancelledRefs: [],
        updatesWaiting: null,
        updatesFailed: null,
      },
    ]);
    // Nothing read: nothing to say.
    expect(truckingShipmentFacts({ ...base, consignments: undefined, updates: undefined })).toEqual([]);
  });

  it("an open exception keeps a consignment with its POD in play and is said", () => {
    const c = consignment({ shipmentId: "s2", status: "POD_RECEIVED", deliveredAt: hoursAgo(80), podReceivedAt: hoursAgo(70) });
    const facts = truckingShipmentFacts({ ...base, consignments: [c], exceptions: [exception({ createdAt: hoursAgo(60) })] });
    expect(facts[0]).toMatchObject({ shipmentId: "s2", consignments: [{ status: "POD received", issues: [{ kind: "exception_open", text: "Damage: not decided", urgent: true }] }] });
  });

  it("a job whose consignments are all cancelled names them; one with another, or done, does not (D35)", () => {
    const gone = (ref: string, shipmentId: string) => consignment({ id: ref, ref, shipmentId, status: "CANCELLED", cancelledAt: hoursAgo(5) });
    const facts = truckingShipmentFacts({
      ...base,
      updates: new Map(),
      consignments: [gone("TCZ2", "s1"), gone("TCZ1", "s1"), gone("TCZ3", "s2"), consignment({ id: "new", shipmentId: "s2" }), gone("TCZ4", "s3"), consignment({ id: "done", shipmentId: "s3", status: "READY_TO_BILL", deliveredAt: hoursAgo(80), podReceivedAt: hoursAgo(70), readyToBillAt: hoursAgo(60) })],
    });
    expect(facts.map((f) => [f.shipmentId, f.cancelledRefs, f.consignments.length])).toEqual([
      ["s1", ["TCZ1", "TCZ2"], 0],
      ["s2", [], 1],
    ]);
  });
});
