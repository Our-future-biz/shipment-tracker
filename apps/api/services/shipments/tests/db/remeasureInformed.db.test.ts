import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// The warehouse's Inform Operations against the shipments database: its chat message and the record
// the Alerts tab lists are saved together, and the list says how the figures stand (owner decision,
// 18 Nov 2026: more or less → an Alert; the same → only the message, in Notifications). Runs only
// under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
vi.mock("~encore/clients", () => ({
  auth: { usersList: async () => ({ users: [] }) },
  customers: {},
  invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }) },
  quotes: {},
  warehouseConcept: { _internalConceptPickupPlates: async () => ({ jobs: [] }) },
}));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async () => ({ userID: "svc" }) }));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentCommentTable } from "../../schemas/shipmentComment.schema";
import { shipmentCommentRepository } from "../../repositories/shipmentComment.repository";
import { shipmentAuditRepository } from "../../repositories/shipmentAudit.repository";
import { shipmentService } from "../../services/shipment.service";
import { commentService } from "../../services/comment.service";
import { alertService } from "../../services/alert.service";

const USER = randomUUID();
let jobs = 100;

// CZLCL00000052: 1 piece 120×80×100 cm, 300 kg on Cargo Details.
const newShipment = async () => {
  const companyId = randomUUID();
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZRI${jobs++}`, tradeDirection: "Import", freightMode: "Sea Freight" }).returning();
  const line = { containerId: null, pieces: "1", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "300", volumePerPcM3: "", packageType: "", stackable: "" };
  await shipmentService.update(row!.id, companyId, { cargoDimensions: [line] }, USER, "admin");
  return { id: row!.id, companyId };
};
const messagesOf = (shipmentId: string) => db.select().from(shipmentCommentTable).where(eq(shipmentCommentTable.shipmentId, shipmentId));

// Owl Council 2, S5 and the tolerance setting.
describe("a remeasure difference and the customer", () => {
  it("is not told until somebody says so; said once, with who and when, and only of a remeasurement of this shipment", async () => {
    const s = await newShipment();
    await commentService.postRemeasureNotice(s.id, s.companyId, USER, { remeasured: { colli: 1, weightKg: 500, volumeCbm: 6.292 }, comparedWith: "dimensions", source: "warehouse", note: "" });
    const [informed] = await alertService.remeasureInformed(s.id, s.companyId);
    expect(informed).toMatchObject({ verdict: "differs", customerToldAt: null, customerToldBy: "" });
    await expect(alertService.markCustomerTold(s.id, randomUUID(), s.companyId, USER)).rejects.toMatchObject({ code: "not_found" });
    const [told] = await alertService.markCustomerTold(s.id, informed!.id, s.companyId, USER);
    expect(told!.customerToldAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // A second click changes nothing: the first telling stands.
    const [again] = await alertService.markCustomerTold(s.id, informed!.id, s.companyId, randomUUID());
    expect(again!.customerToldAt).toBe(told!.customerToldAt);
    expect(await shipmentAuditRepository.listByShipmentId(s.id, s.companyId, ["remeasurementCustomerTold"], 10)).toHaveLength(1);
    // Another company's shipment is not found.
    await expect(alertService.markCustomerTold(s.id, informed!.id, randomUUID(), USER)).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps the tolerance Warehouse Concept informed with, and judges the entry by it", async () => {
    const s = await newShipment();
    // 300 kg declared, 312 kg measured (+4 %): a difference at 3 %, within the 5 %.
    const measured = { colli: 1, weightKg: 312, volumeCbm: 0.96 };
    await commentService.postRemeasureNotice(s.id, s.companyId, USER, { remeasured: measured, comparedWith: "dimensions", source: "warehouseConcept", note: "", tolerance: 0.03 });
    await new Promise((r) => setTimeout(r, 5));
    await commentService.postRemeasureNotice(s.id, s.companyId, USER, { remeasured: measured, comparedWith: "dimensions", source: "warehouseConcept", note: "" });
    const [plain, strict] = await alertService.remeasureInformed(s.id, s.companyId);
    expect(strict).toMatchObject({ verdict: "differs" });
    expect(plain).toMatchObject({ verdict: "matches" });
    const messages = (await messagesOf(s.id)).map((m) => m.message).join("\n");
    expect(messages).toContain("within the 5 % tolerance.");
  });
});

describe("the warehouse's Inform Operations", () => {
  it("saves the chat message and its record, and lists a difference first-newest with by how much", async () => {
    const s = await newShipment();
    await commentService.postRemeasureNotice(s.id, s.companyId, USER, { remeasured: { colli: 1, weightKg: 300, volumeCbm: 0.96 }, comparedWith: "dimensions", source: "warehouse", note: "" });
    await new Promise((r) => setTimeout(r, 5));
    await commentService.postRemeasureNotice(s.id, s.companyId, USER, { remeasured: { colli: 1, weightKg: 500, volumeCbm: 6.292 }, comparedWith: "dimensions", source: "warehouse", note: "" });

    const messages = await messagesOf(s.id);
    expect(messages).toHaveLength(2);
    expect(messages.map((m) => m.message).join("\n")).toContain("The remeasured values match the shipment values.");
    expect(messages.map((m) => m.message).join("\n")).toContain("Difference: weight +200.0 kg · volume +5.332 CBM");

    const informed = await alertService.remeasureInformed(s.id, s.companyId);
    expect(informed).toMatchObject([
      { verdict: "differs", difference: "weight +200.0 kg · volume +5.332 CBM", comparedWith: "dimensions", shipment: { colli: 1, weightKg: 300, volumeCbm: 0.96 }, remeasured: { weightKg: 500 } },
      { verdict: "matches", difference: "" },
    ]);
  });

  it("saves neither when the record can't be written", async () => {
    const s = await newShipment();
    vi.spyOn(shipmentAuditRepository, "create").mockRejectedValueOnce(new Error("history write failed"));
    await expect(
      shipmentCommentRepository.createWithHistory(s.companyId, { shipmentId: s.id, authorId: USER, message: "x", mentionedUserIds: [] }, () => ({ field: "remeasureInformed", oldValue: null, newValue: null })),
    ).rejects.toThrow("history write failed");
    expect(await messagesOf(s.id)).toEqual([]);
    vi.restoreAllMocks();
  });

  it("lists nothing for a shipment never informed, and refuses one that does not exist", async () => {
    const s = await newShipment();
    expect(await alertService.remeasureInformed(s.id, s.companyId)).toEqual([]);
    await expect(alertService.remeasureInformed(randomUUID(), s.companyId)).rejects.toThrow(/not found/i);
  });
});
