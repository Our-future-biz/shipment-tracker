import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { truckingOutboxRepository } from "../../repositories/truckingOutbox.repository";
import { truckingOutboxTable, type NewTruckingOutboxRecord } from "../../schemas/truckingOutbox.schema";
import { SUPERSEDED_NOTE } from "../../../../lib/outbox/outboxRepository";

// The trucking outbox against the trucking database: which rows are claimed, and "Send again".
// Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db); a
// plain `vitest run` skips it.

const o = truckingOutboxTable;

async function insert(companyId: string, shipmentId: string, over: Partial<NewTruckingOutboxRecord>) {
  const [row] = await db
    .insert(o)
    .values({
      companyId,
      consignmentId: randomUUID(),
      shipmentId,
      kind: "planned",
      payload: {},
      actingUserId: randomUUID(),
      actingRole: "user",
      nextAttemptAt: new Date(Date.now() - 1000),
      ...over,
    })
    .returning();
  return row!;
}

describe("the kinds the database takes", () => {
  it("takes every kind the service enqueues, the job timeline's own (stamp, POD, delivery advice) included", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const kinds: NewTruckingOutboxRecord["kind"][] = ["planned", "plate", "delivered", "billing", "costs", "expect_arrival", "expect_departure", "cancel_expected", "real_costs", "pod", "delivery_advice", "stamp"];
    for (const kind of kinds) await expect(insert(c, s, { kind })).resolves.toMatchObject({ kind });
  });
});

describe("claiming due job updates", () => {
  it("does not hold a job's later update back behind one that failed for good", async () => {
    const c = randomUUID();
    const s = randomUUID();
    await insert(c, s, { status: "failed", attempts: 15, createdAt: new Date(Date.now() - 60_000) });
    const later = await insert(c, s, {});
    const claimed = await truckingOutboxRepository.claimDue(10, later.consignmentId);
    expect(claimed.map((r) => r.id)).toEqual([later.id]);
  });

  it("still holds it back behind an older pending one of the same job", async () => {
    const c = randomUUID();
    const s = randomUUID();
    await insert(c, s, { createdAt: new Date(Date.now() - 60_000), nextAttemptAt: new Date(Date.now() + 3_600_000) });
    const later = await insert(c, s, {});
    expect(await truckingOutboxRepository.claimDue(10, later.consignmentId)).toEqual([]);
  });
});

describe("send again", () => {
  it("puts failed rows back to pending, due now, with a fresh count; a gone user's rows go out as the service identity", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const stays = randomUUID();
    const svc = randomUUID();
    const a = await insert(c, s, { status: "failed", attempts: 15, lastError: "The update was refused", actingUserId: stays, actingRole: "manager", nextAttemptAt: new Date(Date.now() + 3_600_000) });
    const b = await insert(c, s, { status: "failed", attempts: 3, actingUserId: "", actingRole: "" });
    const failed = await truckingOutboxRepository.failedFor(c, [a.consignmentId, b.consignmentId]);
    expect(failed.map((r) => r.id)).toEqual([a.id, b.id]);
    const requeued = await truckingOutboxRepository.requeueFailed(c, [a.id, b.id], { gone: [""], userId: svc, role: "user" });
    expect(requeued).toHaveLength(2);
    const [ra] = await db.select().from(o).where(eq(o.id, a.id));
    const [rb] = await db.select().from(o).where(eq(o.id, b.id));
    expect(ra).toMatchObject({ status: "pending", attempts: 0, lastError: "", actingUserId: stays, actingRole: "manager" });
    expect(ra!.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(rb).toMatchObject({ status: "pending", attempts: 0, actingUserId: svc, actingRole: "user" });
    // Another company's ids are not touched.
    expect(await truckingOutboxRepository.requeueFailed(randomUUID(), [a.id], null)).toEqual([]);
  });

  it("reports failed rows and rows waiting too long for the warning", async () => {
    const c = randomUUID();
    const before = await truckingOutboxRepository.unsentHealth(10);
    const f = await insert(c, randomUUID(), { status: "failed" });
    await insert(c, randomUUID(), { createdAt: new Date(Date.now() - 30 * 60_000) });
    await insert(c, randomUUID(), {});
    const after = await truckingOutboxRepository.unsentHealth(10);
    expect(after.failed - before.failed).toBe(1);
    expect(after.stalePending - before.stalePending).toBe(1);
    const unsent = await truckingOutboxRepository.unsentFor(c, [f.consignmentId], 10);
    expect(unsent.map((r) => r.id)).toEqual([f.id]);
  });
});

