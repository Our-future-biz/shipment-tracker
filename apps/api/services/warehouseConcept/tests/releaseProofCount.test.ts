import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { defaultReleaseGates, gateMovementService } from "../services/gateMovement.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { stockCountService } from "../services/stockCount.service";
import { warehouseStockService } from "../services/warehouseStock.service";
import { warehouseStockLineTable, warehouseStockMovementTable } from "../schemas/warehouseStock.schema";
import { pragueDate } from "../services/storage";

// Owl Council 2, step 11, part 3, against the warehouse database: who took the cargo at the WH
// release and the two-person override (C12), ready for pick-up on the record (S9), the stock count (W13).

vi.mock("~encore/clients", async () => {
  const { getShipment, releasePassFakes } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn(getShipment), ...releasePassFakes, ...(await import("./shipmentFakes")).shipmentBasicsFake },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    customers: (await import("./shipmentFakes")).customersFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const company = () => randomUUID();
const [eva, petr] = [randomUUID(), randomUUID()];
const allOk = (gates: ReturnType<typeof defaultReleaseGates>) => gates.map((g) => ({ ...g, s: "OK" as const }));
const SIGNATURE = `data:image/png;base64,${"A".repeat(400)}`;
const HANDOVER = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: SIGNATURE };

/** A loose import record, received today, every release line clear: ready for pick-up. Its plate is the announced truck. */
async function readyRecord(c: string) {
  const m = await gateMovementService.create(c, eva, { gateRef: `WCZ${Date.now()}-1`, visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", plate: "1AB 2345", loadInDate: pragueDate(new Date()) });
  await gateMovementRepository.update(m.id, c, { releaseGates: allOk(m.releaseGates), departureMrn: "26CZ51000012345678", receivedAt: new Date() });
  return gateMovementService.get(m.id, c);
}

describe("ready for pick-up on the gate record (S9)", () => {
  it("says what the pick-up waits for, and nothing once every line is clear", async () => {
    const c = company();
    const m = await gateMovementService.create(c, eva, { gateRef: "WCZ2026112601-1", visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", loadInDate: pragueDate(new Date()) });
    expect(m.pickupWaitingFor).toBeNull();
    await gateMovementRepository.update(m.id, c, { receivedAt: new Date() });
    expect((await gateMovementService.get(m.id, c)).pickupWaitingFor).toEqual(expect.arrayContaining(["B/L / release order", "Customs"]));
    expect((await readyRecord(c)).pickupWaitingFor).toEqual([]);
  });
});

describe("who took the cargo (C12)", () => {
  it("is asked of the WH release, kept on the record and in its history, and taken off with the release when it is voided", async () => {
    const c = company();
    const m = await readyRecord(c);
    await expect(gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true })).rejects.toThrow(/Say who takes the cargo/);
    await expect(gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: { ...HANDOVER, plate: "5EF 0000" } })).rejects.toThrow(/not a truck announced/);
    const released = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    expect(released.handover).toMatchObject({ driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", plateCheck: "matches", signature: SIGNATURE });
    expect(released.events.find((e) => e.kind === "impRelease")?.detail).toBe("taken by Jan Novák · 1AB 2345 · ID …1234");
    expect(released.pickupWaitingFor).toBeNull();
    const voided = await gateAdminService.voidStamp(m.id, c, petr, "manager", "impRelease", "released by mistake");
    expect(voided.movement.handover).toBeNull();
  });

  it("lets another truck take the cargo with the reason", async () => {
    const c = company();
    const m = await readyRecord(c);
    const released = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: { ...HANDOVER, plate: "5EF 0000", plateReason: "Replacement truck, haulier confirmed" } });
    expect(released.handover).toMatchObject({ plateCheck: "differs", plateReason: "Replacement truck, haulier confirmed" });
  });

  it("needs a second person to override an open B/L line: one asks, another confirms, the log names both", async () => {
    const c = company();
    const m = await gateMovementService.create(c, eva, { gateRef: "WCZ2026112602-1", visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", loadInDate: pragueDate(new Date()) });
    const gates = m.releaseGates.map((g) => (g.g === "B/L / release order" ? g : { ...g, s: "OK" as const }));
    await gateMovementRepository.update(m.id, c, { releaseGates: gates, departureMrn: "26CZ51000012345678" });
    const asked = await gateMovementService.override(m.id, c, eva, "telex confirmed by phone");
    expect(asked).toMatchObject({ overridden: false, armed: false, overrideRequest: { reason: "telex confirmed by phone", lines: ["B/L / release order"] } });
    await expect(gateMovementService.override(m.id, c, eva, "again")).rejects.toThrow(/a second person confirms/);
    const confirmed = await gateMovementService.override(m.id, c, petr, "agreed");
    expect(confirmed).toMatchObject({ overridden: true, armed: true, overrideRequest: null });
    expect(confirmed.overrideLog).toMatch(/asked by .*\(telex confirmed by phone\) · confirmed by/);
  });

  it("is taken back by who asked, or by a manager - not by somebody else", async () => {
    const c = company();
    const m = await gateMovementService.create(c, eva, { gateRef: "WCZ2026112603-1", visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", loadInDate: pragueDate(new Date()) });
    await gateMovementService.override(m.id, c, eva, "telex confirmed by phone");
    await expect(gateMovementService.withdrawOverride(m.id, c, petr, "user")).rejects.toThrow(/Only who asked/);
    expect((await gateMovementService.withdrawOverride(m.id, c, eva, "user")).overrideRequest).toBeNull();
    await expect(gateMovementService.withdrawOverride(m.id, c, eva, "user")).rejects.toThrow(/No override is waiting/);
  });
});

describe("the stock count (W13)", () => {
  it("counts a zone: found, moved, extra and missing - and finishing writes the places found", async () => {
    const c = company();
    await warehouseStockService.createZone(c, { code: "A", name: "Racks", bays: 10, capacity: 40 });
    const here = await warehouseStockService.createStockLine(c, { job: "WCZ0001", receivedAt: "2026-11-20", location: "A-01-1", pieces: 2 });
    const moved = await warehouseStockService.createStockLine(c, { job: "WCZ0002", receivedAt: "2026-11-20", location: "A-02-1", pieces: 3 });
    const gone = await warehouseStockService.createStockLine(c, { job: "WCZ0003", receivedAt: "2026-11-20", location: "A-03-1", pieces: 1 });
    const elsewhere = await warehouseStockService.createStockLine(c, { job: "WCZ0004", receivedAt: "2026-11-20", location: "B-01-1", pieces: 4 });
    await expect(stockCountService.start(c, eva, "Q")).rejects.toThrow(/There is no zone Q/);
    const count = await stockCountService.start(c, eva, "a");
    expect(count.zone).toBe("A");
    expect(count.expected.map((e) => e.job)).toEqual(["WCZ0001", "WCZ0002", "WCZ0003"]);
    // Starting again opens the zone's count under way.
    expect((await stockCountService.start(c, petr, "A")).id).toBe(count.id);
    await stockCountService.scan(count.id, c, eva, { code: "wcz0001", location: "A-01-1" });
    await stockCountService.scan(count.id, c, eva, { code: "WCZ0002", location: "A-07-2" });
    await stockCountService.scan(count.id, c, eva, { code: "WCZ0004", location: "A-09" });
    const scanned = await stockCountService.scan(count.id, c, eva, { code: "NOPE", location: "A-09" });
    expect(scanned.summary).toMatchObject({ expected: 3, counted: 2, found: 1, moved: 1, extra: 1, unknown: 1 });
    expect(scanned.summary.missing.map((m) => m.job)).toEqual(["WCZ0003"]);
    const finished = await stockCountService.finish(count.id, c, eva);
    expect(finished).toMatchObject({ placesCorrected: 2 });
    expect(finished.finishedAt).not.toBeNull();
    const locations = await db.select({ id: warehouseStockLineTable.id, location: warehouseStockLineTable.location }).from(warehouseStockLineTable).where(eq(warehouseStockLineTable.companyId, c));
    const at = (id: string) => locations.find((l) => l.id === id)?.location;
    expect([at(here.id), at(moved.id), at(gone.id), at(elsewhere.id)]).toEqual(["A-01-1", "A-07-2", "A-03-1", "A-09"]);
    const transfers = await db.select().from(warehouseStockMovementTable).where(eq(warehouseStockMovementTable.companyId, c));
    expect(transfers.map((t) => [t.type, t.job, t.fromLocation, t.toLocation, t.reference]).sort()).toEqual([
      ["Transfer", "WCZ0002", "A-02-1", "A-07-2", "Stock count of zone A"],
      ["Transfer", "WCZ0004", "B-01-1", "A-09", "Stock count of zone A"],
    ]);
    await expect(stockCountService.scan(count.id, c, eva, { code: "WCZ0001", location: "A-01-1" })).rejects.toThrow(/finished/);
    await expect(stockCountService.finish(count.id, c, eva)).rejects.toThrow(/finished already/);
    // A new count of the zone can start now.
    expect((await stockCountService.start(c, eva, "A")).id).not.toBe(count.id);
  });

  it("leaves a line moved by somebody meanwhile where they put it", async () => {
    const c = company();
    const line = await warehouseStockService.createStockLine(c, { job: "WCZ0010", receivedAt: "2026-11-20", location: "C-01", pieces: 2 });
    const count = await stockCountService.start(c, eva, "C");
    await stockCountService.scan(count.id, c, eva, { code: "WCZ0010", location: "C-05" });
    await warehouseStockService.updateStockLine(line.id, c, { location: "D-01" });
    expect((await stockCountService.finish(count.id, c, eva)).placesCorrected).toBe(0);
    const [row] = await db.select().from(warehouseStockLineTable).where(eq(warehouseStockLineTable.id, line.id));
    expect(row!.location).toBe("D-01");
  });
});
