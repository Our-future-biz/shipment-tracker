import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementService } from "../services/gateMovement.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { containerService } from "../services/container.service";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { warehouseContainerPositionTable, warehouseContainerTable } from "../schemas/warehouseRecords.schema";
import { letUnload } from "./seamHelpers";

vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn(getShipment) },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();
const cp = warehouseContainerPositionTable;

// Old migration 0017's backfill, as shipped (the migrations were squashed into one baseline in December 2026;
// databases created before then ran it, so the state it leaves is still tested here).
const LEGACY_CONTAINER_BACKFILL = `INSERT INTO "warehouse_container_position" ("company_id", "container_id", "movement_id", "task_id", "sequence", "added_by", "created_at", "updated_at")
SELECT DISTINCT ON (c."movement_id") c."company_id", c."id", c."movement_id", m."warehouse_task_id", 1, 'migration', c."created_at", c."created_at"
FROM "warehouse_container" c
JOIN "warehouse_gate_movement" m ON m."id" = c."movement_id" AND m."company_id" = c."company_id" AND m."deleted_at" IS NULL
WHERE c."deleted_at" IS NULL AND c."movement_id" IS NOT NULL
ORDER BY c."movement_id", c."created_at", c."id"
ON CONFLICT DO NOTHING`;

describe("one container, many positions", () => {
  it("lists a container with its houses, and each house shows its container", async () => {
    const c = randomUUID();
    const res = await warehouseImportService.importShipments(c, user, [randomUUID(), randomUUID()]);
    const ids = res.map((r) => r.movementId!);
    const box = await records.createContainer(c, { number: "msku 1", equipment: "40' HC", direction: "Unloading", vessel: "MSC ANNA", voyage: "042W", mblNumber: "MEDU123" }, user);
    expect(box).toMatchObject({ kind: "import", status: "Expected", positions: [], vessel: "MSC ANNA", mblNumber: "MEDU123" });
    const full = await containerService.addPositions(box.id, c, user, ids);
    expect(full.positions.map((p) => [p.movementId, p.sequence, p.stage])).toEqual([
      [ids[0], 1, "expected"],
      [ids[1], 2, "expected"],
    ]);
    const [listed] = await records.listContainers(c);
    expect(listed!.positions).toHaveLength(2);
    const m = await gateMovementService.get(ids[0]!, c);
    expect(m.container).toMatchObject({ id: box.id, number: "MSKU 1", kind: "import", status: "Expected", tallyOutcome: "" });
    expect(m.containers).toEqual([{ id: box.id, number: "MSKU 1", type: "40' HC" }]);
    // Direction is locked while the position is in a container.
    await expect(gateMovementService.update(ids[0]!, c, user, { visit: "příjem" })).rejects.toThrow(/in container MSKU 1/);
    // An inbound position does not belong in an import container.
    const inbound = await gateMovementService.create(c, user, { gateRef: "IN-1", handling: "Export", visit: "příjem" });
    await expect(containerService.addPositions(box.id, c, user, [inbound.id])).rejects.toThrow(/inbound cargo/);
    // The container's direction cannot change while it has houses; deleting it takes them out.
    await expect(records.updateContainer(box.id, c, { direction: "Loading" })).rejects.toThrow(/direction cannot change/);
    await records.deleteContainer(box.id, c);
    expect((await gateMovementService.get(ids[0]!, c)).container).toBeNull();
  });

  it("the register form's position becomes the first house; a deleted position leaves the plan", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "WCZ-R", handling: "Import", visit: "výdej" });
    const box = await records.createContainer(c, { movementId: m.id, number: "TGHU 1" }, user);
    expect(box).toMatchObject({ direction: "Unloading", movementId: m.id });
    expect(box.positions.map((p) => p.movementId)).toEqual([m.id]);
    await expect(records.createContainer(c, { movementId: m.id, number: "TGHU 2" }, user)).rejects.toThrow(/already in container TGHU 1/);
    await expect(records.createContainer(c, { movementId: m.id, number: "TGHU 3", direction: "Loading" }, user)).rejects.toThrow(/belongs in an import/);
    await gateMovementService.remove(m.id, c, user);
    expect((await containerService.detail(box.id, c)).positions).toEqual([]);
  });

  it("refuses removing a tallied house and archiving its position until the tally is voided", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
    const id = r!.movementId!;
    const box = await records.createContainer(c, { number: "CAIU 9", direction: "Unloading" }, user);
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await containerService.tally(box.id, c, user, "user", id, { outcome: "not_arrived", reason: "not on the truck" });
    await expect(containerService.removePosition(box.id, c, user, id)).rejects.toThrow(/tallied/);
    await expect(gateAdminService.archive(id, c, user, "manager", "x")).rejects.toThrow(/tallied in container CAIU 9/);
    await containerService.voidTally(box.id, c, user, "manager", id, "mistake");
    await gateAdminService.archive(id, c, user, "manager", "duplicate");
    expect((await containerService.detail(box.id, c)).events.at(-1)!.kind).toBe("removedFromContainer");
  });

  it("keeps old one-position containers working: the migration links them, surveys still see every container", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "WCZ-L", handling: "Import", visit: "výdej", loadInDate: "2026-10-01" });
    // Two containers registered the old way (movement_id only, no house link).
    const [a] = await db.insert(warehouseContainerTable).values({ companyId: c, movementId: m.id, number: "OLD 1", equipment: "20' DV", createdAt: new Date(Date.now() - 60_000) }).returning();
    const [b] = await db.insert(warehouseContainerTable).values({ companyId: c, movementId: m.id, number: "OLD 2", equipment: "40' DV" }).returning();
    expect((await gateMovementService.get(m.id, c)).containers.map((x) => x.number)).toEqual(["OLD 1", "OLD 2"]);

    // The backfill that databases created before the December 2026 baseline ran (old migration 0017).
    await db.execute(sql.raw(LEGACY_CONTAINER_BACKFILL));
    const links = await db.select().from(cp).where(and(eq(cp.companyId, c), isNull(cp.deletedAt)));
    expect(links.map((l) => [l.containerId, l.movementId, l.addedBy])).toEqual([[a!.id, m.id, "migration"]]);

    const item = await gateMovementService.get(m.id, c);
    expect(item.containers.map((x) => x.number)).toEqual(["OLD 1", "OLD 2"]);
    expect(item.container).toMatchObject({ number: "OLD 1" });
    // A migrated one-position container keeps the received date typed by hand (no tally needed).
    expect(item.lifecycle.stage).toBe("in_warehouse");
    expect(item.storage.startSource).toBe("loadInDate");
    // (Moved earlier: later is storage given away, a manager's call.)
    expect((await gateMovementService.update(m.id, c, user, { loadInDate: "2026-09-30" })).loadInDate).toBe("2026-09-30");
    expect(b).toBeTruthy();
  });
});

