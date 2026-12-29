import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [], approvedNumbers: [] }) }, quotes: {}, warehouse: { _internalPickupPlates: async () => ({ jobs: [] }) } }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAttachmentTable } from "../../schemas/shipmentAttachment.schema";
import { shipmentTaskTable } from "../../schemas/shipmentTask.schema";
import { shipmentTrackingEventTable } from "../../schemas/shipmentTrackingEvent.schema";
import { shipmentTrackingEventRepository } from "../../repositories/shipmentTrackingEvent.repository";
import { shipmentService } from "../../services/shipment.service";
import { trackingService } from "../../services/tracking.service";
import { CUSTOMS_CLEARED } from "../../lib/trackingEvents";

// The event table against the shipments database, migration 0065 included. Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const USER = randomUUID();

const newShipment = async () => {
  const companyId = randomUUID();
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: "CZ00000001", tradeDirection: "Import" }).returning();
  return { id: row!.id, companyId };
};
const eventsOf = (shipmentId: string) => db.select().from(shipmentTrackingEventTable).where(eq(shipmentTrackingEventTable.shipmentId, shipmentId));

describe("tracking events", () => {
  it("a change of the shipment stores its fact and its tick in the write turn", async () => {
    const s = await newShipment();
    await shipmentService.update(s.id, s.companyId, { actualDeliveryDate: "2026-11-05" } as never, USER);
    expect(await eventsOf(s.id)).toMatchObject([{ kind: "delivered", occurredOn: "2026-11-05", source: "trucking", effect: "applied", effectValue: "2026-11-05", recordedById: USER }]);
    const ticks = await db.select().from(shipmentTaskTable).where(eq(shipmentTaskTable.shipmentId, s.id));
    expect(ticks).toMatchObject([{ taskKey: "imp_delivered", completed: true }]);
  });

  it("a struck Customs cleared puts back the status it set, and not one set by hand", async () => {
    const s = await newShipment();
    const actor = { userID: USER, companyID: s.companyId, role: "admin" };
    const status = async () => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, s.id)))[0]!.customsStatus;
    const under = "Under Customs Clearance";
    // The status is set by hand only while the paperwork is approved.
    await db.insert(shipmentAttachmentTable).values(["Invoice", "Packing list"].map((documentType) => ({ companyId: s.companyId, shipmentId: s.id, fileName: `${documentType}.pdf`, documentType, customsStatus: "approved" as const })));
    await db.update(shipmentTable).set({ customsStatus: under }).where(eq(shipmentTable.id, s.id));
    const recorded = await trackingService.record(s.id, actor, { kind: "customs_released", occurredOn: "2026-11-05" });
    expect(await status()).toBe(CUSTOMS_CLEARED);
    expect(await trackingService.strike(s.id, recorded.id, "Wrong job", actor)).toEqual({ customsKept: false });
    expect(await status()).toBe(under);
    await shipmentService.update(s.id, s.companyId, { customsStatus: CUSTOMS_CLEARED } as never, USER, "admin");
    const byHand = (await eventsOf(s.id)).find((e) => e.kind === "customs_released" && !e.deletedAt)!;
    expect(await trackingService.strike(s.id, byHand.id, "Wrong job", actor)).toEqual({ customsKept: true });
    expect(await status()).toBe(CUSTOMS_CLEARED);
  });

  it("a hold read off a notice is added once", async () => {
    const s = await newShipment();
    const hold = { companyId: s.companyId, shipmentId: s.id, kind: "hold", occurredOn: "2026-11-05", source: "document" as const, externalId: "document:hold:X-ray" };
    expect(await shipmentTrackingEventRepository.addOnce(hold)).toBe(true);
    expect(await shipmentTrackingEventRepository.addOnce(hold)).toBe(false);
  });

  it("the same fact isn't stored twice: cleared and set again, the one set aside stands again", async () => {
    const s = await newShipment();
    await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-05" } as never, USER);
    await shipmentService.update(s.id, s.companyId, { actualArrival: "" } as never, USER);
    expect(await eventsOf(s.id)).toMatchObject([{ effect: "dismissed" }]);
    await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-05" } as never, USER);
    expect(await eventsOf(s.id)).toMatchObject([{ effect: "applied", effectValue: "2026-11-05" }]);
  });

  it("a date set for the day a source proposed confirms the proposal, closes the exceptions it ends and adds no fact", async () => {
    const s = await newShipment();
    const base = { companyId: s.companyId, shipmentId: s.id };
    await shipmentTrackingEventRepository.add({ ...base, kind: "delayed", occurredOn: "2026-11-03", note: "Storm" });
    await shipmentTrackingEventRepository.add({ ...base, kind: "arrived", occurredOn: "2026-11-05", source: "document", externalId: "document:arrived:2026-11-05:", effect: "proposed", effectField: "actualArrival", effectValue: "2026-11-05" });
    await shipmentTrackingEventRepository.add({ ...base, kind: "arrived", occurredOn: "2026-11-04", source: "carrier", externalId: "c1", effect: "proposed", effectField: "actualArrival", effectValue: "2026-11-04" });
    await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-05" } as never, USER);
    const rows = await eventsOf(s.id);
    expect(rows.filter((e) => e.kind === "arrived" && e.effect === "applied")).toMatchObject([{ source: "document", occurredOn: "2026-11-05", decidedById: USER }]);
    expect(rows.find((e) => e.kind === "delayed")?.resolvedAt).not.toBeNull();
    // A source that says another day still waits for somebody.
    expect(await shipmentTrackingEventRepository.proposedOn([s.id], s.companyId)).toMatchObject([{ source: "carrier", effectValue: "2026-11-04" }]);
    expect(await shipmentTrackingEventRepository.findSameDay(s.id, s.companyId, "arrived", "2026-11-04")).toBeNull();
  });

  it("a date taken back opens the exceptions it closed, also when its fact was a reading's, or the day was set again", async () => {
    const s = await newShipment();
    const base = { companyId: s.companyId, shipmentId: s.id };
    const delayed = async () => (await eventsOf(s.id)).find((e) => e.kind === "delayed")!.resolvedAt;
    await shipmentTrackingEventRepository.add({ ...base, kind: "delayed", occurredOn: "2026-11-03", note: "Storm" });
    // Closed by a person's own word: no date taken back opens it.
    const byHand = await shipmentTrackingEventRepository.add({ ...base, kind: "rolled", occurredOn: "2026-11-01", note: "Full", resolvedAt: new Date("2026-11-02T08:00:00Z") });
    await shipmentTrackingEventRepository.add({ ...base, kind: "arrived", occurredOn: "2026-11-05", source: "document", externalId: "document:arrived:2026-11-05:", effect: "proposed", effectField: "actualArrival", effectValue: "2026-11-05" });
    for (let i = 0; i < 2; i++) {
      await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-05" } as never, USER);
      expect(await delayed()).not.toBeNull();
      await shipmentService.update(s.id, s.companyId, { actualArrival: "" } as never, USER);
      expect(await delayed()).toBeNull();
    }
    expect((await eventsOf(s.id)).find((e) => e.id === byHand.id)!.resolvedAt).not.toBeNull();
  });

  it("a corrected or cleared date leaves its old fact off the Last event", async () => {
    const s = await newShipment();
    const latest = async () => (await shipmentTrackingEventRepository.latestPerShipment([s.id], s.companyId)).get(s.id);
    await shipmentService.update(s.id, s.companyId, { actualDeparture: "2026-10-01" } as never, USER);
    await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-07" } as never, USER);
    await shipmentService.update(s.id, s.companyId, { actualArrival: "2026-11-05" } as never, USER);
    expect(await latest()).toMatchObject({ kind: "arrived", occurredOn: "2026-11-05" });
    expect((await eventsOf(s.id)).find((e) => e.occurredOn === "2026-11-07")).toMatchObject({ effect: "dismissed", decidedById: USER });
    await shipmentService.update(s.id, s.companyId, { actualArrival: "" } as never, USER);
    expect(await latest()).toMatchObject({ kind: "departed", occurredOn: "2026-10-01" });
    expect((await shipmentService.get(s.id, s.companyId)).lastEvent).toBe("Departed 01.10.2026");
  });

  it("the Last event reads past a fact the shipment no longer holds, however it was left standing", async () => {
    const s = await newShipment();
    await shipmentService.update(s.id, s.companyId, { actualDeparture: "2026-10-01" } as never, USER);
    await shipmentTrackingEventRepository.add({ companyId: s.companyId, shipmentId: s.id, kind: "delivered", occurredOn: "2026-11-09", effect: "applied", effectField: "actualDeliveryDate", effectValue: "2026-11-09" });
    await shipmentTrackingEventRepository.add({ companyId: s.companyId, shipmentId: s.id, kind: "discharged", occurredOn: "2026-11-08" });
    expect((await shipmentTrackingEventRepository.latestPerShipment([s.id], s.companyId)).get(s.id)).toMatchObject({ kind: "discharged" });
  });

  it("a replayed event from a source inserts nothing, until it is struck", async () => {
    const s = await newShipment();
    const row = { companyId: s.companyId, shipmentId: s.id, kind: "arrived", occurredOn: "2026-11-05", source: "carrier", externalId: "x1" };
    const first = await shipmentTrackingEventRepository.add(row);
    await expect(shipmentTrackingEventRepository.add(row)).rejects.toThrow();
    await shipmentTrackingEventRepository.softDeleteForCompany(first.id, s.companyId);
    await expect(shipmentTrackingEventRepository.add(row)).resolves.toBeDefined();
  });

  it("the database refuses an unknown source or effect", async () => {
    const s = await newShipment();
    const base = { companyId: s.companyId, shipmentId: s.id, kind: "note", occurredOn: "2026-11-05" };
    await expect(shipmentTrackingEventRepository.add({ ...base, source: "pigeon" })).rejects.toThrow();
    await expect(shipmentTrackingEventRepository.add({ ...base, effect: "maybe" })).rejects.toThrow();
  });

  it("closing exceptions closes only the kinds asked for", async () => {
    const s = await newShipment();
    const base = { companyId: s.companyId, shipmentId: s.id, occurredOn: "2026-11-05", note: "why" };
    await shipmentTrackingEventRepository.add({ ...base, kind: "rolled" });
    await shipmentTrackingEventRepository.add({ ...base, kind: "hold" });
    await shipmentTrackingEventRepository.resolveOpen(s.id, s.companyId, ["rolled"], USER);
    const rows = await eventsOf(s.id);
    expect(rows.find((e) => e.kind === "rolled")?.resolvedAt).not.toBeNull();
    expect(rows.find((e) => e.kind === "hold")?.resolvedAt).toBeNull();
  });

  it("goes with its shipment", async () => {
    const s = await newShipment();
    await shipmentTrackingEventRepository.add({ companyId: s.companyId, shipmentId: s.id, kind: "note", occurredOn: "2026-11-05", note: "x" });
    await db.delete(shipmentTable).where(eq(shipmentTable.id, s.id));
    expect(await eventsOf(s.id)).toEqual([]);
  });
});

