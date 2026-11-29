import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

// Test Council S3-04, Shipments' side, against the shipments database: a stamp voided at the Warehouse Concept
// gate takes back the day it wrote - emptied only while the shipment still holds exactly that day, as the app's
// own write (the fence still refuses every person's change on a switched job), with a line in the job's history.
// Runs only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
const { switched } = vi.hoisted(() => ({ switched: new Set<string>() }));
vi.mock("~encore/clients", () => ({
  auth: { usersList: async () => ({ users: [] }) },
  customers: {},
  invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }) },
  quotes: {},
  warehouse: { _internalPickupPlates: async () => ({ plates: [] }) },
  // Every job a test names is a position in Warehouse Concept of a switched company.
  warehouseConcept: { _internalSwitchedJobs: async ({ shipmentIds }: { shipmentIds: string[] }) => ({ shipmentIds: shipmentIds.filter((id) => switched.has(id)) }) },
}));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async () => ({ userID: "svc" }) }));

import { db } from "../../db/db";
import { SWITCHED_JOB } from "../../lib/warehouseFence";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentService } from "../../services/shipment.service";
import { takeBackWarehouseDay } from "../../services/warehouseDayTakeBack.service";

const MANAGER = randomUUID();
let jobs = 9700;

const newJob = async (days: { warehouseReceivedDate?: string; warehouseReleasedDate?: string }) => {
  const companyId = randomUUID();
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZTB${jobs++}`, tradeDirection: "Import", freightMode: "Sea Freight", ...days }).returning();
  switched.add(row!.id);
  return { id: row!.id, companyId, createdAt: row!.createdAt };
};
const jobOf = async (id: string) => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, id)))[0]!;
const historyOf = (id: string, field: string) => db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, id), eq(shipmentAuditTable.field, field)));

describe("a voided gate stamp takes its day back on the shipment", () => {
  it("empties Warehouse Released only while the shipment still holds the voided stamp's day, with a line in its history", async () => {
    const job = await newJob({ warehouseReceivedDate: "2026-11-20", warehouseReleasedDate: "2026-11-27" });
    // What "correct it in Shipments" ran into: a person's change is refused on a switched job, a manager's too.
    await expect(shipmentService.update(job.id, job.companyId, { warehouseReleasedDate: "" }, MANAGER, "manager")).rejects.toMatchObject({ code: "failed_precondition", message: SWITCHED_JOB });
    // Another day than the shipment holds (a later stamp set its own meanwhile): it stays.
    await expect(takeBackWarehouseDay(job.companyId, job.id, MANAGER, "released", "2026-11-26")).resolves.toEqual({ takenBack: false, holds: "2026-11-27" });
    expect((await jobOf(job.id)).warehouseReleasedDate).toBe("2026-11-27");
    // The voided stamp's own day: emptied, by the app for the manager who voided.
    await expect(takeBackWarehouseDay(job.companyId, job.id, MANAGER, "released", "2026-11-27")).resolves.toEqual({ takenBack: true, holds: "" });
    const after = await jobOf(job.id);
    expect(after.warehouseReleasedDate).toBeNull();
    // Only that day: Warehouse Received is not touched.
    expect(after.warehouseReceivedDate).toBe("2026-11-20");
    expect(await historyOf(job.id, "warehouseReleasedDate")).toEqual([expect.objectContaining({ userId: MANAGER, oldValue: "2026-11-27", newValue: null })]);
    // Asked again (the outbox delivers at least once): nothing left to take back, nothing written.
    await expect(takeBackWarehouseDay(job.companyId, job.id, MANAGER, "released", "2026-11-27")).resolves.toEqual({ takenBack: false, holds: "" });
    expect(await historyOf(job.id, "warehouseReleasedDate")).toHaveLength(1);
  });

  // Review of fix step 4, Minor 2: with the time the stamp's update was queued, only a day the gate's own
  // delivery wrote since then is emptied - never one a person typed, though it be the same day.
  it("never empties a day a person typed: only one the gate's own write set since the stamp", async () => {
    // Typed in Shipments before the company was switched (no history line at all here): the stamp then sent the
    // same day, which changed nothing.
    const typed = await newJob({ warehouseReleasedDate: "2026-11-27" });
    // When the stamp's update was queued, by the database's clock - the row's own time - as the history lines' times
    // are: the Node clock may run ahead of or behind the database's.
    const since = typed.createdAt;
    await expect(takeBackWarehouseDay(typed.companyId, typed.id, MANAGER, "released", "2026-11-27", since)).resolves.toEqual({ takenBack: false, holds: "2026-11-27", typed: true });
    expect((await jobOf(typed.id)).warehouseReleasedDate).toBe("2026-11-27");
    // A line of its history from long before the stamp is a person's too.
    await db.insert(shipmentAuditTable).values({ companyId: typed.companyId, shipmentId: typed.id, userId: MANAGER, field: "warehouseReleasedDate", oldValue: null, newValue: "2026-11-27", changedAt: new Date(since.getTime() - 3_600_000) });
    await expect(takeBackWarehouseDay(typed.companyId, typed.id, MANAGER, "released", "2026-11-27", since)).resolves.toMatchObject({ takenBack: false, typed: true });
    // The gate's own write (the app's update, after the stamp was queued) leaves its line: that day is taken back.
    const gate = await newJob({});
    await shipmentService.update(gate.id, gate.companyId, { warehouseReleasedDate: "2026-11-27" }, MANAGER);
    await expect(takeBackWarehouseDay(gate.companyId, gate.id, MANAGER, "released", "2026-11-27", since)).resolves.toEqual({ takenBack: true, holds: "" });
    expect((await jobOf(gate.id)).warehouseReleasedDate).toBeNull();
  });

  it("does the same for Warehouse Received, and knows no shipment of another company", async () => {
    const job = await newJob({ warehouseReceivedDate: "2026-11-27" });
    await expect(takeBackWarehouseDay(randomUUID(), job.id, MANAGER, "received", "2026-11-27")).rejects.toMatchObject({ code: "not_found" });
    await expect(takeBackWarehouseDay(job.companyId, job.id, MANAGER, "received", "2026-11-27")).resolves.toEqual({ takenBack: true, holds: "" });
    expect((await jobOf(job.id)).warehouseReceivedDate).toBeNull();
    expect(await historyOf(job.id, "warehouseReceivedDate")).toEqual([expect.objectContaining({ userId: MANAGER, oldValue: "2026-11-27", newValue: null })]);
  });
});
