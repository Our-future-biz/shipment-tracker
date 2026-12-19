import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { exceptionRepository } from "../../repositories/exception.repository";
import { truckingExceptionTable, type NewTruckingExceptionRecord } from "../../schemas/avizace.schema";
import { consignmentRepository } from "../../repositories/consignment.repository";
import { haulierOpenWorkRepository } from "../../repositories/haulierOpenWork.repository";
import { truckingOutboxRepository } from "../../repositories/truckingOutbox.repository";
import { lastTouched } from "../../repositories/event.repository";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingOutboxTable, type NewTruckingOutboxRecord } from "../../schemas/truckingOutbox.schema";

// What only the database proves of Trucking → Managers (Council Outlay 16, step 2): the FTL / LTL filter, the updates
// not delivered by consignment, and a blocked haulier's open trips. Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersCockpit.db.test.ts).

let seq = 990_000;
const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2095${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      customerName: "Alfa",
      pickupDate: "2026-12-14",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      ...over,
    })
    .returning();
  return row!;
}

const update = (companyId: string, consignmentId: string, over: Partial<NewTruckingOutboxRecord>) =>
  db.insert(truckingOutboxTable).values({
    companyId,
    consignmentId,
    shipmentId: randomUUID(),
    kind: "billing",
    payload: {},
    actingUserId: randomUUID(),
    actingRole: "user",
    // Never due: no other test file's delivery run picks these rows up.
    nextAttemptAt: new Date(Date.now() + 365 * 86_400_000),
    ...over,
  });
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

describe("the consignments in work", () => {
  it("are narrowed to FTL or LTL in the database", async () => {
    const company = randomUUID();
    const ftl = await consignment(company, { scope: "FTL" });
    const ltl = await consignment(company, { scope: "LTL" });
    const inWork = async (scope?: "FTL" | "LTL") => (await consignmentRepository.inWork(company, { scope }, 10)).map((c) => c.id).sort();
    expect(await inWork("FTL")).toEqual([ftl.id]);
    expect(await inWork("LTL")).toEqual([ltl.id]);
    expect(await inWork()).toEqual([ftl.id, ltl.id].sort());
    expect(await consignmentRepository.count(company, { scope: "LTL" })).toBe(1);
  });
});

describe("the updates not delivered in time", () => {
  it("are counted by consignment, the failed ones first: not one sent, cancelled, just made, or another company's", async () => {
    const company = randomUUID();
    const waiting = await consignment(company);
    const failed = await consignment(company);
    const fine = await consignment(company);
    await update(company, waiting.id, { createdAt: minutesAgo(11) });
    await update(company, waiting.id, { createdAt: minutesAgo(12) });
    await update(company, failed.id, { status: "failed" });
    await update(company, failed.id, { status: "failed" });
    await update(company, failed.id, { createdAt: minutesAgo(30) });
    await update(company, fine.id, { createdAt: minutesAgo(1) });
    await update(company, fine.id, { status: "sent", createdAt: minutesAgo(60) });
    await update(company, fine.id, { status: "cancelled", createdAt: minutesAgo(60) });
    const other = randomUUID();
    await update(other, (await consignment(other)).id, { status: "failed" });
    expect(await truckingOutboxRepository.unsentByConsignment(company, 10)).toEqual([
      { consignmentId: failed.id, ref: failed.ref, failed: 2, waiting: 1 },
      { consignmentId: waiting.id, ref: waiting.ref, failed: 0, waiting: 2 },
    ]);
  });
});

describe("the open trips of blocked hauliers", () => {
  it("are those not done and not cancelled, of these hauliers and this company only", async () => {
    const company = randomUUID();
    const [blocked, other] = [randomUUID(), randomUUID()];
    const trip = (companyId: string, haulierCustomerId: string, over: Partial<NewTruckingTripRecord> = {}) =>
      db.insert(truckingTripTable).values({ companyId, ref: `LCZ2095${String(++seq).padStart(6, "0")}`, haulierCustomerId, haulierName: "Bravo", plannedPickupDate: "2026-12-14", ...over });
    await trip(company, blocked);
    await trip(company, blocked, { status: "ORDERED" });
    await trip(company, blocked, { status: "DONE" });
    await trip(company, blocked, { status: "CANCELLED", cancelledAt: new Date() });
    await trip(company, other);
    await trip(randomUUID(), blocked);
    expect(await haulierOpenWorkRepository.openWorkOf(company, [blocked])).toHaveLength(2);
    expect(await haulierOpenWorkRepository.openWorkOf(company, [])).toEqual([]);
  });
});

