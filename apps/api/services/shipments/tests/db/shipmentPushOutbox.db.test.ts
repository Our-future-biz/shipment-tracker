import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {}, trucking: {}, warehouse: {} }));

import { db } from "../../db/db";
import { shipmentPushOutboxRepository } from "../../repositories/shipmentPushOutbox.repository";
import { shipmentPushOutboxTable, type NewShipmentPushOutboxRecord } from "../../schemas/shipmentPushOutbox.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// The shipment push outbox against the shipments database: one shipment's rows to each target go out in the order
// made, and a target that cannot be reached holds up only its own - a new customer's billing currency is not kept
// waiting behind a change Trucking has not taken yet. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

let jobs = 900;
const newJob = async () => {
  const companyId = randomUUID();
  const [row] = await db
    .insert(shipmentTable)
    .values({ companyId, jobNumber: `CZP${jobs++}`, tradeDirection: "Import", freightMode: "Road Freight" })
    .returning();
  return { id: row!.id, companyId };
};

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 16, 9, 0) - minutesAgo * 60_000);

async function owe(job: { id: string; companyId: string }, target: NewShipmentPushOutboxRecord["target"], createdAt: Date, dueIn = 0) {
  const [row] = await db
    .insert(shipmentPushOutboxTable)
    .values({
      companyId: job.companyId,
      shipmentId: job.id,
      target,
      changes: target === "invoicing" ? { customerId: { from: "", to: randomUUID() } } : { pickupDate: { from: "2026-12-15", to: "2026-12-16" } },
      actingUserId: randomUUID(),
      actingRole: "manager",
      createdAt,
      // Waiting for its next try (a delivery failed): not due before then.
      nextAttemptAt: new Date(Date.now() + dueIn * 60_000),
    })
    .returning();
  return row!;
}

describe("the shipment push outbox's order", () => {
  it("sends a new customer to Invoicing while an earlier change waits for Trucking, and keeps Trucking's in order", async () => {
    const job = await newJob();
    const waiting = await owe(job, "trucking", at(3), 30);
    const later = await owe(job, "trucking", at(2));
    const billing = await owe(job, "invoicing", at(1));
    const claimed = await shipmentPushOutboxRepository.claimDue(10, job.id);
    expect(claimed.map((r) => r.id)).toEqual([billing.id]);
    expect(claimed.map((r) => r.id)).not.toContain(waiting.id);
    expect(claimed.map((r) => r.id)).not.toContain(later.id);
  });

  it("keeps one target's rows in the order made", async () => {
    const job = await newJob();
    const first = await owe(job, "invoicing", at(2));
    const second = await owe(job, "invoicing", at(1));
    expect((await shipmentPushOutboxRepository.claimDue(10, job.id)).map((r) => r.id)).toEqual([first.id]);
    expect(second.status).toBe("pending");
  });
});

describe("the changes that failed for good (system-31 fault 60)", () => {
  it("are read of their own company only, not of a deleted shipment, and go back to pending", async () => {
    const [job, other] = [await newJob(), await newJob()];
    const [mine, theirs] = [await owe(job, "trucking", at(2)), await owe(other, "trucking", at(1))];
    for (const row of [mine, theirs]) await db.update(shipmentPushOutboxTable).set({ status: "failed" }).where(eq(shipmentPushOutboxTable.id, row.id));
    const failed = async (id?: string) => (await shipmentPushOutboxRepository.failedOf(job.companyId, id)).map((r) => r.id);
    expect(await failed()).toEqual([mine.id]);
    expect(await failed(job.id)).toEqual([mine.id]);
    expect(await failed(other.id)).toEqual([]);
    expect(await shipmentPushOutboxRepository.requeueFailed(job.companyId, [mine.id, theirs.id], null)).toMatchObject([{ id: mine.id, status: "pending", attempts: 0 }]);
    await db.update(shipmentTable).set({ deletedAt: new Date() }).where(eq(shipmentTable.id, other.id));
    expect(await shipmentPushOutboxRepository.failedOf(other.companyId)).toEqual([]);
  });
});
