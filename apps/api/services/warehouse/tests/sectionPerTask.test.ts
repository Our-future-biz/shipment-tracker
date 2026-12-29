import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { warehouseSectionTable } from "../schemas/warehouseSection.schema";
import { warehouseService } from "../services/warehouse.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementService } from "../services/gateMovement.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { readPickup } from "../services/pickupPin";

// The shipments service as the tests see it; its chat records each remeasurement notice posted.
const notices = vi.hoisted(() => ({ posted: [] as { shipmentId: string; remeasured: unknown; comparedWith: string; source: string; note?: string }[], fail: null as Error | null }));
vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: {
      shipmentUpdate: vi.fn(async () => ({})),
      shipmentGet: vi.fn(getShipment),
      _internalShipmentRemeasureNotice: vi.fn(async (req: { shipmentId: string; remeasured: unknown; comparedWith: string; source: string; note?: string }) => {
        if (notices.fail) throw notices.fail;
        notices.posted.push(req);
        return { commentId: randomUUID(), tagged: ["pic@firma.cz"] };
      }),
    },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();

// The backfill UPDATE exactly as old migration 0015 shipped it (the migrations were squashed into one
// baseline in December 2026; databases created before then ran it). warehouseSectionRepository.backfillTaskIds
// is a copy of it and is checked against it below.
const MIGRATION_0015_BACKFILL = `UPDATE "warehouse_section" s
SET "task_id" = t."id", "updated_at" = now()
FROM "warehouse_task" t
WHERE t."company_id" = s."company_id"
  AND t."deleted_at" IS NULL
  AND t."shipment_id" IS NOT NULL
  AND t."shipment_id"::text = s."shipment_id"::text
  AND s."section" <> 'pickup'
  AND s."task_id" IS NULL
  AND s."deleted_at" IS NULL`;
const migrationBackfill = (): string => MIGRATION_0015_BACKFILL;
type Change = { key: string; value: string; expected: string };
const byTask = (c: string, taskId: string, changes: Change[]) => warehouseService.patchSectionByTask(taskId, "job", c, changes, user);
const byShipment = (c: string, shipmentId: string, changes: Change[]) => warehouseService.patchSection(shipmentId, "job", c, changes, user);

async function linked(c = randomUUID(), shipmentId = randomUUID()) {
  const [r] = await warehouseImportService.importShipments(c, user, [shipmentId]);
  return { c, shipmentId, taskId: r!.taskId!, movementId: r!.movementId! };
}

async function standAlone() {
  const c = randomUUID();
  const { task, movement } = await warehouseImportService.createPosition(c, user, { customer: "Walk-in Ltd" });
  return { c, taskId: task.id, movementId: movement.id };
}