// The register form's writes are one transaction each, with the container locked first: a race
// leaves no container without its house, no house lost on a relink, no stamped container deleted.
describe("register form writes at the same moment", () => {
  it("two containers registered for one position at once: one wins, the other leaves no container behind", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "WCZ-RACE", handling: "Import", visit: "výdej" });
    const race = await Promise.allSettled([
      records.createContainer(c, { movementId: m.id, number: "RACE 1" }, user),
      records.createContainer(c, { movementId: m.id, number: "RACE 2" }, user),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String((race.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/already in container|same moment/);
    // Before, the loser's container was created first and its house refused after: it stayed, empty.
    const listed = await records.listContainers(c);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.positions.map((p) => p.movementId)).toEqual([m.id]);
  });

  it("two relinks to one position at once: the loser keeps its own house", async () => {
    const c = randomUUID();
    const [a, b, x] = await Promise.all(
      ["WCZ-A", "WCZ-B", "WCZ-X"].map((gateRef) => gateMovementService.create(c, user, { gateRef, handling: "Import", visit: "výdej" })),
    );
    const boxA = await records.createContainer(c, { movementId: a!.id, number: "BOX A" }, user);
    const boxB = await records.createContainer(c, { movementId: b!.id, number: "BOX B" }, user);
    const race = await Promise.allSettled([
      records.updateContainer(boxA.id, c, { movementId: x!.id }, user),
      records.updateContainer(boxB.id, c, { movementId: x!.id }, user),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [winner, loser] = race[0]!.status === "fulfilled" ? [boxA, boxB] : [boxB, boxA];
    const own = loser.id === boxA.id ? a!.id : b!.id;
    expect((await containerService.detail(winner.id, c)).positions.map((p) => p.movementId)).toEqual([x!.id]);
    // Before, its old house was taken out and the form saved in transactions of their own, then the
    // new house refused: the container pointed at the position it never got, with no house at all.
    const kept = await containerService.detail(loser.id, c);
    expect(kept).toMatchObject({ movementId: own });
    expect(kept.positions.map((p) => p.movementId)).toEqual([own]);
  });

  it("a delete and a gate-in at once: never a deleted container with a stamp", async () => {
    const c = randomUUID();
    const box = await records.createContainer(c, { number: "DEL 1", direction: "Unloading" }, user);
    const [deleted, stamped] = await Promise.allSettled([records.deleteContainer(box.id, c), containerService.stamp(box.id, c, user, "user", "gateIn")]);
    // One of them goes first; the other sees it (refused as stamped, or finds no container).
    expect([deleted.status, stamped.status].sort()).toEqual(["fulfilled", "rejected"]);
    const [row] = await db.select().from(warehouseContainerTable).where(eq(warehouseContainerTable.id, box.id));
    expect(!!row!.deletedAt && !!row!.gateInAt).toBe(false);
  });
});
