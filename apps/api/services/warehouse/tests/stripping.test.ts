import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementService } from "../services/gateMovement.service";
import { containerService } from "../services/container.service";
import { reweighService } from "../services/reweigh.service";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { warehouseStockLineTable as warehouseStockTable } from "../schemas/warehouseStock.schema";
import { warehouseContainerPositionTable, warehouseContainerTable } from "../schemas/warehouseRecords.schema";
import { letUnload } from "./seamHelpers";
import { shipmentDayNow, takeBackCalls } from "./shipmentFakes";
import { pragueDate } from "../services/storage";

const { shipmentUpdate, exceptionNotice } = vi.hoisted(() => ({
  shipmentUpdate: vi.fn(async (_req: Record<string, unknown>, _opts?: unknown) => ({})),
  // The shipment's people told of an exception (Owl Council 2, W3 / S4): Shipments' internal call.
  exceptionNotice: vi.fn(async (_req: Record<string, unknown>, _opts?: unknown) => ({ posted: true })),
}));
vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate, shipmentGet: vi.fn(getShipment), _internalWarehouseExceptionNotice: exceptionNotice, ...(await import("./shipmentFakes")).takeBackFake },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();
const outboxOf = (movementId: string) => db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, movementId)).orderBy(shipmentOutboxTable.createdAt, shipmentOutboxTable.id);

// An import container with `n` houses: outgoing (výdej) LCL positions linked to shipments, 10 pieces each.
async function importContainer(n = 2) {
  const c = randomUUID();
  const shipmentIds = Array.from({ length: n }, () => randomUUID());
  const res = await warehouseImportService.importShipments(c, user, shipmentIds);
  const houses = res.map((r, i) => ({ id: r.movementId!, ref: r.ref, shipmentId: shipmentIds[i]! }));
  for (const h of houses) await gateMovementRepository.update(h.id, c, { colli: 10, weightKg: 1000 });
  const box = await records.createContainer(c, { number: "MSKU 611 902-7", equipment: "40' HC", direction: "Unloading" }, user);
  await containerService.addPositions(box.id, c, user, houses.map((h) => h.id));
  return { c, box, houses };
}