describe("sections stored per position", () => {
  it("works for a stand-alone position: notes, lines and a logged save", async () => {
    const { c, taskId, movementId } = await standAlone();
    expect(await warehouseService.getSectionByTask(taskId, "job", c)).toBeNull();
    const row = await byTask(c, taskId, [
      { key: "notes", value: "two pallets crushed", expected: "" },
      { key: "remeasure_rows", value: JSON.stringify([{ pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250" }]), expected: "" },
    ]);
    expect(row).toMatchObject({ taskId, shipmentId: null, version: 1 });
    expect((await warehouseService.getSectionByTask(taskId, "job", c))!.id).toBe(row.id);
    const m = await gateMovementService.get(movementId, c);
    expect(m.events.at(-1)).toMatchObject({ kind: "sectionSaved", label: "Shipment Details saved: notes, remeasured lines" });
    await expect(warehouseService.getSectionByTask(randomUUID(), "job", c)).rejects.toThrow(/not found/);
    await expect(warehouseService.getSectionByTask(taskId, "job", randomUUID())).rejects.toThrow(/not found/);
  });

  it("lets Shipments keep reading and saving by shipment id: it is the position's row", async () => {
    const { c, shipmentId, taskId } = await linked();
    const saved = await byShipment(c, shipmentId, [{ key: "notes", value: "from Shipments", expected: "" }]);
    expect(saved).toMatchObject({ taskId, shipmentId });
    expect((await warehouseService.getSection(shipmentId, "job", c))!.id).toBe(saved.id);
    const again = await byTask(c, taskId, [{ key: "notes", value: "from the warehouse", expected: "from Shipments" }]);
    expect(again.id).toBe(saved.id);
    expect((await warehouseService.getSection(shipmentId, "job", c))!.data).toMatchObject({ notes: "from the warehouse" });
  });

  it("still reads a legacy row of a shipment with no position, and the position takes it over on its first save", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const legacy = await byShipment(c, shipmentId, [{ key: "notes", value: "legacy", expected: "" }]);
    expect(legacy).toMatchObject({ taskId: null, shipmentId });
    const { taskId } = await linked(c, shipmentId);
    // Before its first save the position shows the shipment's row …
    expect((await warehouseService.getSectionByTask(taskId, "job", c))!.id).toBe(legacy.id);
    expect((await warehouseService.getSection(shipmentId, "job", c))!.id).toBe(legacy.id);
    // … and takes it over (same row, nothing lost).
    const row = await byTask(c, taskId, [{ key: "remeasure_rows", value: "[]", expected: "" }]);
    expect(row).toMatchObject({ id: legacy.id, taskId, data: { notes: "legacy", remeasure_rows: "[]" } });
  });

  it("backfills the position of existing rows (migration 0015), leaving the pick-up keyed to the shipment", async () => {
    const { c, shipmentId, taskId } = await linked();
    await db.insert(warehouseSectionTable).values([
      { companyId: c, shipmentId, section: "job", data: { notes: "old" } },
      { companyId: c, shipmentId, section: "pickup", data: { rows: "[]" } },
    ]);
    await db.execute(sql.raw(migrationBackfill()));
    const rows = await db.select().from(warehouseSectionTable).where(and(eq(warehouseSectionTable.companyId, c)));
    expect(rows.find((r) => r.section === "job")!.taskId).toBe(taskId);
    expect(rows.find((r) => r.section === "pickup")!.taskId).toBeNull();
    // Running it again — or the repository's copy — changes nothing for this company.
    await db.execute(sql.raw(migrationBackfill()));
    await warehouseSectionRepository.backfillTaskIds();
    const again = await db.select().from(warehouseSectionTable).where(and(eq(warehouseSectionTable.companyId, c)));
    expect(again.map((r) => [r.section, r.taskId, r.version]).sort()).toEqual(rows.map((r) => [r.section, r.taskId, r.version]).sort());
    expect((await warehouseService.getSectionByTask(taskId, "job", c))!.data).toEqual({ notes: "old" });
  });

  it("keeps both fields of two first saves at once, and still refuses a stale save", async () => {
    const { c, taskId } = await standAlone();
    await Promise.all([
      byTask(c, taskId, [{ key: "notes", value: "fragile", expected: "" }]),
      byTask(c, taskId, [{ key: "vgm_sent", value: "x", expected: "" }]),
    ]);
    const row = (await warehouseService.getSectionByTask(taskId, "job", c))!;
    // The mark is recorded as the server's: sent at the save, by the caller (unknown to the fake users here).
    expect(row.data).toEqual({ notes: "fragile", vgm_sent: expect.any(String) });
    expect(JSON.parse((row.data as Record<string, string>).vgm_sent!)).toEqual({ timestamp: expect.any(String), note: "", by: "" });
    expect(row.version).toBe(2);
    await expect(byTask(c, taskId, [{ key: "notes", value: "other", expected: "" }])).rejects.toThrow(/Changed meanwhile: notes/);
  });

  it("marks as sent with a resend history; two sends at once both stay", async () => {
    const { c, taskId, movementId } = await standAlone();
    await Promise.all([
      warehouseService.markSent(taskId, "remeasurement", "to the carrier", c, user),
      warehouseService.markSent(taskId, "remeasurement", "again", c, user),
    ]);
    const row = (await warehouseService.getSectionByTask(taskId, "job", c))!;
    const data = row.data as Record<string, unknown>;
    expect(JSON.parse(data.remeasurement_sent as string)).toMatchObject({ timestamp: expect.any(String) });
    expect((data.remeasurement_sent_history as { note: string }[]).map((h) => h.note).sort()).toEqual(["again", "to the carrier"]);
    // A stand-alone position has no shipment and no chat: Operations informed is only recorded.
    notices.posted = [];
    expect((await warehouseService.informOperations(taskId, "", c, user)).tagged).toBeNull();
    expect(notices.posted).toEqual([]);
    const informed = ((await warehouseService.getSectionByTask(taskId, "job", c))!.data as Record<string, string>).inform_operations_sent;
    expect(informed).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await expect(warehouseService.markSent(taskId, "invoice", "", c, user)).rejects.toThrow(/must be one of/);
    const events = (await gateMovementService.get(movementId, c)).events.filter((e) => e.kind === "sectionSent");
    expect(events).toHaveLength(3);
    const summary = (await warehouseService.sectionSummary(c)).find((s) => s.taskId === taskId)!;
    expect(summary).toMatchObject({ hasLines: false, remeasurementSentAt: expect.any(String), operationsInformedAt: informed });
  });

  it("tells the shipment's people when Operations are informed - the saved lines against what the shipment declares - or records nothing", async () => {
    const { c, shipmentId, taskId, movementId } = await linked();
    const lines = JSON.stringify([{ pieces: "11", lengthCm: "120", widthCm: "80", heightCm: "150", weightPerPcKg: "250" }]);
    await byTask(c, taskId, [{ key: "remeasure_rows", value: lines, expected: "" }]);
    notices.posted = [];
    const told = await warehouseService.informOperations(taskId, " 2 crates crushed ", c, user);
    expect(told.tagged).toEqual(["pic@firma.cz"]);
    expect(notices.posted).toEqual([{ shipmentId, remeasured: { colli: 11, weightKg: 2750, volumeCbm: 15.84 }, comparedWith: "declared", source: "warehouse", note: "2 crates crushed", tolerance: 0.05 }]);
    // The company's own tolerance (a warehouse setting) goes with the notice, so the shipment's side judges it the same.
    const informed = (told.row.data as Record<string, string>).inform_operations_sent;
    expect(informed).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // A notice that cannot be posted takes the record and its History line back with it.
    notices.fail = new Error("chat down");
    await expect(warehouseService.markSent(taskId, "inform_operations", "", c, user)).rejects.toThrow(/could not be posted/);
    notices.fail = null;
    expect(((await warehouseService.getSectionByTask(taskId, "job", c))!.data as Record<string, unknown>).inform_operations_sent).toBe(informed);
    expect(((await warehouseService.getSectionByTask(taskId, "job", c))!.data as Record<string, unknown[]>).inform_operations_sent_history).toHaveLength(1);
    expect((await gateMovementService.get(movementId, c)).events.filter((e) => e.kind === "sectionSent")).toHaveLength(1);
    // Lines that cannot be read are not told as nothing.
    await byTask(c, taskId, [{ key: "remeasure_rows", value: JSON.stringify([{ pieces: "two" }]), expected: lines }]);
    await expect(warehouseService.informOperations(taskId, "", c, user)).rejects.toThrow(/cannot be read: Line 1: Qty is not a number/);
    // It is no field a save may write: only Inform Operations, which tells them.
    await expect(byTask(c, taskId, [{ key: "inform_operations_sent", value: "2026-11-05T10:00:00Z", expected: informed }])).rejects.toThrow(/Unknown field/);
  });

  it("informs Operations by shipment id: the position's when it has one, else the shipment's own, compared with its dimension lines either way", async () => {
    const { c, shipmentId, taskId } = await linked();
    notices.posted = [];
    // No saved lines: nothing to tell, nothing posted or recorded (owner decision D12: it posted "— colli · — kg · — CBM").
    await expect(warehouseService.informOperationsByShipment(shipmentId, "", c, user)).rejects.toThrow(/Save remeasured lines first/);
    expect(notices.posted).toEqual([]);
    expect(((await warehouseService.getSectionByTask(taskId, "job", c))?.data as Record<string, unknown> | undefined)?.inform_operations_sent).toBeUndefined();
    const line = JSON.stringify([{ pieces: "1", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "10" }]);
    await byTask(c, taskId, [{ key: "remeasure_rows", value: line, expected: "" }]);
    const viaPosition = await warehouseService.informOperationsByShipment(shipmentId, "", c, user);
    expect(viaPosition.row.taskId).toBe(taskId);
    // That page holds the lines against Cargo Details, so the chat and the Alert do too (SH31-4927).
    expect(notices.posted.map((n) => n.comparedWith)).toEqual(["dimensions"]);
    const alone = randomUUID();
    await expect(warehouseService.informOperationsByShipment(alone, "", c, user)).rejects.toThrow(/Save remeasured lines first/);
    await byShipment(c, alone, [{ key: "remeasure_rows", value: line, expected: "" }]);
    const own = await warehouseService.informOperationsByShipment(alone, "", c, user);
    expect(own).toMatchObject({ row: { taskId: null, shipmentId: alone }, tagged: ["pic@firma.cz"] });
    expect(notices.posted.at(-1)).toMatchObject({ shipmentId: alone, remeasured: { colli: 1, weightKg: 10, volumeCbm: 1 }, comparedWith: "dimensions", source: "warehouse" });
    await expect(warehouseService.informOperationsByShipment("nope", "", c, user)).rejects.toThrow(/Not a shipment id/);
  });

  it("gives the remeasurement worklist the lines saved per position", async () => {
    const { c, taskId } = await standAlone();
    await byTask(c, taskId, [{ key: "remeasure_rows", value: JSON.stringify([{ pieces: "1" }, { pieces: "2" }]), expected: "" }]);
    expect((await warehouseService.sectionSummary(c)).find((s) => s.taskId === taskId)).toMatchObject({
      hasLines: true,
      lineCount: 2,
      linesSavedAt: expect.any(String),
      remeasurementSentAt: null,
    });
  });

  it("keeps the pick-up section and its PIN keyed to the shipment", async () => {
    const { c, shipmentId, taskId } = await linked();
    await gateMovementService.generatePickupPin(shipmentId, c, user);
    const pickup = (await warehouseService.getSection(shipmentId, "pickup", c))!;
    expect(pickup.taskId).toBeNull();
    expect(readPickup(pickup.data).pinHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await warehouseService.getSectionByTask(taskId, "pickup", c))!.id).toBe(pickup.id);
    await expect(warehouseService.patchSectionByTask(taskId, "pickup", c, [{ key: "pin", value: "1", expected: "" }])).rejects.toThrow(/not saved field by field/);
  });

  it("lets a shipment imported again take over the notes of its removed position", async () => {
    const { c, shipmentId, taskId } = await linked();
    await byTask(c, taskId, [{ key: "notes", value: "kept", expected: "" }]);
    await gateAdminService.removePosition(taskId, c, user, "user");
    expect((await warehouseService.getSection(shipmentId, "job", c))!.data).toMatchObject({ notes: "kept" });
    const again = await linked(c, shipmentId);
    expect(again.taskId).not.toBe(taskId);
    expect((await warehouseService.getSectionByTask(again.taskId, "job", c))!.data).toMatchObject({ notes: "kept" });
    expect(await byTask(c, again.taskId, [{ key: "notes", value: "new", expected: "kept" }])).toMatchObject({ taskId: again.taskId });
  });
});
