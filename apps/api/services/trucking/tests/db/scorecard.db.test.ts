import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { reportsRepository, type ReportScope } from "../../repositories/reports.repository";
import {
  truckingConsignmentTable,
  truckingLegTable,
  truckingTripTable,
  type NewTruckingConsignmentRecord,
  type NewTruckingTripRecord,
  type StoredOrderCopy,
} from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable, type NewTruckingExceptionRecord } from "../../schemas/avizace.schema";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";
import { DEFAULT_SETTINGS } from "../../lib/settingsRules";

// The haulier scorecard's SQL against the trucking database (Test Council S9-02, S9-03, S9-08, S9-09, S9-10,
// S9-Q1, S9-Q2, S9-Q3): the unit tests feed hand-made numbers to mocks, so only this proves the queries - each
// haulier against its own order, a pick-up only the POD stamped left out, an order never answered counted as a
// refusal, one no-show per truck. Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/scorecard.db.test.ts); a plain `vitest run` skips it.

let seq = 970_000;
const PERIOD = { from: "2026-11-01", to: "2026-11-30" };
const scope = (companyId: string): ReportScope => ({ companyId, period: PERIOD, factors: DEFAULT_SETTINGS.factors, floor: DEFAULT_SETTINGS.marginFloor });
/** A Prague wall-clock time in November (CET, UTC+1) as an instant. */
const prague = (day: string, time = "10:00") => new Date(`${day}T${time}:00+01:00`);

const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: kind === "PICKUP" ? "11000" : "60200", city: "Praha", country: "CZ" }) as unknown as NewTruckingConsignmentRecord["pickup"];