describe("the waiting times recorded and the consignments of a job's claim", () => {
  it("count the closed ones too, and neither the deleted ones nor another company's", async () => {
    const [company, other] = [randomUUID(), randomUUID()];
    const [a, b, foreign] = [await consignment(company), await consignment(company), await consignment(other)];
    const [claimId, byHand] = [randomUUID(), randomUUID()];
    const raise = (companyId: string, consignmentId: string, over: Partial<NewTruckingExceptionRecord>) => db.insert(truckingExceptionTable).values({ companyId, consignmentId, kind: "WAITING_TIME", ...over });
    await raise(company, a.id, {});
    await raise(company, a.id, { decision: "ABSORB", closedAt: new Date() });
    await raise(company, a.id, { deletedAt: new Date() });
    await raise(company, b.id, { kind: "DAMAGE", jobClaimId: claimId, jobClaimOpened: true });
    await raise(company, a.id, { kind: "SHORTAGE", jobClaimId: claimId, deletedAt: new Date() });
    await raise(other, foreign.id, { jobClaimId: claimId });
    // Joined a claim written by hand: it stays on each of the job's consignments.
    await raise(company, b.id, { kind: "DAMAGE", jobClaimId: byHand });
    expect(await exceptionRepository.waitingCounts(company, [a.id, b.id, foreign.id])).toEqual(new Map([[a.id, 2]]));
    expect(await exceptionRepository.consignmentsOfClaims(company, [claimId, byHand])).toEqual(new Map([[claimId, new Set([b.id])]]));
  });
});

describe("when one of ours last changed a consignment", () => {
  it("is the newest of its own events and those of every trip it was on: not a haulier's, the app's or another company's", async () => {
    const [company, other] = [randomUUID(), randomUUID()];
    const [own, onTrip, quiet, foreign] = [await consignment(company), await consignment(company), await consignment(company), await consignment(other)];
    const [trip] = await db
      .insert(truckingTripTable)
      .values({ companyId: company, ref: `LCZ2095${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo", plannedPickupDate: "2026-12-14" })
      .returning();
    // Taken off the trip since: its leg is deleted, and who planned it did touch it.
    await db.insert(truckingLegTable).values({ companyId: company, consignmentId: onTrip.id, tripId: trip!.id, status: "PLANNED", deletedAt: new Date() });
    const event = (day: string, about: { consignmentId?: string; tripId?: string }, over: object = {}) =>
      db.insert(truckingEventTable).values({ companyId: company, kind: "consignment_updated", byUserId: randomUUID(), at: new Date(`${day}T08:00:00Z`), payload: { changes: {} }, ...about, ...over });
    await event("2026-12-01", { consignmentId: own.id });
    await event("2026-12-03", { consignmentId: own.id });
    await event("2026-12-09", { consignmentId: own.id }, { byUserId: null });
    await event("2026-12-02", { consignmentId: onTrip.id });
    await event("2026-12-04", { tripId: trip!.id }, { kind: "trip_updated" });
    await event("2026-12-09", { consignmentId: quiet.id }, { byUserId: null });
    await event("2026-12-05", { consignmentId: foreign.id }, { companyId: other });
    expect(await lastTouched(company, [own.id, onTrip.id, quiet.id, foreign.id])).toEqual(
      new Map([
        [own.id, new Date("2026-12-03T08:00:00Z")],
        [onTrip.id, new Date("2026-12-04T08:00:00Z")],
      ]),
    );
    expect(await lastTouched(company, [])).toEqual(new Map());
  });
});
