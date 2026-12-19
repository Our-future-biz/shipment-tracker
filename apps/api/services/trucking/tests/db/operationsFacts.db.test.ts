import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { consignmentRepository } from "../../repositories/consignment.repository";
import { exceptionRepository } from "../../repositories/exception.repository";
import { operationsFactsRepository } from "../../repositories/operationsFacts.repository";
import { truckingConsignmentTable, type NewTruckingConsignmentRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable, type NewTruckingExceptionRecord } from "../../schemas/avizace.schema";
import { truckingOutboxTable, type NewTruckingOutboxRecord } from "../../schemas/truckingOutbox.schema";

// The grouped reads of Shipments → Managers' Trucking facts against the trucking database. Runs only
// under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db); a plain `vitest run`
// skips it.

let seq = 900_000;

const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, shipmentId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2026${String(++seq).padStart(6, "0")}`,
      shipmentId,
      customerId: randomUUID(),
      pickupDate: "2026-11-18",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      ...over,
    })
    .returning();
  return row!;
}

async function exception(companyId: string, consignmentId: string, over: Partial<NewTruckingExceptionRecord> = {}) {
  const [row] = await db.insert(truckingExceptionTable).values({ companyId, consignmentId, kind: "DAMAGE", pieces: 1, ...over }).returning();
  return row!;
}

async function outbox(companyId: string, shipmentId: string, over: Partial<NewTruckingOutboxRecord> = {}) {
  await db.insert(truckingOutboxTable).values({ companyId, consignmentId: randomUUID(), shipmentId, kind: "planned", payload: {}, actingUserId: randomUUID(), actingRole: "user", ...over });
}

describe("the jobs' consignments", () => {
  // Ready to bill is read too: lib/operationsFacts inPlay keeps it only while an exception is open (T13).
  it("of the company and the jobs asked, live, Ready to bill and cancelled ones included", async () => {
    const company = randomUUID();
    const job = randomUUID();
    const open = await consignment(company, job);
    const podIn = await consignment(company, job, { status: "POD_RECEIVED", pickedUpAt: new Date(), deliveredAt: new Date(), podReceivedAt: new Date() });
    const billed = await consignment(company, job, { status: "READY_TO_BILL", pickedUpAt: new Date(), deliveredAt: new Date(), podReceivedAt: new Date(), readyToBillAt: new Date() });
    const cancelled = await consignment(company, job, { status: "CANCELLED", cancelledAt: new Date() });
    await consignment(company, job, { deletedAt: new Date() });
    await consignment(company, randomUUID());
    await consignment(randomUUID(), job);
    const rows = await operationsFactsRepository.consignmentsOf(company, [job]);
    expect(rows.map((r) => r.id).sort()).toEqual([open.id, podIn.id, billed.id, cancelled.id].sort());
    expect(await operationsFactsRepository.consignmentsOf(company, [])).toEqual([]);
  });
});

describe("the open delivery exceptions", () => {
  it("not closed, live, of the company's consignments asked", async () => {
    const company = randomUUID();
    const c = await consignment(company, randomUUID());
    const other = await consignment(company, randomUUID());
    const pending = await exception(company, c.id);
    const decided = await exception(company, c.id, { decision: "ABSORB", decidedAt: new Date() });
    await exception(company, c.id, { decision: "ABSORB", decidedAt: new Date(), closedAt: new Date() });
    await exception(company, c.id, { deletedAt: new Date() });
    await exception(company, other.id);
    const rows = await exceptionRepository.openFor(company, [c.id]);
    expect(rows.map((r) => r.id).sort()).toEqual([pending.id, decided.id].sort());
    expect(await exceptionRepository.openFor(randomUUID(), [c.id])).toEqual([]);
  });
});

describe("the updates to the jobs not delivered in time", () => {
  it("per job: pending longer than the limit, and failed; nothing sent, cancelled, fresh or another company's", async () => {
    const company = randomUUID();
    const a = randomUUID();
    const b = randomUUID();
    const old = new Date(Date.now() - 30 * 60_000);
    await outbox(company, a, { createdAt: old });
    await outbox(company, a, { createdAt: old });
    await outbox(company, a, {}); // pending, 0 min old
    await outbox(company, a, { status: "failed", attempts: 15 });
    await outbox(company, a, { status: "sent", sentAt: new Date(), createdAt: old });
    await outbox(company, a, { status: "cancelled", createdAt: old });
    await outbox(company, a, { status: "failed", deletedAt: new Date() });
    await outbox(company, b, { status: "failed" });
    await outbox(randomUUID(), a, { status: "failed" });
    const counts = await operationsFactsRepository.unsentCounts(company, [a, b, randomUUID()], 10);
    expect(Object.fromEntries(counts)).toEqual({ [a]: { waiting: 2, failed: 1 }, [b]: { waiting: 0, failed: 1 } });
  });
});

describe("the dangerous goods waiting for their pick-up (the setup checklist's ADR item)", () => {
  it("the company's live ADR consignments not picked up, earliest pick-up first", async () => {
    const company = randomUUID();
    const adr = { pieces: 1, adr: true } as NewTruckingConsignmentRecord["load"];
    const later = await consignment(company, randomUUID(), { load: adr, pickupDate: "2026-11-20" });
    const first = await consignment(company, randomUUID(), { load: adr, status: "ORDERED" });
    await consignment(company, randomUUID(), { load: { pieces: 1, adr: false } as NewTruckingConsignmentRecord["load"] });
    await consignment(company, randomUUID());
    await consignment(company, randomUUID(), { load: adr, status: "PICKED_UP", pickedUpAt: new Date() });
    await consignment(company, randomUUID(), { load: adr, status: "CANCELLED", cancelledAt: new Date() });
    await consignment(company, randomUUID(), { load: adr, deletedAt: new Date() });
    await consignment(randomUUID(), randomUUID(), { load: adr });
    expect(await consignmentRepository.adrBeforePickup(company)).toEqual([
      { ref: first.ref, pickupDate: "2026-11-18" },
      { ref: later.ref, pickupDate: "2026-11-20" },
    ]);
  });
});
