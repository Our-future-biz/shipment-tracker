import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APIError } from "encore.dev/api";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementService } from "../services/gateMovement.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { positionReceiptService } from "../services/positionReceipt.service";
import { reweighService } from "../services/reweigh.service";
import { containerService } from "../services/container.service";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import { pragueDate } from "../services/storage";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { warehouseStockLineTable } from "../schemas/warehouseStock.schema";
import { shipmentDayNow, takeBackCalls } from "./shipmentFakes";

const { shipmentUpdate } = vi.hoisted(() => ({ shipmentUpdate: vi.fn(async (_req: Record<string, unknown>, _opts?: unknown) => ({})) }));
vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate, shipmentGet: vi.fn(getShipment), ...(await import("./shipmentFakes")).takeBackFake },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();
const outboxOf = (movementId: string) => db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, movementId)).orderBy(shipmentOutboxTable.createdAt, shipmentOutboxTable.id);
const lineOf = (c: string, movementId: string) =>
  db.select().from(warehouseStockLineTable).where(and(eq(warehouseStockLineTable.companyId, c), eq(warehouseStockLineTable.movementId, movementId)));

// One outgoing (výdej) LCL position linked to a shipment, 10 pieces, in no container: loose import cargo.
async function loosePosition() {
  const c = randomUUID();
  const shipmentId = randomUUID();
  const [r] = await warehouseImportService.importShipments(c, user, [shipmentId]);
  const id = r!.movementId!;
  await gateMovementRepository.update(id, c, { colli: 10, weightKg: 1000 });
  return { c, id, ref: r!.ref, shipmentId };
}

beforeEach(() => {
  shipmentUpdate.mockReset();
  shipmentUpdate.mockImplementation(async () => ({}));
});