const copy = (over: Partial<StoredOrderCopy> = {}): StoredOrderCopy => ({ id: randomUUID(), at: prague("2026-11-02").toISOString(), by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0".repeat(64), sizeBytes: 1, ...over });

async function trip(companyId: string, haulierId: string, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(truckingTripTable)
    .values({
      companyId,
      ref: `LCZ2026${String(++seq).padStart(6, "0")}`,
      haulierCustomerId: haulierId,
      haulierName: "Bravo Trans",
      plannedPickupDate: "2026-11-03",
      status: "ORDERED",
      orderSentAt: prague("2026-11-02"),
      ...over,
    })
    .returning();
  return row!;
}

/** A consignment on a full-truck trip, with its DIRECT leg. */
async function onTrip(companyId: string, tripId: string | null, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2026${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      pickupDate: "2026-11-03",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      serviceLevel: "D1",
      tripId,
      ...over,
    })
    .returning();
  if (tripId) await db.insert(truckingLegTable).values({ companyId, consignmentId: row!.id, tripId, kind: "DIRECT", status: "PLANNED" });
  return row!;
}

const noShow = (companyId: string, consignmentId: string, tripId: string, haulierId: string, over: Partial<NewTruckingExceptionRecord> = {}) =>
  db.insert(truckingExceptionTable).values({ companyId, consignmentId, kind: "NO_SHOW", cause: "HAULIER", tripId, haulierCustomerId: haulierId, createdAt: prague("2026-11-10"), ...over });

describe("Delivered on time: each haulier against its own order (Test Council S9-02)", () => {
  it("a full truck delivered on the day its own order said is on time, though the customer's first promise was earlier; the department's figure stays against the first", async () => {
    const company = randomUUID();
    const hopi = randomUUID();
    // Booked for the 4th; the customer moved the pick-up, the order sent again says "unload by the 6th".
    const moved = await trip(company, hopi, { plannedPickupDate: "2026-11-05", orderCopies: [copy({ unloadBy: "2026-11-04" }), copy({ unloadBy: "2026-11-06", unloadByTime: null })] });
    await onTrip(company, moved.id, { firstPromisedDate: "2026-11-04", promisedDate: "2026-11-06", pickedUpAt: prague("2026-11-05"), deliveredAt: prague("2026-11-06"), status: "DELIVERED" });
    // An order sent before the copy kept what it said: the promise as it stands is what its last order said.
    const old = await trip(company, hopi, { orderCopies: [copy()] });
    await onTrip(company, old.id, { firstPromisedDate: "2026-11-04", promisedDate: "2026-11-05", pickedUpAt: prague("2026-11-03"), deliveredAt: prague("2026-11-05"), status: "DELIVERED" });
    // Late against its own order too.
    const late = await trip(company, hopi, { orderCopies: [copy({ unloadBy: "2026-11-04" })] });
    await onTrip(company, late.id, { firstPromisedDate: "2026-11-04", promisedDate: "2026-11-04", pickedUpAt: prague("2026-11-03"), deliveredAt: prague("2026-11-05"), status: "DELIVERED" });
    // Express by 10:00 delivered at 11:00 on the day: late by the hour its order said.
    const express = await trip(company, hopi, { orderCopies: [copy({ unloadBy: "2026-11-10", unloadByTime: "10:00" })] });
    await onTrip(company, express.id, { firstPromisedDate: "2026-11-10", firstPromisedTime: "10:00", promisedDate: "2026-11-10", promisedTime: "10:00", pickedUpAt: prague("2026-11-09"), deliveredAt: prague("2026-11-10", "11:00"), status: "DELIVERED" });

    const [perf] = await reportsRepository.haulierPerf(scope(company));
    expect(perf).toMatchObject({ haulierId: hopi, delivered: 4, measured: 4, onTime: 2 });
    // The department: against the first promise 0 of 4 are on time; against the last agreed, the two moved ones are (S9-Q1 (c)).
    const groups = await reportsRepository.deliveredGroups(scope(company));
    expect(groups.reduce((a, g) => a + g.onTime, 0)).toBe(0);
    expect(groups.reduce((a, g) => a + (g.onTimeLast ?? 0), 0)).toBe(2);
  });

  // Review 4, B-1: an order with a window at the delivery stop prints the window, and the copy keeps its end.
  it("a haulier that unloaded inside the window its order printed is on time, though the window is a day after the promise; after the window it is late, though inside the promise", async () => {
    const company = randomUUID();
    const hopi = randomUUID();
    // Promised 2 Dec; the consignee takes goods only on 3 Dec 08:00-12:00, and that is what the order printed.
    const dec = { from: "2026-12-01", to: "2026-12-31" };
    const inside = await trip(company, hopi, { plannedPickupDate: "2026-12-01", orderSentAt: prague("2026-11-30"), orderCopies: [copy({ unloadBy: "2026-12-03", unloadByTime: "12:00" })] });
    await onTrip(company, inside.id, { firstPromisedDate: "2026-12-02", promisedDate: "2026-12-02", pickedUpAt: prague("2026-12-01"), deliveredAt: prague("2026-12-03", "10:00"), status: "DELIVERED" });
    // The same order, unloaded at 13:00: after the window's end.
    const after = await trip(company, hopi, { plannedPickupDate: "2026-12-01", orderSentAt: prague("2026-11-30"), orderCopies: [copy({ unloadBy: "2026-12-03", unloadByTime: "12:00" })] });
    await onTrip(company, after.id, { firstPromisedDate: "2026-12-02", promisedDate: "2026-12-02", pickedUpAt: prague("2026-12-01"), deliveredAt: prague("2026-12-03", "13:00"), status: "DELIVERED" });
    // The other way round: the order's window was 3 Dec, the promise 5 Dec; unloaded on the 4th is late for the haulier.
    const early = await trip(company, hopi, { plannedPickupDate: "2026-12-01", orderSentAt: prague("2026-11-30"), orderCopies: [copy({ unloadBy: "2026-12-03", unloadByTime: "12:00" })] });
    await onTrip(company, early.id, { firstPromisedDate: "2026-12-05", promisedDate: "2026-12-05", pickedUpAt: prague("2026-12-01"), deliveredAt: prague("2026-12-04", "10:00"), status: "DELIVERED" });
    // "From 08:00" on the 3rd: any time that day.
    const from = await trip(company, hopi, { plannedPickupDate: "2026-12-01", orderSentAt: prague("2026-11-30"), orderCopies: [copy({ unloadBy: "2026-12-03", unloadByTime: null })] });
    await onTrip(company, from.id, { firstPromisedDate: "2026-12-02", promisedDate: "2026-12-02", pickedUpAt: prague("2026-12-01"), deliveredAt: prague("2026-12-03", "17:00"), status: "DELIVERED" });

    const [perf] = await reportsRepository.haulierPerf({ ...scope(company), period: dec });
    expect(perf).toMatchObject({ haulierId: hopi, delivered: 4, measured: 4, onTime: 2 });
    // The department's figure is the customer's promise, as before: only the one delivered on the 4th for the 5th kept it.
    const groups = await reportsRepository.deliveredGroups({ ...scope(company), period: dec });
    expect(groups.reduce((a, g) => a + g.onTime, 0)).toBe(1);
  });

  it("a delivery time the haulier typed with its POD is measured once our team checked that POD (Test Council S9-Q3)", async () => {
    const company = randomUUID();
    const hopi = randomUUID();
    const t1 = await trip(company, hopi, { orderCopies: [copy({ unloadBy: "2026-11-04" })] });
    const delivered = { firstPromisedDate: "2026-11-04", promisedDate: "2026-11-04", pickedUpAt: prague("2026-11-03"), deliveredAt: prague("2026-11-04"), podReceivedAt: prague("2026-11-04", "12:00"), status: "POD_RECEIVED" as const };
    await onTrip(company, t1.id, { ...delivered, podSource: "HAULIER" });
    const t2 = await trip(company, hopi, { orderCopies: [copy({ unloadBy: "2026-11-04" })] });
    await onTrip(company, t2.id, { ...delivered, podSource: "HAULIER", podCheckedAt: prague("2026-11-05"), podCondition: "CLEAN" });
    const t3 = await trip(company, hopi, { orderCopies: [copy({ unloadBy: "2026-11-04" })] });
    await onTrip(company, t3.id, { ...delivered, podSource: "USER" });
    const [perf] = await reportsRepository.haulierPerf(scope(company));
    expect(perf).toMatchObject({ delivered: 3, measured: 2, onTime: 2 });
  });
});

describe("Picked up on time (Test Council S9-03, S9-Q3)", () => {
  it("leaves out a pick-up only the POD upload stamped, and measures by the day the order is measured by", async () => {
    const company = randomUUID();
    const hopi = randomUUID();
    // Stamped by the desk on the planned day: on time.
    const t1 = await trip(company, hopi);
    await onTrip(company, t1.id, { pickedUpAt: prague("2026-11-03"), status: "PICKED_UP" });
    // Only the POD proves it: stamped at the delivery's time, a day after the planned pick-up. Left out.
    const t2 = await trip(company, hopi);
    const at = prague("2026-11-04", "09:30");
    const derived = await onTrip(company, t2.id, { pickedUpAt: at, deliveredAt: at, status: "DELIVERED" });
    await db.insert(truckingEventTable).values({
      companyId: company,
      kind: "stamp_set",
      consignmentId: derived.id,
      tripId: t2.id,
      byName: "Bravo Trans (haulier)",
      payload: { changes: { pickedUp: { before: null, after: at.toISOString() } }, summary: "Picked up", facts: { kind: "pickedUp", source: "HAULIER", from: "POD" } },
    });
    // That stamp voided and the pick-up stamped again by the desk, at another time: counted again.
    const t3 = await trip(company, hopi);
    const restamped = await onTrip(company, t3.id, { pickedUpAt: prague("2026-11-03", "15:00"), status: "PICKED_UP" });
    await db.insert(truckingEventTable).values({
      companyId: company,
      kind: "stamp_set",
      consignmentId: restamped.id,
      tripId: t3.id,
      byName: "Bravo Trans (haulier)",
      payload: { changes: { pickedUp: { before: null, after: prague("2026-11-04").toISOString() } }, summary: "Picked up", facts: { kind: "pickedUp", source: "HAULIER", from: "POD" } },
    });
    // "We come tomorrow" at the haulier's wish: the trip's day moved to the 4th, measured by the 3rd still. Late.
    const t4 = await trip(company, hopi, { plannedPickupDate: "2026-11-04", orderCopies: [copy({ loadOn: "2026-11-03", measuredLoadOn: "2026-11-03" }), copy({ loadOn: "2026-11-04", measuredLoadOn: "2026-11-03" })] });
    await onTrip(company, t4.id, { pickedUpAt: prague("2026-11-04"), status: "PICKED_UP" });
    // The customer moved it to the 4th: measured by the 4th. On time.
    const t5 = await trip(company, hopi, { plannedPickupDate: "2026-11-04", orderCopies: [copy({ loadOn: "2026-11-03", measuredLoadOn: "2026-11-03" }), copy({ loadOn: "2026-11-04", measuredLoadOn: "2026-11-04" })] });
    await onTrip(company, t5.id, { pickedUpAt: prague("2026-11-04"), status: "PICKED_UP" });

    const [perf] = await reportsRepository.pickupPerf(company, PERIOD);
    expect(perf).toEqual({ haulierId: hopi, n: 4, onTime: 3 });
  });
});

describe("Orders answered (Test Council S9-09, S9-Q2)", () => {
  it("counts an order never answered by its pick-up day as no answer, keeps a rejection through a re-send, and takes the median hours", async () => {
    const company = randomUUID();
    const hopi = randomUUID();
    const sent = prague("2026-11-02", "08:00");
    const hours = (h: number) => new Date(sent.getTime() + h * 3_600_000);
    // Confirmed after 1 h, 2 h and - sent on Friday evening, confirmed on Monday - 63 h: the median is 2 h.
    await trip(company, hopi, { orderSentAt: sent, confirmedAt: hours(1), status: "CONFIRMED" });
    await trip(company, hopi, { orderSentAt: sent, confirmedAt: hours(2), status: "CONFIRMED" });
    // Rejected, persuaded, sent again and confirmed: the rejection is kept on the copy it answered.
    await trip(company, hopi, { orderSentAt: sent, confirmedAt: hours(63), status: "CONFIRMED", orderCopies: [copy({ rejectedAt: hours(0.5).toISOString(), rejectReason: "No truck" }), copy()] });
    // Rejected and left so.
    await trip(company, hopi, { orderSentAt: sent, rejectedAt: hours(3), rejectReason: "No truck" });
    // Never answered, its pick-up day gone: a refusal.
    await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-03" });
    // Never answered and swapped away on the pick-up day: still its silence.
    await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-03", status: "CANCELLED", cancelledAt: prague("2026-11-03", "14:00"), cancelCause: "HAULIER" });
    // Cancelled the day before the pick-up (the customer cancelled): it had no chance to answer late.
    await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-05", status: "CANCELLED", cancelledAt: prague("2026-11-04"), cancelCause: "CUSTOMER" });
    // Sent for a pick-up still ahead: nothing to say yet.
    await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-20" });

    // Review 4, B minor 4. It confirmed; our own edit of the order cleared that and the order went out again; it then
    // loaded without a second Confirm: its confirmation still counts, and it is not "never answered".
    const cleared = await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-03", orderCopies: [copy({ confirmedAt: hours(1).toISOString() }), copy()] });
    await onTrip(company, cleared.id, { pickedUpAt: prague("2026-11-03"), status: "PICKED_UP" });
    // It never pressed Confirm but came and loaded: not counted as an answer, and not as a refusal either.
    const silent = await trip(company, hopi, { orderSentAt: sent, plannedPickupDate: "2026-11-03" });
    await onTrip(company, silent.id, { pickedUpAt: prague("2026-11-03"), status: "PICKED_UP" });

    const [answers] = await reportsRepository.orderAnswers(company, PERIOD, "2026-11-10");
    expect(answers).toMatchObject({ haulierId: hopi, sent: 10, answered: 5, confirmed: 4, rejected: 2, noAnswer: 2 });
    expect(answers!.hoursToConfirm).toBeCloseTo(2, 5);
  });
});

describe("No-shows and Let us down (Test Council S9-08, S9-10)", () => {
  it("one no-show per truck, only while the cause stays the haulier's; a trip with a no-show is not also counted as let down", async () => {
    const company = randomUUID();
    const a = randomUUID();
    const b = randomUUID();
    // A pick-up run that did not come, recorded on two of its consignments: one no-show.
    const run = await trip(company, a, { kind: "PICKUP_RUN" });
    const c1 = await onTrip(company, null, { scope: "LTL" });
    const c2 = await onTrip(company, null, { scope: "LTL" });
    await noShow(company, c1.id, run.id, a);
    await noShow(company, c2.id, run.id, a);
    // A's full truck did not come and was swapped away for the haulier's fault: its no-show, not also "let us down".
    const swapped = await trip(company, a, { status: "CANCELLED", cancelledAt: prague("2026-11-12"), cancelCause: "HAULIER" });
    const c3 = await onTrip(company, null);
    await noShow(company, c3.id, swapped.id, a);
    // A manager decided this one was ours (we gave the wrong date): off the haulier's record.
    const ours = await trip(company, a);
    const c4 = await onTrip(company, ours.id);
    await noShow(company, c4.id, ours.id, a, { cause: "US" });
    // B was taken off for its own fault, with no no-show recorded: let us down.
    await trip(company, b, { status: "CANCELLED", cancelledAt: prague("2026-11-12"), cancelCause: "HAULIER" });

    expect(await reportsRepository.noShows(company, PERIOD)).toEqual([{ haulierId: a, n: 2 }]);
    expect(await reportsRepository.takenOff(company, PERIOD)).toEqual([{ haulierId: b, n: 1 }]);
  });
});
