import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHouseKindsRepository } from "../../repositories/masterJobHouseKinds.repository";
import { shipmentTrackingEventRepository } from "../../repositories/shipmentTrackingEvent.repository";
import { trackingBellRepository } from "../../repositories/trackingBell.repository";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentTrackingEventTable } from "../../schemas/shipmentTrackingEvent.schema";

// The queries changed with the findings of the Master Jobs run MJ31, against the shipments database. Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.

const newShipment = async (companyId: string, values: Partial<typeof shipmentTable.$inferInsert> = {}) =>
  (await db.insert(shipmentTable).values({ companyId, jobNumber: "CZLCL00000001", status: "Booked", ...values }).returning())[0]!;

describe("what hangs on a master job", () => {
  it("counts its cancelled shipments apart, and reads the direction of each of its kinds", async () => {
    const companyId = randomUUID();
    const [mj] = await db.insert(masterJobTable).values({ companyId, mczNumber: "MCZLCL00000001" }).returning();
    await newShipment(companyId, { masterJobId: mj!.id, tradeDirection: "Import" });
    await newShipment(companyId, { masterJobId: mj!.id, tradeDirection: "Import", jobNumber: "CZLCL00000002" });
    await newShipment(companyId, { masterJobId: mj!.id, tradeDirection: "Export", jobNumber: "CZLCL00000003", status: CANCELLED_STATUS });
    expect(await masterJobRepository.heldBy(mj!.id, companyId)).toEqual({ shipments: 3, cancelled: 1, documents: 0 });
    expect(await masterJobRepository.heldBy(mj!.id, randomUUID())).toEqual({ shipments: 0, cancelled: 0, documents: 0 });
    const directions = (kinds: { tradeDirection: string }[] | undefined) => kinds?.map((k) => k.tradeDirection).sort();
    expect(directions((await masterJobHouseKindsRepository.ofMasterJobs([mj!.id], companyId)).get(mj!.id))).toEqual(["Export", "Import"]);
    expect(directions((await masterJobHouseKindsRepository.ofCompany(companyId)).get(mj!.id))).toEqual(["Export", "Import"]);
  });
});

describe("container numbers corrected on a shipment", () => {
  it("go onto its own events, two swapped ones too, and onto nothing else", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [mine, sibling] = [await newShipment(companyId), await newShipment(companyId, { jobNumber: "CZLCL00000002" })];
    const event = (shipmentId: string, containerNumber: string, more = {}) => ({ companyId, shipmentId, containerNumber, kind: "gate_in", occurredOn: "2026-12-01", ...more });
    await db.insert(shipmentTrackingEventTable).values([
      event(mine.id, "MSCU1111111", { note: "a" }),
      event(mine.id, "MSCU2222222", { note: "b" }),
      event(mine.id, "MSCU3333333", { note: "c" }),
      event(mine.id, "", { note: "whole" }),
      event(sibling.id, "MSCU1111111", { note: "sibling" }),
    ]);
    const swap = new Map([["MSCU1111111", "MSCU2222222"], ["MSCU2222222", "MSCU1111111"]]);
    await db.transaction((tx) => shipmentTrackingEventRepository.renumberContainers(mine.id, companyId, swap, tx));
    await db.transaction((tx) => shipmentTrackingEventRepository.renumberContainers(mine.id, other, new Map([["MSCU3333333", "MSCU9999999"]]), tx));
    const now = await db.select().from(shipmentTrackingEventTable).where(eq(shipmentTrackingEventTable.companyId, companyId));
    expect(Object.fromEntries(now.map((e) => [e.note, e.containerNumber]))).toEqual({ a: "MSCU2222222", b: "MSCU1111111", c: "MSCU3333333", whole: "", sibling: "MSCU1111111" });
  });
});

describe("the bell's moved dates", () => {
  it("bring the reader's own change only of a date somebody else moved too", async () => {
    const [companyId, me, colleague] = [randomUUID(), randomUUID(), randomUUID()];
    const email = "eva@example.test";
    const job = await newShipment(companyId, { personInCharge: email });
    const moved = (userId: string, field: string, newValue: string, hour: number) => ({ companyId, shipmentId: job.id, userId, field, oldValue: "2026-12-20", newValue, changedAt: new Date(Date.UTC(2026, 11, 10, hour)) });
    await db.insert(shipmentAuditTable).values([
      moved(colleague, "estimatedArrival", "2026-12-24", 8),
      moved(me, "estimatedArrival", "2026-12-26", 9),
      // Only the reader moved this one: no news.
      moved(me, "estimatedDeparture", "2026-12-22", 10),
    ]);
    const since = new Date(Date.UTC(2026, 11, 1));
    const read = (userId: string, company = companyId) => trackingBellRepository.datesMoved(company, userId, email, ["estimatedArrival", "estimatedDeparture"], since, since, 50);
    expect((await read(me)).map((r) => [r.field, r.newValue, r.userId === me])).toEqual([["estimatedArrival", "2026-12-26", true], ["estimatedArrival", "2026-12-24", false]]);
    // To the colleague the reader's changes are the news, with their own beside it.
    expect((await read(colleague)).map((r) => r.newValue)).toEqual(["2026-12-22", "2026-12-26", "2026-12-24"]);
    expect(await read(me, randomUUID())).toEqual([]);
  });
});