beforeEach(() => {
  shipmentUpdate.mockReset();
  shipmentUpdate.mockImplementation(async () => ({}));
  exceptionNotice.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("import stripping tally", () => {
  // Owl Council 2, W6: an import house is no longer held for the scale (thirty houses meant thirty trips to it).
  it("refuses a tick before the container gate-in, and ticks an LCL house without a re-weigh", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await expect(containerService.tally(box.id, c, user, "user", h.id, { outcome: "received" })).rejects.toThrow(/gate-in first/);
    await expect(reweighService.record(h.id, c, user, { weighedKg: 990 })).rejects.toThrow(/not arrived yet/);
    expect(await outboxOf(h.id)).toEqual([]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    const before = await gateMovementService.get(h.id, c);
    expect(before).toMatchObject({ needsReweigh: false, mayReweigh: true });
    expect((await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 })).outcome).toBe("done");
    // It can still be weighed when the paperwork looks wrong.
    expect((await reweighService.record(h.id, c, user, { weighedKg: 990 })).movement.reweigh).toMatchObject({ weighedKg: 990 });
  });

  it("ticks a house received: received date (Prague day), storage start, write-back with the WCZ ref", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    // Sent at 00:30 Prague on 15 Oct, ticked at 23:50 on 14 Oct.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-14T22:30:00Z"));
    await containerService.stamp(box.id, c, user, "manager", "gateIn", { recordedAt: "2026-10-14T21:00:00Z", clientRequestId: randomUUID() });
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1010, recordedAt: "2026-10-14T22:05:00Z", clientRequestId: randomUUID() });
    const res = await containerService.tally(box.id, c, user, "manager", h.id, { outcome: "received", pieces: 10, location: "A-12" }, { recordedAt: "2026-10-14T21:50:00Z", clientRequestId: randomUUID() });
    vi.useRealTimers();
    expect(res.outcome).toBe("done");
    expect(res.suggestException).toBeNull();
    const m = await gateMovementService.get(h.id, c);
    expect(m).toMatchObject({ receivedAt: "2026-10-14T21:50:00.000Z", loadInDate: "2026-10-14", status: "In Warehouse" });
    expect(m.storage).toMatchObject({ started: true, startDate: "2026-10-14", startSource: "tally" });
    expect(m.lifecycle.stage).toBe("in_warehouse");
    expect(m.container).toMatchObject({ number: "MSKU 611 902-7", tallyOutcome: "received", tickedAt: "2026-10-14T21:50:00.000Z" });
    const owed = await outboxOf(h.id);
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({ kind: "received", stamp: "tally", payload: { warehouseReceivedDate: "2026-10-14", warehouseReference: h.ref } });
    expect(shipmentUpdate).toHaveBeenCalledWith(
      { shipmentId: h.shipmentId, warehouseReceivedDate: "2026-10-14", warehouseReference: h.ref },
      { authData: { userID: user, companyID: c, role: "user", appWrite: true } },
    );
    // The first tick starts the stripping; the house's received date is the tally's now.
    expect(res.container).toMatchObject({ status: "Stripped", strippingStartedAt: "2026-10-14T21:50:00.000Z" });
    await expect(gateMovementService.update(h.id, c, user, { loadInDate: "2026-10-10" })).rejects.toThrow(/set by the stripping tally/);
  });

  it("answers a replay and a second clerk without ticking twice", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    const req = { clientRequestId: randomUUID() };
    const [a, b] = await Promise.all([
      containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 }, req),
      containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 }, req),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(["already_done", "done"]);
    // A second clerk who says the same is answered, and nothing more is written.
    const same = await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received" }, { clientRequestId: randomUUID() });
    expect(same).toMatchObject({ outcome: "done_by_someone_else", notice: expect.stringMatching(/^The house was already tallied \(Received\)/) });
    await expect(containerService.tally(box.id, c, user, "user", h.id, { outcome: "received" })).rejects.toThrow(/already tallied/);
    expect(await outboxOf(h.id)).toHaveLength(1);
    const m = await gateMovementService.get(h.id, c);
    expect(m.events.filter((e) => e.kind === "tallyReceived")).toHaveLength(1);
    expect(m.openExceptions).toBe(0);
  });

  // Owl Council 2, T7: one phone said Received, the other Short, and the record kept one - the shortage dispute.
  it("keeps a second count that differs beside the first, with an exception that holds the cargo", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 }, { clientRequestId: randomUUID() });
    const req = { clientRequestId: randomUUID() };
    await expect(containerService.tally(box.id, c, user, "user", h.id, { outcome: "short", reason: "I count fewer" }, req)).rejects.toThrow(/enter the colli counted/);
    const second = await containerService.tally(box.id, c, user, "user", h.id, { outcome: "short", pieces: 8, reason: "two cartons missing" }, req);
    expect(second.outcome).toBe("done_by_someone_else");
    expect(second.notice).toMatch(/Your count differs \(Short, 8 colli.*both are kept, and a Short exception of 2 colli holds the cargo/);
    let m = await gateMovementService.get(h.id, c);
    // The first tally stands: received, with its count.
    expect(m.container).toMatchObject({ tallyOutcome: "received", tallyPieces: 10 });
    expect(m.receivedAt).not.toBeNull();
    expect(m.exceptions).toEqual([expect.objectContaining({ type: "Short", pieces: 2, source: "tally", status: "open", note: expect.stringMatching(/^Two counts of this house differ — Received, 10 colli.*; Short, 8 colli/) })]);
    expect(m.events.filter((e) => e.kind === "tallySecondCount")).toEqual([expect.objectContaining({ detail: expect.stringMatching(/^first count: Received, 10 colli.* · second count: Short, 8 colli.* · two cartons missing/) })]);
    expect((await containerService.detail(box.id, c)).events.some((e) => e.kind === "tallySecondCount")).toBe(true);
    // The same second count sent again (a retry from the phone) is kept once.
    const again = await containerService.tally(box.id, c, user, "user", h.id, { outcome: "short", pieces: 8, reason: "two cartons missing" }, req);
    expect(again.notice).toMatch(/Your count was kept beside it/);
    m = await gateMovementService.get(h.id, c);
    expect(m.exceptions).toHaveLength(1);
    expect(m.events.filter((e) => e.kind === "tallySecondCount")).toHaveLength(1);
  });

  it("needs a reason for short / not arrived, suggests the exception and completes the stripping", async () => {
    const { c, box, houses } = await importContainer(2);
    const [a, b] = houses as [(typeof houses)[0], (typeof houses)[0]];
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await expect(containerService.tally(box.id, c, user, "user", a.id, { outcome: "short" })).rejects.toThrow(/reason is required/);
    const short = await containerService.tally(box.id, c, user, "user", a.id, { outcome: "short", pieces: 7, reason: "3 cartons missing" });
    // The tally opens the Short exception itself (Council Outlay 5, decision 11): nothing to suggest.
    expect(short.suggestException).toBeNull();
    expect(short.notice).toMatch(/Exception recorded: Short 3 colli/);
    const held = await gateMovementService.get(a.id, c);
    expect(held.exceptions).toEqual([expect.objectContaining({ type: "Short", pieces: 3, note: "3 cartons missing", source: "tally", container: "MSKU 611 902-7", status: "open" })]);
    expect(short.container.status).toBe("Stripping");
    await expect(containerService.stamp(box.id, c, user, "user", "gateOut")).rejects.toThrow(/1 house not accounted for/);
    // Owl Council 2, W2: a short house is received with the colli that came - its free time starts, the stock
    // line holds the 7, its shipment gets the received date - and the Short exception holds its release.
    expect(short.notice).toMatch(/Received with 7 colli/);
    expect(held).toMatchObject({ status: "In Warehouse", openExceptions: 1 });
    expect(held.receivedAt).not.toBeNull();
    expect(held.storage).toMatchObject({ started: true, startSource: "tally" });
    expect(held.container).toMatchObject({ tallyOutcome: "short", tallyPieces: 7 });
    expect(held.events.find((e) => e.kind === "tallyReceived")).toMatchObject({ label: "Received short — 7 of 10 colli at the stripping tally of container MSKU 611 902-7" });
    // The shipment's people are told of the exception through the outbox, as the one who tallied (W3 / S4).
    const rows = await outboxOf(a.id);
    expect(rows.map((r) => [r.kind, r.status]).sort()).toEqual([["exception", "sent"], ["received", "sent"]]);
    expect(exceptionNotice).toHaveBeenCalledWith(
      { shipmentId: a.shipmentId, type: "Short", pieces: 3, note: "3 cartons missing", container: "MSKU 611 902-7", ref: a.ref, held: true, idempotencyKey: rows.find((r) => r.kind === "exception")!.id },
      { authData: { userID: user, companyID: c, role: "user" } },
    );
    expect(held.events.some((e) => e.kind === "exceptionToldQueued")).toBe(true);
    const [line] = await db.select().from(warehouseStockTable).where(eq(warehouseStockTable.movementId, a.id));
    expect(line).toMatchObject({ pieces: 7 });
    await gateMovementRepository.update(a.id, c, { departureMrn: "26CZ51000012345678", releaseGates: held.releaseGates.map((g) => (g.g === "No open exceptions" ? g : { ...g, s: "OK" as const })) });
    await expect(gateMovementService.stamp(a.id, c, user, "impRelease")).rejects.toThrow(/On hold/);
    // Short is part of the house: no count, none, or all of it is not Short.
    await expect(containerService.tally(box.id, c, user, "user", b.id, { outcome: "short", reason: "x" })).rejects.toThrow(/enter the colli counted/);
    await expect(containerService.tally(box.id, c, user, "user", b.id, { outcome: "short", pieces: 0, reason: "x" })).rejects.toThrow(/Not arrived/);
    await expect(containerService.tally(box.id, c, user, "user", b.id, { outcome: "short", pieces: 10, reason: "x" })).rejects.toThrow(/tick the house Received/);
    const notArrived = await containerService.tally(box.id, c, user, "user", b.id, { outcome: "not_arrived", reason: "not on the manifest" });
    expect(notArrived.container.status).toBe("Stripped");
    expect(notArrived.container.strippingCompletedAt).not.toBeNull();
    const out = await containerService.stamp(box.id, c, user, "user", "gateOut");
    expect(out.container.status).toBe("Gone out");
  });

  it("refuses the WH release of a house not ticked received, and allows it after the tick", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    const row = await gateMovementService.get(h.id, c);
    await gateMovementRepository.update(h.id, c, { releaseGates: row.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    await expect(gateMovementService.stamp(h.id, c, user, "impRelease")).rejects.toThrow(/tick this house off/);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 });
    const released = await gateMovementService.stamp(h.id, c, user, "impRelease");
    expect(released.lifecycle.stage).toBe("left");
    expect(released.storage.stopped).toBe(true);
  });

  it("voids a tally (manager): not received any more, the owed update cancelled and logged", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    shipmentUpdate.mockRejectedValueOnce(new Error("down"));
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 });
    await expect(containerService.voidTally(box.id, c, user, "user", h.id, "wrong house")).rejects.toThrow(/manager/);
    await expect(containerService.voidTally(box.id, c, user, "manager", h.id, " ")).rejects.toThrow(/reason/);
    // The send failed: the shipment holds no day, so the void's quiet ask to Shipments finds nothing.
    shipmentDayNow.set(`${h.shipmentId}:received`, "");
    const res = await containerService.voidTally(box.id, c, user, "manager", h.id, "wrong house");
    expect(res.notice).toBe("");
    const m = await gateMovementService.get(h.id, c);
    expect(m).toMatchObject({ receivedAt: null, loadInDate: "", status: "Expected" });
    expect(m.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["tallyVoided", "shipmentUpdateCancelled"]));
    expect((await outboxOf(h.id)).map((o) => o.status)).toEqual(["cancelled", "cancelled"]);
    expect(res.container.positions[0]).toMatchObject({ tallyOutcome: "", tickedAt: null });
  });

  // WHC-2477: a house typed received before it was put in the container - the shipment got that day, the tally kept
  // it, and the void gives it back to the position: the shipment keeps it too.
  it("a tally void after a typed received day leaves that day on the shipment", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    const typed = pragueDate(new Date(Date.now() - 2 * 86_400_000));
    await gateMovementRepository.update(h.id, c, { loadInDate: typed });
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 });
    expect((await gateMovementService.get(h.id, c)).loadInDate).toBe(typed);
    shipmentDayNow.set(`${h.shipmentId}:received`, typed);
    const calls = takeBackCalls.length;
    const res = await containerService.voidTally(box.id, c, user, "manager", h.id, "wrong house");
    expect(takeBackCalls.length).toBe(calls);
    expect(shipmentDayNow.get(`${h.shipmentId}:received`)).toBe(typed);
    expect(res.notice).toMatch(/keeps its warehouse received date/);
    const m = await gateMovementService.get(h.id, c);
    expect(m).toMatchObject({ receivedAt: null, loadInDate: typed });
    expect(m.events.at(-1)).toMatchObject({ kind: "shipmentDayKept" });
    expect((await outboxOf(h.id)).filter((r) => r.stamp === "void")).toEqual([]);
  });

  // Owl Council 2, W2: voiding a Short takes back both what it received and the exception it opened.
  it("voids a short tally: not received any more, its Short exception resolved, the stock line gone", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "short", pieces: 6, reason: "4 missing" });
    expect((await gateMovementService.get(h.id, c)).receivedAt).not.toBeNull();
    await containerService.voidTally(box.id, c, user, "manager", h.id, "counted the wrong pallet");
    const m = await gateMovementService.get(h.id, c);
    expect(m).toMatchObject({ receivedAt: null, loadInDate: "", status: "Expected", openExceptions: 0 });
    expect(m.exceptions[0]).toMatchObject({ status: "resolved", resolutionNote: "Tally voided: counted the wrong pallet" });
    expect(m.container).toMatchObject({ tallyOutcome: "", tallyPieces: null });
    const lines = await db.select().from(warehouseStockTable).where(eq(warehouseStockTable.movementId, h.id));
    expect(lines.every((l) => !!l.closedAt || !!l.deletedAt)).toBe(true);
    // Tallied again, in full.
    expect((await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 })).outcome).toBe("done");
  });

  // Test Council S3-04: this test pinned "not changed back" - the gate now takes the day back on the shipment.
  it("takes the received day back on the shipment when a voided tick already reached it", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 });
    const res = await containerService.voidTally(box.id, c, user, "manager", h.id, "wrong house");
    expect(res.notice).toMatch(/was set from this tally: the gate takes it back on the shipment/);
    const after = await gateMovementService.get(h.id, c);
    expect(after.events.slice(-2).map((e) => e.kind)).toEqual(["shipmentDayTakeBack", "shipmentUpdated"]);
    expect(after.events.at(-1)).toMatchObject({ label: "Shipment updated: warehouse received date taken back" });
    expect(after.correctionNeeded).toBeNull();
    const { takeBackCalls } = await import("./shipmentFakes");
    expect(takeBackCalls.filter((x) => x.shipmentId === h.shipmentId)).toEqual([{ shipmentId: h.shipmentId, which: "received", day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
  });

  // Review of step 7: a tick never moves a typed received day later (storage given away, a manager's call).
  it("keeps an earlier typed received date at the tick, and still has it when the tick is voided", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await gateMovementRepository.update(h.id, c, { loadInDate: "2026-10-01" });
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10 });
    const ticked = await gateMovementService.get(h.id, c);
    expect(ticked).toMatchObject({ loadInDate: "2026-10-01", receivedAt: "2026-09-30T22:00:00.000Z" });
    expect(ticked.storage).toMatchObject({ startDate: "2026-10-01", startSource: "tally" });
    expect(ticked.events.find((e) => e.kind === "tallyReceived")?.detail).toMatch(/Received in warehouse 2026-10-01 kept/);
    expect((await outboxOf(h.id))[0]!.payload).toMatchObject({ warehouseReceivedDate: "2026-10-01" });
    await containerService.voidTally(box.id, c, user, "manager", h.id, "wrong house");
    const m = await gateMovementService.get(h.id, c);
    expect(m).toMatchObject({ receivedAt: null, loadInDate: "2026-10-01" });
    expect(m.storage.startSource).toBe("loadInDate");
  });

  it("needs the start of stripping before an import container with no houses gates out", async () => {
    const c = randomUUID();
    const box = await records.createContainer(c, { number: "EMPTY 1", direction: "Unloading" }, user);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await expect(containerService.stamp(box.id, c, user, "user", "gateOut")).rejects.toThrow(/Start the stripping first/);
    await containerService.stamp(box.id, c, user, "user", "strippingStart");
    expect((await containerService.stamp(box.id, c, user, "user", "gateOut")).container.status).toBe("Gone out");
  });

  it("does not tally an old one-position link (inbound or outbound), and it does not hold the gate-out", async () => {
    const c = randomUUID();
    const inbound = await gateMovementService.create(c, user, { gateRef: "WCZ-IN", handling: "Export", visit: "příjem" });
    const outbound = await gateMovementService.create(c, user, { gateRef: "WCZ-OUT", handling: "Import", visit: "výdej", loadInDate: "2026-10-01" });
    for (const m of [inbound, outbound]) {
      // Registered the old way: one position, default direction (Unloading), linked by migration 0017.
      const [box] = await db.insert(warehouseContainerTable).values({ companyId: c, movementId: m.id, number: `OLD ${m.gateRef}`, equipment: "20' DV" }).returning();
      await db.insert(warehouseContainerPositionTable).values({ companyId: c, containerId: box!.id, movementId: m.id, sequence: 1, addedBy: "migration" });
      await containerService.stamp(box!.id, c, user, "user", "gateIn");
      await letUnload(box!.id, c, user);
      await expect(containerService.tally(box!.id, c, user, "user", m.id, { outcome: "received" })).rejects.toThrow(m.visit === "výdej" ? /old container register/ : /inbound cargo/);
      expect((await containerService.stamp(box!.id, c, user, "user", "gateOut")).container.status).toBe("Gone out");
      expect(await outboxOf(m.id)).toEqual([]);
    }
    expect((await gateMovementService.get(outbound.id, c)).loadInDate).toBe("2026-10-01");
  });
});

// Q20 (User Council, 20 Nov): a damaged tick gets the same question a count difference gets.
describe("a tick whose condition is not Good", () => {
  it("asks to record a Damaged exception, opens nothing by itself", async () => {
    const { c, box, houses } = await importContainer(1);
    const h = houses[0]!;
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await letUnload(box.id, c, user);
    await reweighService.record(h.id, c, user, { weighedKg: 1000 });
    const res = await containerService.tally(box.id, c, user, "user", h.id, { outcome: "received", pieces: 10, condition: "Damaged packaging", location: "A-03-2" });
    expect(res.notice).toBe("Damaged packaging — record a Damaged exception?");
    expect(res.suggestException).toBeNull();
    expect((await gateMovementService.get(h.id, c)).exceptions).toEqual([]);
  });
});