// Owl Council 3, T3: Invoicing replaces a job's Trucking lines of one source with each update, and a row
// that failed for good stops holding the later ones back. Sent again after a newer one went out, an old
// price replaced the new one - and an old announcement could bring a withdrawn trip back to the warehouse.
describe("send again, when a newer update of the same source was sent since", () => {
  const ago = (s: number) => new Date(Date.now() - s * 1000);
  const statusOf = async (id: string) => (await db.select().from(o).where(eq(o.id, id)))[0]!;
  const costs = (sourceRef: string) => ({ sourceRef, buying: [], selling: [] });

  it("cancels the old money update of that source, and sends the others", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const old = await insert(c, s, { kind: "costs", payload: costs("trucking:trip:A"), status: "failed", attempts: 15, createdAt: ago(60) });
    await insert(c, s, { kind: "costs", payload: costs("trucking:trip:A"), status: "sent", createdAt: ago(30) });
    // Another trip on the same job, the real cost of the same trip, and the same trip's lines on another job.
    const otherSource = await insert(c, s, { kind: "costs", payload: costs("trucking:trip:B"), status: "failed", createdAt: ago(50) });
    const real = await insert(c, s, { kind: "real_costs", payload: { sourceRef: "trucking:trip:A", realLines: [] }, status: "failed", createdAt: ago(55) });
    const otherJob = await insert(c, randomUUID(), { kind: "costs", payload: costs("trucking:trip:A"), status: "failed", createdAt: ago(45) });

    const requeued = await truckingOutboxRepository.requeueFailed(c, [old.id, otherSource.id, real.id, otherJob.id], null);
    expect(requeued.map((r) => r.id).sort()).toEqual([otherSource.id, real.id, otherJob.id].sort());
    expect(await statusOf(old.id)).toMatchObject({ status: "cancelled", lastError: SUPERSEDED_NOTE });

    // A newer real cost of the trip sent: its old one is not sent again either.
    const oldReal = await insert(c, s, { kind: "real_costs", payload: { sourceRef: "trucking:trip:C", realLines: [] }, status: "failed", createdAt: ago(40) });
    await insert(c, s, { kind: "real_costs", payload: { sourceRef: "trucking:trip:C", realLines: [] }, status: "sent", createdAt: ago(20) });
    expect(await truckingOutboxRepository.requeueFailed(c, [oldReal.id], null)).toEqual([]);
    expect(await statusOf(oldReal.id)).toMatchObject({ status: "cancelled", lastError: SUPERSEDED_NOTE });
  });

  it("does not announce a trip to the warehouse again once a newer word of that trip went out, its withdrawal included", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const announce = (tripRef: string) => ({ shipmentId: s, tripRef, tripKind: "PICKUP_RUN", haulierName: "", plate: "", driver: "", driverPhone: "", expectedAt: "2026-10-15T08:00:00.000Z", pieces: 1, weightKg: 1, cbm: 1 });
    const old = await insert(c, s, { kind: "expect_arrival", payload: announce("LCZ26-0001"), status: "failed", createdAt: ago(60) });
    await insert(c, s, { kind: "cancel_expected", payload: { shipmentId: s, tripRef: "LCZ26-0001" }, status: "sent", createdAt: ago(30) });
    const otherTrip = await insert(c, s, { kind: "expect_arrival", payload: announce("LCZ26-0002"), status: "failed", createdAt: ago(50) });

    const requeued = await truckingOutboxRepository.requeueFailed(c, [old.id, otherTrip.id], null);
    expect(requeued.map((r) => r.id)).toEqual([otherTrip.id]);
    expect(await statusOf(old.id)).toMatchObject({ status: "cancelled", lastError: SUPERSEDED_NOTE });
  });

  it("keeps the job's own whole values as they were: an old planned date is not sent over a newer one", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const old = await insert(c, s, { kind: "planned", status: "failed", createdAt: ago(60) });
    await insert(c, s, { kind: "planned", status: "sent", createdAt: ago(30) });
    expect(await truckingOutboxRepository.requeueFailed(c, [old.id], null)).toEqual([]);
    expect(await statusOf(old.id)).toMatchObject({ status: "cancelled", lastError: SUPERSEDED_NOTE });
  });
});
