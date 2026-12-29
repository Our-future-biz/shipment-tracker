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
import { eraseOldHandovers, keepHandover } from "../services/handoverRetention.service";
import { gateMovementTable, type GateHandover } from "../schemas/gateMovement.schema";
import { warehouseExceptionTable } from "../schemas/warehouseException.schema";
import { warehouseImportService } from "../services/warehouseImport.service";
import { shipmentData } from "./shipmentFakes";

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

/**
 * A loose import record, received today, every release line clear: ready for pick-up. Its plate is the announced
 * truck - taken from the shipment (Test Council S5-Q2 (b): a plate only typed on the record at the gate is no
 * announcement; `typedAtGate` makes such a record).
 */
async function readyRecord(c: string, typedAtGate = false) {
  const m = await gateMovementService.create(c, eva, { gateRef: `WCZ${Date.now()}-1`, visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", plate: "1AB 2345", loadInDate: pragueDate(new Date()) });
  const fromShipment = { kind: "plateFromShipment", label: "Plate from shipment: 1AB 2345", at: new Date().toISOString(), by: "Shipments", detail: "1AB 2345" };
  await gateMovementRepository.update(m.id, c, { releaseGates: allOk(m.releaseGates), departureMrn: "26CZ51000012345678", receivedAt: new Date(), ...(typedAtGate ? {} : { events: [...m.events, fromShipment] }) });
  return gateMovementService.get(m.id, c);
}

describe("ready for pick-up on the gate record (S9)", () => {
  it("says what the pick-up waits for, and nothing once every line is clear", async () => {
    const c = company();
    const m = await gateMovementService.create(c, eva, { gateRef: "WCZ2026112601-1", visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001" });
    expect(m.pickupWaitingFor).toBeNull();
    // The day typed by hand receives loose import cargo, as a receipt does (Co-Loading fault 40).
    await gateMovementRepository.update(m.id, c, { loadInDate: pragueDate(new Date()) });
    expect((await gateMovementService.get(m.id, c)).pickupWaitingFor).toEqual(expect.arrayContaining(["B/L / release order", "Customs"]));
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
    // S5-16: the truck that took the cargo is on the record's OUT leg and its plate, not the announced one.
    expect(released.plate).toBe("5EF 0000");
    expect(released.transportLegs.find((l) => l.leg === "OUT")?.plate).toBe("5EF 0000");
  });

  it("does not take a plate typed on the record at the gate for an announced truck (Test Council S5-Q2 (b))", async () => {
    const c = company();
    const m = await readyRecord(c, true);
    expect(m.announcedPlates).toEqual([]);
    expect((await readyRecord(c)).announcedPlates).toEqual(["1AB 2345"]);
    // Review 5, M4: nothing was announced, but the record notes 1AB 2345 - another truck says why.
    expect(m.notedPlates).toEqual(["1AB 2345"]);
    await expect(gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: { ...HANDOVER, plate: "5EF 0000" } })).rejects.toThrow(/5EF0000 is not the truck noted on this record \(1AB2345\)/);
    const released = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: { ...HANDOVER, plate: "5EF 0000", plateReason: "Replacement truck, haulier confirmed" } });
    expect(released.handover).toMatchObject({ plate: "5EF 0000", plateCheck: "differs", plateNoted: true, plateReason: "Replacement truck, haulier confirmed", signed: true });
    // The truck noted is the one that came: no reason, and the record says that none was announced.
    const same = await readyRecord(c, true);
    const out = await gateMovementService.stamp(same.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    expect(out.handover).toMatchObject({ plateCheck: "not_announced", plateReason: "" });
  });

  // Review 5, M3: the retention must not erase a release proof a claim may need.
  it("keeps a hand-over a manager marked for a claim past its 12 months, and erases it once the mark is taken off", async () => {
    const c = company();
    const m = await readyRecord(c);
    const released = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    // Released 13 months ago.
    const longAgo = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await db.update(gateMovementTable).set({ handover: { ...(released.handover as never as GateHandover), signature: SIGNATURE, at: longAgo } }).where(eq(gateMovementTable.id, m.id));
    await expect(keepHandover(m.id, c, eva, "user", true, "Consignee disputes who took it")).rejects.toMatchObject({ code: "permission_denied" });
    await keepHandover(m.id, c, petr, "manager", true, "Consignee disputes who took it");
    await eraseOldHandovers();
    const kept = await gateMovementService.get(m.id, c);
    expect(kept.handover).toMatchObject({ driver: "Jan Novák", idLast: "1234", signature: SIGNATURE, keptForClaim: { reason: "Consignee disputes who took it" } });
    expect(kept.events.at(-1)).toMatchObject({ kind: "handoverKept", detail: "Consignee disputes who took it" });
    await keepHandover(m.id, c, petr, "manager", false, "Claim settled 12.11.");
    await eraseOldHandovers();
    const erased = await gateMovementService.get(m.id, c);
    expect(erased.handover).toMatchObject({ driver: "", idLast: "", signature: "", signed: false, plate: "1AB 2345", at: longAgo });
    expect(erased.handover?.erasedAt).toBeTruthy();
    expect(erased.handover?.keptForClaim ?? null).toBeNull();
    expect(erased.events.find((e) => e.kind === "impRelease")?.detail).toBe("taken by (removed) · 1AB 2345 · ID (removed)");
  });

  it("does not erase while the record has an exception open, or one resolved in the last 12 months (Review 5, M3)", async () => {
    const c = company();
    const m = await readyRecord(c);
    const released = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    const longAgo = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await db.update(gateMovementTable).set({ handover: { ...(released.handover as never as GateHandover), signature: SIGNATURE, at: longAgo } }).where(eq(gateMovementTable.id, m.id));
    await db.insert(warehouseExceptionTable).values({ companyId: c, movementId: m.id, type: "Damaged", pieces: 1, status: "resolved", resolvedAt: new Date() } as never);
    await eraseOldHandovers();
    expect((await gateMovementService.get(m.id, c)).handover).toMatchObject({ driver: "Jan Novák", signature: SIGNATURE });
  });

  // Review of Test Council system-26: a voided release takes its hand-over off the record, and the erasing read the
  // driver's name from the hand-over - the History line kept the name and the ID characters for good.
  it("takes the driver off the History line of a voided WH release once it is 12 months old", async () => {
    const c = company();
    const m = await readyRecord(c);
    await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    await gateAdminService.voidStamp(m.id, c, petr, "manager", "impRelease", "released by mistake");
    // Released and voided 13 months ago.
    const longAgo = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const [row] = await db.select({ events: gateMovementTable.events }).from(gateMovementTable).where(eq(gateMovementTable.id, m.id));
    await db.update(gateMovementTable).set({ events: row!.events.map((e) => (e.kind === "impRelease" ? { ...e, at: longAgo } : e)) }).where(eq(gateMovementTable.id, m.id));
    expect((await gateMovementService.get(m.id, c)).handover).toBeNull();
    await eraseOldHandovers();
    const after = await gateMovementService.get(m.id, c);
    expect(after.events.find((e) => e.kind === "impRelease")?.detail).toBe("taken by (removed) · 1AB 2345 · ID (removed)");
    // A later release of the same record keeps its driver until its own 12 months are over.
    const again = await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: { ...HANDOVER, driver: "Petr Malý", idLast: "9876" } });
    await eraseOldHandovers();
    expect((await gateMovementService.get(again.id, c)).events.filter((e) => e.kind === "impRelease").map((e) => e.detail)).toEqual([
      "taken by (removed) · 1AB 2345 · ID (removed)",
      "taken by Petr Malý · 1AB 2345 · ID …9876",
    ]);
  });

  it("leaves the signature picture out of the lists, and keeps it with the single record (Test Council S5-18)", async () => {
    const c = company();
    const m = await readyRecord(c);
    await gateMovementService.stamp(m.id, c, eva, "impRelease", "user", { requireHandover: true, handover: HANDOVER });
    const listed = (await gateMovementService.list(c)).find((x) => x.id === m.id);
    expect(listed?.handover).toMatchObject({ driver: "Jan Novák", signature: "", signed: true });
    expect((await gateMovementService.get(m.id, c)).handover?.signature).toBe(SIGNATURE);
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

// Review of Test Council system-26 (the reviewers' stickyOverride.test.ts): one manager's override, given while the B/L
// and the PIN lines were clear, stayed in force when either went back to Pending - and let the cargo out past what
// needs a second person.
describe("a one-manager override when a two-person line goes back to Pending", () => {
  /** A linked import record, received, every line clear - the B/L by the shipment's telex release - overridden by one manager. */
  async function overriddenLinked(c: string, s: string) {
    shipmentData.set(s, { tradeDirection: "Import", telexReleaseReceivedDate: "2026-11-20" } as never);
    const [r] = await warehouseImportService.importShipments(c, eva, [s]);
    const id = r!.movementId!;
    const m = await gateMovementService.get(id, c);
    await gateMovementRepository.update(id, c, { releaseGates: allOk(m.releaseGates), receivedAt: new Date(), loadInDate: pragueDate(new Date()), customsMode: "T1", departureMrn: "26CZ51000012345678", departureMrnBy: "Eva" });
    expect(await gateMovementService.override(id, c, petr, "customer known for years")).toMatchObject({ overridden: true, armed: true, overrideRequest: null });
    return id;
  }

  it("is cleared, and said so, when the shipment's telex release is taken off (the B/L follow)", async () => {
    const c = company();
    const s = randomUUID();
    const id = await overriddenLinked(c, s);
    shipmentData.set(s, { tradeDirection: "Import" } as never);
    await gateMovementService.followShipments(c, { id, force: true });
    const after = await gateMovementService.get(id, c);
    expect(after.releaseGates.find((g) => g.g === "B/L / release order")?.s).toBe("Pending");
    expect(after).toMatchObject({ overridden: false, armed: false });
    expect(after.pickupWaitingFor).toContain("B/L / release order");
    expect(after.events.at(-1)).toMatchObject({ kind: "overrideCleared", label: "Supervisor override cleared — B/L / release order went back to Pending; the release gates count again", by: "Shipments" });
    await expect(gateMovementService.stamp(id, c, eva, "impRelease", "user")).rejects.toMatchObject({ code: "failed_precondition" });
    // Now it needs a second person.
    expect((await gateMovementService.override(id, c, petr, "telex confirmed by phone")).overrideRequest).toMatchObject({ lines: ["B/L / release order"] });
  });

  it("is cleared, and said so, when a new pick-up PIN is made", async () => {
    const c = company();
    const s = randomUUID();
    const id = await overriddenLinked(c, s);
    await gateMovementService.generatePickupPin(s, c, petr);
    const after = await gateMovementService.get(id, c);
    expect(after.releaseGates.find((g) => g.g === "Pick-up PIN verified")?.s).toBe("Pending");
    expect(after).toMatchObject({ overridden: false, armed: false });
    expect(after.events.at(-1)).toMatchObject({ kind: "overrideCleared", label: expect.stringMatching(/^Supervisor override cleared — Pick-up PIN verified went back to Pending/) });
  });

  it("stays when the line was Pending already - a second person confirmed it for that very line", async () => {
    const c = company();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Import" } as never);
    const [r] = await warehouseImportService.importShipments(c, eva, [s]);
    const id = r!.movementId!;
    const m = await gateMovementService.get(id, c);
    const gates = allOk(m.releaseGates).map((g) => (g.g === "B/L / release order" ? { ...g, s: "Pending" as const, note: "original or telex awaited" } : g));
    await gateMovementRepository.update(id, c, { releaseGates: gates, receivedAt: new Date(), customsMode: "T1", departureMrn: "26CZ51000012345678", departureMrnBy: "Eva" });
    await gateMovementService.override(id, c, eva, "telex confirmed by phone");
    expect(await gateMovementService.override(id, c, petr, "agreed")).toMatchObject({ overridden: true });
    await gateMovementService.followShipments(c, { id, force: true });
    expect((await gateMovementService.get(id, c)).overridden).toBe(true);
  });

  // Review of Test Council system-26 (finding 13): the override was written whatever happened after it was read.
  it("is not written on release lines that changed after the override read them", async () => {
    const c = company();
    const m = await readyRecord(c);
    const findById = gateMovementRepository.findById.bind(gateMovementRepository);
    const spy = vi.spyOn(gateMovementRepository, "findById").mockImplementationOnce(async (id, companyId) => {
      const read = await findById(id, companyId);
      // A colleague sets the B/L line back to Pending right after the override read the record.
      await gateMovementService.setReleaseGate(id, companyId, eva, "B/L / release order", false);
      return read;
    });
    try {
      await expect(gateMovementService.override(m.id, c, petr, "customer known for years")).rejects.toMatchObject({ code: "aborted" });
    } finally {
      spy.mockRestore();
    }
    expect((await gateMovementService.get(m.id, c)).overridden).toBe(false);
    expect((await gateMovementService.override(m.id, c, petr, "customer known for years")).overrideRequest).toMatchObject({ lines: ["B/L / release order"] });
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