describe("the gate's Warehouse Released over a day set in Shipments (council round 4)", () => {
  it("goes over an empty day or the gate's own day, never over a person's day - the plate still goes", async () => {
    const s = await newShipment();
    const replaces = (days: string[]) => ({ warehouseReleasedReplaces: days });
    await shipmentService.update(s.id, s.companyId, { warehouseReleasedDate: "2026-11-18" } as never, USER, undefined, undefined, undefined, replaces([]));
    const dayOf = async () => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, s.id)))[0]!;
    expect((await dayOf()).warehouseReleasedDate).toBe("2026-11-18");
    // The gate's own day (a voided release, restamped): replaced.
    await shipmentService.update(s.id, s.companyId, { warehouseReleasedDate: "2026-11-19" } as never, USER, undefined, undefined, undefined, replaces(["2026-11-18"]));
    expect((await dayOf()).warehouseReleasedDate).toBe("2026-11-19");
    // A day the gate did not write (a person's): kept, the plate written.
    await shipmentService.update(s.id, s.companyId, { warehouseReleasedDate: "2026-11-20", plateNumber: "1AB2345" } as never, USER, undefined, undefined, undefined, replaces(["2026-11-18"]));
    expect(await dayOf()).toMatchObject({ warehouseReleasedDate: "2026-11-19", plateNumber: "1AB2345" });
  });
});
