import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

// Document Reading's House B/L figures on the shipment, against the shipments database. Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
vi.mock("~encore/clients", () => ({
  auth: { usersList: async () => ({ users: [] }) },
  customers: {},
  invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [], approvedNumbers: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }) },
  quotes: {},
  warehouse: { _internalPickupPlates: async () => ({ jobs: [] }), _internalJobSection: async () => ({ remeasureRows: "", informOperationsSent: "" }) },
}));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async () => ({ userID: "svc" }) }));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentService } from "../../services/shipment.service";

const USER = randomUUID();
let jobs = 300;

const figures = JSON.stringify({ houseBol: "HBL123", colli: 5, weightKg: 170, volumeCbm: 7.2, readAt: "2026-11-22T10:00:00.000Z" });

const newShipment = async () => {
  const companyId = randomUUID();
  const [row] = await db
    .insert(shipmentTable)
    .values({ companyId, jobNumber: `CZBL${jobs++}`, tradeDirection: "Import", freightMode: "Sea Freight" })
    .returning();
  return { id: row!.id, companyId, actor: { userID: USER, companyID: companyId, role: "admin" } };
};

describe("House B/L figures on the shipment", () => {
  it("saves the figures when expected matches and returns them on the shipment", async () => {
    const s = await newShipment();
    expect(await shipmentService.setHouseBlFigures(s.id, s.actor, figures, "")).toBe(figures);
    expect((await shipmentService.getById(s.id, s.companyId))!.houseBlFigures).toBe(figures);
    const lines = await db
      .select()
      .from(shipmentAuditTable)
      .where(and(eq(shipmentAuditTable.shipmentId, s.id), eq(shipmentAuditTable.field, "houseBlFigures")));
    expect(lines).toHaveLength(1);
    // Cleared again with the saved text as expected.
    await shipmentService.setHouseBlFigures(s.id, s.actor, "", figures);
    expect((await shipmentService.getById(s.id, s.companyId))!.houseBlFigures).toBe("");
  });

  it("refuses with 'Changed meanwhile' when expected is stale", async () => {
    const s = await newShipment();
    await shipmentService.setHouseBlFigures(s.id, s.actor, figures, "");
    await expect(shipmentService.setHouseBlFigures(s.id, s.actor, figures, "")).rejects.toThrow(/Changed meanwhile: Bill Of Lading details/);
  });

  it("is scoped to the caller's company", async () => {
    const s = await newShipment();
    const other = { userID: USER, companyID: randomUUID(), role: "admin" };
    await expect(shipmentService.setHouseBlFigures(s.id, other, figures, "")).rejects.toThrow("Shipment not found");
    expect((await shipmentService.getById(s.id, s.companyId))!.houseBlFigures).toBe("");
  });
});