describe("receipt of loose import cargo (Q19)", () => {
  // Owl Council 2, W6: import cargo is no longer held for the scale - weighed only when the paperwork looks wrong.
  it("receives LCL cargo without a re-weigh: date, status, stock location, write-back", async () => {
    const { c, id, ref, shipmentId } = await loosePosition();
    expect(await gateMovementService.get(id, c)).toMatchObject({ needsReweigh: false, mayReweigh: true });
    const res = await positionReceiptService.record(id, c, user, "user", { pieces: 10, condition: "Good", location: "a-03-2" });
    expect(res.outcome).toBe("done");
    expect(res.suggestExceptions).toEqual([]);
    expect(res.movement).toMatchObject({ status: "In Warehouse" });
    expect(res.movement.receivedAt).not.toBeNull();
    expect(res.movement.lifecycle.stage).toBe("in_warehouse");
    const ev = res.movement.events.find((e) => e.kind === "positionReceived");
    expect(ev?.detail).toBe("10 of 10 colli counted · Good · at a-03-2");
    expect((await lineOf(c, id))[0]).toMatchObject({ location: "A-03-2", status: "Available" });
    const owed = await outboxOf(id);
    expect(owed).toEqual([expect.objectContaining({ kind: "received", stamp: "receipt", payload: expect.objectContaining({ warehouseReference: ref }) })]);
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReference: ref }), expect.anything());
    await expect(positionReceiptService.record(id, c, user, "user", { pieces: 10 })).rejects.toThrow(/already received/);
  });

  it("holds the WH release until the receipt; the receipt then starts the clock, counts the stock and keeps its date", async () => {
    const { c, id } = await loosePosition();
    const m = await gateMovementService.get(id, c);
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    // The truck that collects the cargo waits for the receipt on the server too, as the web's steps show it.
    await expect(gateMovementService.stamp(id, c, user, "gateIn")).rejects.toThrow(/Not received yet — record the receipt first/);
    await expect(gateMovementService.stamp(id, c, user, "impRelease")).rejects.toThrow(/Not received yet — record the receipt first/);
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const res = await positionReceiptService.record(id, c, user, "user", { pieces: 9, condition: "Good", location: "b-1" });
    expect(res.movement.storage.startSource).toBe("receipt");
    expect((await lineOf(c, id))[0]).toMatchObject({ pieces: 9, location: "B-1" });
    // A plain typed day (no reason) on a received position comes from a page read before the receipt (S22-028).
    await expect(gateMovementService.update(id, c, user, { loadInDate: "2026-01-02" })).rejects.toThrow(/The position changed meanwhile — reload and try again/);
    await expect(gateMovementService.update(id, c, user, { loadInDate: "2026-01-02" }, "user", "", "came earlier")).rejects.toThrow(/set by the receipt — a manager moves it earlier \(with a reason\) or voids the receipt/);
    // Received: its gate-in is named "Pick-up truck in" (Q19).
    const truck = await gateMovementService.stamp(id, c, user, "gateIn");
    expect(truck.events.at(-1)).toMatchObject({ kind: "gateIn", label: "Pick-up truck in" });
    expect((await gateMovementService.stamp(id, c, user, "impRelease")).impRelease).not.toBeNull();
  });

  it("a Trucking pick-up run bringing the cargo in: plain Gate-in, not waiting for the receipt", async () => {
    const { c, id } = await loosePosition();
    const m = await gateMovementService.get(id, c);
    const run = { leg: "IN" as const, company: "", plate: "", driver: "", phone: "", gateTime: "", source: { kind: "trucking" as const, tripRef: "LCZ1", tripKind: "PICKUP_RUN" } };
    await gateMovementRepository.update(id, c, { transportLegs: [run, ...m.transportLegs.filter((l) => l.leg !== "IN")] });
    const res = await gateMovementService.stamp(id, c, user, "gateIn");
    expect(res.events.at(-1)).toMatchObject({ kind: "gateIn", label: "Gate-in" });
    // The WH release still waits for the receipt.
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    await expect(gateMovementService.stamp(id, c, user, "impRelease")).rejects.toThrow(/Not received yet — record the receipt first/);
  });

  // Review of step 7: Import FCL cargo comes in its container even with no container house here.
  it("a full container (FCL stripping) has no loose-cargo receipt and no wait for one", async () => {
    const { c, id } = await loosePosition();
    await gateMovementRepository.update(id, c, { operationType: "FCL stripping" as const });
    await expect(positionReceiptService.record(id, c, user, "user", { pieces: 10 })).rejects.toThrow(/comes in a container/);
    const m = await gateMovementService.get(id, c);
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    expect((await gateMovementService.stamp(id, c, user, "gateIn")).gateIn).not.toBeNull();
    expect((await gateMovementService.stamp(id, c, user, "impRelease")).impRelease).not.toBeNull();
  });

  // Owl Council 2, W1: every sea LCL import carries its box's container number, and the number alone passed the
  // release's "received" check - a house nobody built on its container left with no count and no storage clock.
  it("a consol house with a container number but no receipt: the truck comes in, the WH release waits until it is received", async () => {
    const { c, id } = await loosePosition();
    await gateMovementRepository.update(id, c, { containerNumber: "MSKU6119027" });
    await expect(positionReceiptService.record(id, c, user, "user", { pieces: 10 })).rejects.toThrow(/has container number MSKU6119027/);
    const m = await gateMovementService.get(id, c);
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    expect((await gateMovementService.stamp(id, c, user, "gateIn")).gateIn).not.toBeNull();
    await expect(gateMovementService.stamp(id, c, user, "impRelease")).rejects.toThrow(/Not received yet — it came in container MSKU6119027/);
    // The release's own UPDATE holds it too, when the check before it is passed by a record read a moment earlier.
    const load = gateMovementRepository.findById.bind(gateMovementRepository);
    // The typed day is today's, whenever the test runs: a fixed day (it was 2026-11-20) ran out of its free time a
    // week later, the release then set "Storage settled" back to Pending on the stored record (reopenStorageLine),
    // and the last release below was refused for that - not for what this test is about.
    const spy = vi.spyOn(gateMovementRepository, "findById").mockImplementationOnce(async (...args) => ({ ...(await load(...args))!, loadInDate: pragueDate(new Date()) }));
    await expect(gateMovementService.stamp(id, c, user, "impRelease")).rejects.toThrow();
    spy.mockRestore();
    expect((await gateMovementService.get(id, c)).impRelease).toBeNull();
    // Received by the typed date (the desk's way), it goes.
    await gateMovementService.update(id, c, user, { loadInDate: pragueDate(new Date()) });
    expect((await gateMovementService.stamp(id, c, user, "impRelease")).impRelease).not.toBeNull();
  });

  // A typed received day put the position in the warehouse on its lifecycle but left its status Expected.
  it("a typed Received in warehouse day sets the status as a receipt does; cleared, it goes back to Expected", async () => {
    const { c, id } = await loosePosition();
    expect((await gateMovementService.get(id, c)).status).toBe("Expected");
    const typed = await gateMovementService.update(id, c, user, { loadInDate: pragueDate(new Date()) });
    expect(typed.status).toBe("In Warehouse");
    const cleared = await gateMovementService.update(id, c, user, { loadInDate: "" }, "manager");
    expect(cleared).toMatchObject({ status: "Expected", loadInDate: "" });
    // A position the gate stamped in stays in the warehouse when the typed day is cleared.
    await gateMovementService.update(id, c, user, { loadInDate: pragueDate(new Date()) });
    await gateMovementRepository.update(id, c, { gateIn: new Date() });
    expect((await gateMovementService.update(id, c, user, { loadInDate: "" }, "manager")).status).toBe("In Warehouse");
  });

  // Owner's decision (run 5): the typed day reaches the shipment as Warehouse Received, so a release request there is
  // not refused as "the warehouse has not received the cargo yet".
  it("sends a typed Received in warehouse day to the linked shipment; a cleared one is taken back", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const day = pragueDate(new Date());
    await gateMovementService.update(id, c, user, { loadInDate: day });
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReceivedDate: day }), expect.anything());
    expect((await outboxOf(id)).map((r) => [r.kind, r.stamp, r.status])).toEqual([["received", "typedDay", "sent"]]);
    const cleared = await gateMovementService.update(id, c, user, { loadInDate: "" }, "manager");
    expect(cleared.events.some((e) => e.kind === "shipmentDayTakeBack")).toBe(true);
    const { takeBackCalls } = await import("./shipmentFakes");
    expect(takeBackCalls.filter((x) => x.shipmentId === shipmentId)).toEqual([{ shipmentId, which: "received", day }]);
  });

  // Review of system-29: only a day changed on a record linked before the save went. Under D6 nobody types Warehouse
  // Received in Shipments, so a record made for the job, or linked to it later, left the shipment without it.
  describe("a typed Received in warehouse day reaches the shipment the record is linked to", () => {
    // A past day, read from the clock once: typed and asserted with the same value.
    const day = pragueDate(new Date(Date.now() - 2 * 86_400_000));

    it("when the record is created already linked", async () => {
      const c = randomUUID();
      const shipmentId = randomUUID();
      const { task } = await warehouseTaskRepository.createForShipment(c, shipmentId);
      const made = await gateMovementService.create(c, user, { warehouseTaskId: task.id, handling: "Import", visit: "výdej", loadInDate: day });
      expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReceivedDate: day, warehouseReference: task.taskId }), expect.anything());
      expect((await outboxOf(made.id)).map((r) => [r.kind, r.stamp, r.status])).toEqual([["received", "typedDay", "sent"]]);
    });

    it("when a record of its own is linked later, or in the same save as the day", async () => {
      const c = randomUUID();
      const shipmentId = randomUUID();
      const own = await gateMovementService.create(c, user, { gateRef: "OWN-TYPED", handling: "Import", visit: "výdej", loadInDate: day });
      expect(shipmentUpdate).not.toHaveBeenCalled();
      const { task } = await warehouseTaskRepository.createForShipment(c, shipmentId);
      await gateMovementService.update(own.id, c, user, { warehouseTaskId: task.id }, "manager");
      expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReceivedDate: day, warehouseReference: task.taskId }), expect.anything());
      // The day typed in the very save that links the record.
      const other = randomUUID();
      const both = await gateMovementService.create(c, user, { gateRef: "OWN-BOTH", handling: "Import", visit: "výdej" });
      const otherTask = (await warehouseTaskRepository.createForShipment(c, other)).task;
      await gateMovementService.update(both.id, c, user, { warehouseTaskId: otherTask.id, loadInDate: day }, "manager");
      expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: other, warehouseReceivedDate: day }), expect.anything());
    });

    it("and is taken back from the shipment the record leaves when it is linked to another", async () => {
      const { c, id, shipmentId } = await loosePosition();
      await gateMovementService.update(id, c, user, { loadInDate: day }, "manager");
      const next = randomUUID();
      const { task } = await warehouseTaskRepository.createForShipment(c, next);
      shipmentUpdate.mockClear();
      const moved = await gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager", "linked to the wrong job");
      expect(takeBackCalls.filter((x) => x.shipmentId === shipmentId)).toEqual([{ shipmentId, which: "received", day }]);
      expect(shipmentUpdate).toHaveBeenCalledTimes(1);
      expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: next, warehouseReceivedDate: day }), expect.anything());
      expect(moved.events.some((e) => e.kind === "shipmentDayTakeBack" && /linked to before/.test(e.detail ?? ""))).toBe(true);
    });
  });

  // Review of system-29: only a typed day moved with a re-link; the day a receipt gave the old shipment stayed there,
  // and the new one never got it (D6: nobody can put either right in Shipments).
  it("takes a receipt's day back from the shipment the record leaves on a re-link, and gives it to the one it joins under the receipt's stamp", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const received = await positionReceiptService.record(id, c, user, "user", { pieces: 10, condition: "Good", location: "A-1" });
    const day = pragueDate(new Date(received.movement.receivedAt!));
    const next = randomUUID();
    const { task } = await warehouseTaskRepository.createForShipment(c, next);
    shipmentUpdate.mockClear();
    const moved = await gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager", "linked to the wrong job");
    expect(takeBackCalls.filter((x) => x.shipmentId === shipmentId)).toEqual([{ shipmentId, which: "received", day }]);
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: next, warehouseReceivedDate: day }), expect.anything());
    expect(moved.events.some((e) => e.kind === "shipmentDayTakeBack" && /the position's receipt, sent to the job the position was linked to before/.test(e.detail ?? ""))).toBe(true);
    expect((await outboxOf(id)).filter((r) => r.shipmentId === next).map((r) => [r.kind, r.stamp, r.status])).toEqual([["received", "receipt", "sent"]]);
    // A void of the receipt now takes the day back from the shipment it joined.
    await positionReceiptService.voidReceipt(id, c, user, "manager", "counted on the wrong position");
    expect(takeBackCalls.filter((x) => x.shipmentId === next)).toEqual([{ shipmentId: next, which: "received", day }]);
  });

  // Re-review 2 of system-29: once released, a re-link took no manager and no reason, yet moved both jobs' D6 dates.
  it("asks a manager and a reason to re-link a released record whose days move with it, and keeps the reason", async () => {
    const { c, id } = await loosePosition();
    await positionReceiptService.record(id, c, user, "user", { pieces: 10, condition: "Good", location: "A-1" });
    await gateMovementRepository.update(id, c, { impRelease: new Date() });
    const { task } = await warehouseTaskRepository.createForShipment(c, randomUUID());
    await expect(gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager")).rejects.toMatchObject({ code: "invalid_argument" });
    const moved = await gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager", "released under the wrong job");
    expect(moved.events.find((e) => e.kind === "shipmentLinkChanged")).toMatchObject({ label: "Warehouse position link changed by a manager", detail: "released under the wrong job" });
  });

  // Re-review 2 of system-29: a re-link cancelled every row of the release's stamp, also the override's line.
  it("leaves what the release still owes the old job besides its day - an override's line - to be sent", async () => {
    const { c, id, shipmentId } = await loosePosition();
    await gateMovementRepository.update(id, c, { impRelease: new Date() });
    await db.transaction((tx) =>
      shipmentOutboxRepository.enqueue(tx, [
        { companyId: c, movementId: id, shipmentId, kind: "override", stamp: "impRelease", payload: { note: "released on prepayment" }, actingUserId: user, actingRole: "manager" },
        { companyId: c, movementId: id, shipmentId, kind: "released", stamp: "impRelease", payload: { warehouseReleasedDate: pragueDate(new Date()) }, actingUserId: user, actingRole: "manager" },
      ]),
    );
    shipmentUpdate.mockRejectedValue(new Error("Shipments is down"));
    const { task } = await warehouseTaskRepository.createForShipment(c, randomUUID());
    await gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager", "released under the wrong job");
    const rows = await outboxOf(id);
    expect(rows.filter((r) => r.shipmentId === shipmentId).map((r) => [r.kind, r.status === "cancelled"])).toEqual([["override", false], ["released", true]]);
  });

  // Round 3: the job a released record joins got the plate of the release, not the one corrected since.
  it("gives the job a released record joins the plate corrected after the release", async () => {
    const { c, id, shipmentId } = await loosePosition();
    await gateMovementRepository.update(id, c, { impRelease: new Date() });
    const day = pragueDate(new Date());
    const row = (kind: "released" | "plate", payload: Record<string, string>) => ({ companyId: c, movementId: id, shipmentId, kind, stamp: "impRelease", payload, actingUserId: user, actingRole: "manager" });
    await db.transaction((tx) => shipmentOutboxRepository.enqueue(tx, [row("released", { warehouseReleasedDate: day, plateNumber: "1AB 2345" }), row("plate", { plateNumber: "9ZZ 9999" })]));
    shipmentUpdate.mockRejectedValue(new Error("Shipments is down"));
    const next = randomUUID();
    const { task } = await warehouseTaskRepository.createForShipment(c, next);
    await gateMovementService.update(id, c, user, { warehouseTaskId: task.id }, "manager", "released under the wrong job");
    const toNext = (await outboxOf(id)).filter((r) => r.shipmentId === next && r.kind === "released");
    expect(toNext.map((r) => [r.stamp, r.payload])).toEqual([["impRelease", { warehouseReleasedDate: day, plateNumber: "9ZZ 9999" }]]);
  });

  // Review of system-27: deleting the record (it has no gate stamp - a typed day is none) left the day it gave the
  // shipment there, and its update still on its way went out after the delete.
  it("takes back the typed Received in warehouse day the shipment got when the record is deleted", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const day = pragueDate(new Date());
    await gateMovementService.update(id, c, user, { loadInDate: day });
    await gateMovementService.remove(id, c, user, "user");
    const { takeBackCalls } = await import("./shipmentFakes");
    expect(takeBackCalls.filter((x) => x.shipmentId === shipmentId)).toEqual([{ shipmentId, which: "received", day }]);
    const archived = await gateMovementRepository.findByIdAny(id, c);
    expect(archived!.events.slice(-3).map((e) => e.kind)).toEqual(["deleted", "shipmentDayTakeBack", "shipmentUpdated"]);
  });

  it("cancels the typed day still on its way to the shipment when the record is deleted", async () => {
    const { c, id, shipmentId } = await loosePosition();
    shipmentUpdate.mockRejectedValue(new Error("Shipments is down"));
    await gateMovementService.update(id, c, user, { loadInDate: pragueDate(new Date()) });
    expect((await outboxOf(id)).map((r) => [r.stamp, r.status])).toEqual([["typedDay", "pending"]]);
    // The day never reached the shipment: the delete asks Shipments quietly about it (the try may have landed), finds nothing.
    shipmentDayNow.set(`${shipmentId}:received`, "");
    await gateMovementService.remove(id, c, user, "user");
    expect((await outboxOf(id)).map((r) => [r.stamp, r.status])).toEqual([["typedDay", "cancelled"], ["void", "cancelled"]]);
  });

  it("takes back the typed day when the position is removed with its record", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const day = pragueDate(new Date());
    await gateMovementService.update(id, c, user, { loadInDate: day });
    const taskId = (await gateMovementService.get(id, c)).warehouseTaskId!;
    await gateAdminService.removePosition(taskId, c, user, "user");
    const { takeBackCalls } = await import("./shipmentFakes");
    expect(takeBackCalls.filter((x) => x.shipmentId === shipmentId)).toEqual([{ shipmentId, which: "received", day }]);
    const archived = await gateMovementRepository.findByIdAny(id, c);
    expect(archived!.events.slice(-2).map((e) => e.kind)).toEqual(["shipmentDayTakeBack", "shipmentUpdated"]);
  });

  // Review of step 7: a receipt never moves a typed received day later (storage given away, a manager's call).
  it("keeps an earlier typed Received in warehouse day: the clock and the shipment keep it", async () => {
    const { c, id } = await loosePosition();
    await gateMovementRepository.update(id, c, { loadInDate: "2026-01-02" });
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const res = await positionReceiptService.record(id, c, user, "user", { pieces: 10, condition: "Good", location: "A-1" });
    expect(res.movement.loadInDate).toBe("2026-01-02");
    expect(res.movement.receivedAt).toBe(new Date("2026-01-01T23:00:00.000Z").toISOString());
    expect(res.movement.storage).toMatchObject({ startDate: "2026-01-02", startSource: "receipt" });
    expect(res.movement.events.find((e) => e.kind === "positionReceived")?.detail).toBe("10 of 10 colli counted · Good · at A-1 · Received in warehouse 2026-01-02 kept");
    expect((await outboxOf(id))[0]!.payload).toMatchObject({ warehouseReceivedDate: "2026-01-02" });
  });

  it("offers Short and Damaged exceptions and answers a replay once", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const req = { pieces: 8, condition: "Damaged packaging", location: "", clientRequestId: randomUUID() };
    const res = await positionReceiptService.record(id, c, user, "user", req);
    expect(res.suggestExceptions).toEqual([
      { type: "Short", pieces: 2 },
      { type: "Damaged", pieces: null },
    ]);
    expect(res.notice).toMatch(/Short 2 colli against the expected 10 — record an exception\? · Damaged packaging — record a Damaged exception\?/);
    const again = await positionReceiptService.record(id, c, user, "user", req);
    expect(again.outcome).toBe("already_done");
    expect((await gateMovementService.get(id, c)).events.filter((e) => e.kind === "positionReceived")).toHaveLength(1);
  });

  it("refuses a house of a container (its tally receives it)", async () => {
    const { c, id } = await loosePosition();
    const box = await records.createContainer(c, { number: "MSKU 611 902-7", equipment: "40' HC", direction: "Unloading" }, user);
    await containerService.addPositions(box.id, c, user, [id]);
    await expect(positionReceiptService.record(id, c, user, "user", { pieces: 10 })).rejects.toThrow(/house of container MSKU 611 902-7/);
    // Test Council S3-05: a receipt with nothing counted is refused by the server too, not only by the phone.
    await expect(positionReceiptService.record(id, c, user, "user", {})).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/^Count the colli first/) });
  });

  // Review of the step 7 fixes: received by its receipt, it is no house a tally would receive again.
  it("refuses to register an import container for cargo its receipt already received", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    await positionReceiptService.record(id, c, user, "user", { pieces: 10 });
    await expect(records.createContainer(c, { number: "MSKU 611 902-7", direction: "Unloading", movementId: id }, user)).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/already received/),
    });
    // No container left behind; the cargo waits for no tally.
    expect(await records.listContainers(c)).toEqual([]);
    expect((await gateMovementService.get(id, c)).container).toBeNull();
    // Nor relinked onto a container registered before.
    const box = await records.createContainer(c, { number: "MSKU 611 902-7", direction: "Unloading" }, user);
    await expect(records.updateContainer(box.id, c, { movementId: id }, user)).rejects.toMatchObject({ code: "failed_precondition" });
    expect((await containerService.detail(box.id, c)).positions).toEqual([]);
  });

  // Review of the step 7 fixes: the desk's typed day and the phone's receipt at the same moment.
  it("refuses a typed Received in warehouse day when a receipt landed since it was read", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const load = gateMovementRepository.findById.bind(gateMovementRepository);
    const spy = vi.spyOn(gateMovementRepository, "findById").mockImplementationOnce(async (...args) => {
      const row = await load(...args);
      // The receipt is committed between the desk's read and its write.
      await positionReceiptService.record(id, c, user, "user", { pieces: 10 });
      return row;
    });
    await expect(gateMovementService.update(id, c, user, { loadInDate: "2026-01-02" })).rejects.toMatchObject({ code: "aborted" });
    spy.mockRestore();
    // The receipt's day stands, as the shipment was told it.
    const m = await gateMovementService.get(id, c);
    expect(m.receivedAt).not.toBeNull();
    expect(m.loadInDate).toBe(pragueDate(new Date(m.receivedAt!)));
    expect(m.storage.startSource).toBe("receipt");
  });

  it("voids the receipt (manager): the typed date it replaced comes back", async () => {
    const { c, id } = await loosePosition();
    await gateMovementRepository.update(id, c, { loadInDate: "2026-01-02" });
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    await positionReceiptService.record(id, c, user, "user", { pieces: 10 });
    await expect(positionReceiptService.voidReceipt(id, c, user, "user", "wrong position")).rejects.toThrow(/manager/);
    const res = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong position");
    expect(res.movement.receivedAt).toBeNull();
    expect(res.movement.loadInDate).toBe("2026-01-02");
    // The receipt's day is the typed one it kept, and the void gives it back to the position: the shipment keeps it
    // too (WHC-2477 - this test pinned the day taken back, which left the position received and the shipment empty).
    expect(res.movement.events.slice(-2).map((e) => e.kind)).toEqual(["positionReceiptVoided", "shipmentDayKept"]);
    expect(res.notice).toMatch(/keeps its warehouse received date 02.01.2026/);
    expect(res.movement.correctionNeeded).toBeNull();
    // Not received any more: the WH release waits for a receipt or the typed date again — here the typed date is back.
    expect(res.movement.storage).toMatchObject({ startDate: "2026-01-02", startSource: "loadInDate" });
  });

  // WHC-2477: the typed day went to the shipment first; the receipt kept it; its void gave it back to the position.
  it("a void after a typed received day leaves that day on the shipment", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const typed = pragueDate(new Date(Date.now() - 2 * 86_400_000));
    await gateMovementService.update(id, c, user, { loadInDate: typed }, "manager");
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReceivedDate: typed }), expect.anything());
    const received = (await positionReceiptService.record(id, c, user, "user", { pieces: 10 })).movement;
    expect(received.loadInDate).toBe(typed);
    shipmentDayNow.set(`${shipmentId}:received`, typed);
    const calls = takeBackCalls.length;
    shipmentUpdate.mockClear();
    const res = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong count");
    expect(res.movement).toMatchObject({ receivedAt: null, loadInDate: typed });
    // Nothing is taken back, and the record and the manager are told the day stays - not that it was set from the receipt.
    expect(takeBackCalls.length).toBe(calls);
    expect((await outboxOf(id)).filter((r) => r.stamp === "void")).toEqual([]);
    expect(shipmentDayNow.get(`${shipmentId}:received`)).toBe(typed);
    expect(res.movement.events.at(-1)).toMatchObject({ kind: "shipmentDayKept", label: "Shipment's warehouse received date stays" });
    expect(res.movement.events.at(-1)!.detail).not.toMatch(/sent to the shipment again/);
    expect(res.notice).toMatch(/keeps its warehouse received date/);
    expect(res.notice).not.toMatch(/takes it back/);
    expect(shipmentUpdate).not.toHaveBeenCalled();
  });

  it("a void after a typed day and a receipt moved earlier sends the typed day to the shipment again", async () => {
    const { c, id, shipmentId } = await loosePosition();
    const typed = pragueDate(new Date(Date.now() - 2 * 86_400_000));
    const earlier = pragueDate(new Date(Date.now() - 4 * 86_400_000));
    await gateMovementService.update(id, c, user, { loadInDate: typed }, "manager");
    await positionReceiptService.record(id, c, user, "user", { pieces: 10 });
    await gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager", "", "came on Monday");
    const calls = takeBackCalls.length;
    shipmentUpdate.mockClear();
    const res = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong position");
    expect(res.movement.loadInDate).toBe(typed);
    expect(takeBackCalls.length).toBe(calls);
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, warehouseReceivedDate: typed }), expect.anything());
    expect((await outboxOf(id)).at(-1)).toMatchObject({ stamp: "typedDay", status: "sent", payload: expect.objectContaining({ warehouseReceivedDate: typed }) });
    expect(res.movement.events.find((e) => e.kind === "shipmentDayKept")!.detail).toMatch(/sent to the shipment again/);
  });

  // Mock council R29: nothing counted is not a receipt.
  it("refuses a receipt of 0 pieces and points to a Short exception", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    await expect(positionReceiptService.record(id, c, user, "user", { pieces: 0 })).rejects.toThrow(/Short exception/);
    expect((await gateMovementService.get(id, c)).receivedAt).toBeNull();
  });

  // Mock council R28: a manager may move the receipt's day earlier, with a reason.
  it("lets a manager move the receipt's day earlier with a reason: clock, log and shipment follow", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const received = (await positionReceiptService.record(id, c, user, "user", { pieces: 10 })).movement;
    const day = received.loadInDate;
    const earlier = pragueDate(new Date(Date.parse(`${day}T12:00:00Z`) - 2 * 86_400_000));
    await expect(gateMovementService.update(id, c, user, { loadInDate: earlier }, "user", "", "came on Monday")).rejects.toThrow(/a manager moves it earlier/);
    await expect(gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager", "", "x")).rejects.toThrow(/Give a reason/);
    await expect(gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager")).rejects.toThrow(/The position changed meanwhile/);
    await expect(gateMovementService.update(id, c, user, { loadInDate: "" }, "manager", "", "typo")).rejects.toThrow(/can't be cleared/);
    shipmentUpdate.mockClear();
    const moved = await gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager", "", "came on Monday");
    expect(moved.loadInDate).toBe(earlier);
    expect(moved.receivedAt).not.toBeNull();
    expect(pragueDate(new Date(moved.receivedAt!))).toBe(earlier);
    expect(moved.storage).toMatchObject({ startDate: earlier });
    // Logged; the shipment's "Shipment updated" follows it once told.
    expect(moved.events.map((e) => e.kind).slice(-2)).toEqual(["storageClockChanged", "shipmentUpdated"]);
    expect(moved.events.at(-2)).toMatchObject({ kind: "storageClockChanged", detail: `was ${day} · reason: came on Monday` });
    expect(await outboxOf(id)).toContainEqual(expect.objectContaining({ kind: "received", stamp: "receipt", payload: expect.objectContaining({ warehouseReceivedDate: earlier }) }));
    // Later again is voiding the receipt.
    await expect(gateMovementService.update(id, c, user, { loadInDate: day }, "manager", "", "back")).rejects.toThrow(/only earlier/);
  });

  // Group recheck S22-030: the move was opened, another manager voided the receipt meanwhile.
  it("refuses moving the receipt's day earlier once the receipt was voided meanwhile", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    const received = (await positionReceiptService.record(id, c, user, "user", { pieces: 10 })).movement;
    const earlier = pragueDate(new Date(Date.parse(`${received.loadInDate}T12:00:00Z`) - 86_400_000));
    await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong position");
    const before = await gateMovementService.get(id, c);
    await expect(gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager", "", "kamion přijel den předem")).rejects.toThrow(
      /The position changed meanwhile — reload and try again/,
    );
    const after = await gateMovementService.get(id, c);
    expect(after.loadInDate).toBe(before.loadInDate);
    expect(after.receivedAt).toBeNull();
  });

  // Mock council S11-2: the receipt voided and done again at another rack.
  it("a receipt done again after a void puts its new location on the stock line", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    await positionReceiptService.record(id, c, user, "user", { pieces: 10, location: "a-03-2" });
    await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong rack");
    await positionReceiptService.record(id, c, user, "user", { pieces: 10, location: "b-02" });
    const lines = await lineOf(c, id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ location: "B-02", status: "Available" });
  });

  // Review of step 7: a second void looks only at the update of the receipt it voids.
  it("a second void does not warn about the update of an earlier receipt voided before", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    await positionReceiptService.record(id, c, user, "user", { pieces: 10 });
    const first = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong count");
    // Its day reached the shipment and is taken back (Test Council S3-04).
    expect(first.movement.events.slice(-2).map((e) => e.kind)).toEqual(["shipmentDayTakeBack", "shipmentUpdated"]);
    // The second receipt's update does not reach the shipment before its void.
    shipmentUpdate.mockRejectedValue(new Error("Shipments is down"));
    await positionReceiptService.record(id, c, user, "user", { pieces: 9 });
    const second = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong count again");
    expect(second.movement.events.slice(-2).map((e) => e.kind)).toEqual(["positionReceiptVoided", "shipmentUpdateCancelled"]);
    expect(second.notice).toBe("");
    // Its update was tried and may have written its day (review, Minor 3): Shipments is asked, quietly - the day is
    // not there (the first void emptied it), so the record gets no line for it and the row is settled.
    expect((await outboxOf(id)).filter((r) => r.stamp === "void").map((r) => r.status).sort()).toEqual(["cancelled", "sent"]);
  });

  // Review of the step 7 fixes: the day a manager moved earlier (R28) reached the shipment from this receipt too.
  it("a void takes the day back when only the manager's move of the receipt's day reached the shipment", async () => {
    const { c, id } = await loosePosition();
    await reweighService.record(id, c, user, { weighedKg: 1000 });
    // The receipt's own update is refused for good ...
    shipmentUpdate.mockRejectedValueOnce(APIError.notFound("Shipment not found"));
    const received = (await positionReceiptService.record(id, c, user, "user", { pieces: 10 })).movement;
    expect(await outboxOf(id)).toEqual([expect.objectContaining({ status: "failed" })]);
    // ... the move of its day earlier goes through.
    const earlier = pragueDate(new Date(Date.parse(`${received.loadInDate}T12:00:00Z`) - 2 * 86_400_000));
    await gateMovementService.update(id, c, user, { loadInDate: earlier }, "manager", "", "came on Monday");
    expect((await outboxOf(id)).map((r) => r.status).sort()).toEqual(["failed", "sent"]);
    const res = await positionReceiptService.voidReceipt(id, c, user, "manager", "wrong position");
    // The moved day is the one on the shipment: that one is taken back (Test Council S3-04).
    expect(res.movement.events.slice(-4).map((e) => e.kind)).toEqual(["positionReceiptVoided", "shipmentUpdateCancelled", "shipmentDayTakeBack", "shipmentUpdated"]);
    expect(res.movement.events.at(-2)!.detail).toContain(`${earlier.slice(8, 10)}.${earlier.slice(5, 7)}.${earlier.slice(0, 4)} was set from this receipt`);
    expect(res.notice).toMatch(/the gate takes it back on the shipment/);
  });
});
