import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementService } from "../services/gateMovement.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { deliverDue } from "../services/shipmentOutbox.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { positionReceiptService } from "../services/positionReceipt.service";
import { pragueDate } from "../services/storage";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { shipmentDayNow, typedInShipments } from "./shipmentFakes";

// Test Council S3-04: a stamp voided after its day reached the shipment left that day there and said "correct
// it in Shipments" - which Shipments refuses every person on a job whose warehouse work is in Warehouse.
// The gate now takes the day back itself, through its outbox, as the manager who voided. Shipments' side (the
// day is emptied only while the shipment still holds it) is services/shipments/tests/warehouseFence.test.ts and
// tests/db/warehouseDayTakeBack.db.test.ts; here the clients are replaced and the gate's side is checked.

const { shipmentUpdate, takeBack } = vi.hoisted(() => ({
  shipmentUpdate: vi.fn(async (_req: Record<string, unknown>, _opts?: unknown) => ({})),
  takeBack: vi.fn(),
}));
vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate, shipmentGet: vi.fn(getShipment), _internalWarehouseDayTakeBack: takeBack },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const hand = randomUUID();
const manager = randomUUID();
const o = shipmentOutboxTable;
const outboxOf = (movementId: string) => db.select().from(o).where(eq(o.movementId, movementId)).orderBy(o.createdAt, o.id);
const makeDue = (movementId: string) =>
  db.update(o).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(and(eq(o.movementId, movementId), eq(o.status, "pending")));

beforeEach(async () => {
  shipmentUpdate.mockReset();
  shipmentUpdate.mockImplementation(async () => ({}));
  const { takeBackFake } = await import("./shipmentFakes");
  takeBack.mockReset();
  takeBack.mockImplementation(takeBackFake._internalWarehouseDayTakeBack);
});

// A linked import record, received by the typed date and every release line ticked, then released by the hand.
async function released() {
  const c = randomUUID();
  const shipmentId = randomUUID();
  const [r] = await warehouseImportService.importShipments(c, hand, [shipmentId]);
  const id = r!.movementId!;
  const row = await gateMovementService.get(id, c);
  await gateMovementRepository.update(id, c, {
    plate: "3AB 1234",
    loadInDate: pragueDate(new Date()),
    releaseGates: row.releaseGates.map((g) => ({ ...g, s: "OK" as const })),
    departureMrn: "26CZ51000012345678",
  });
  await gateMovementService.stamp(id, c, hand, "impRelease");
  const [sent] = await outboxOf(id);
  expect(sent).toMatchObject({ kind: "released", status: "sent" });
  return { c, shipmentId, id, day: sent!.payload.warehouseReleasedDate! };
}

describe("a voided stamp takes its day back on the shipment", () => {
  it("asks Shipments to empty the released day, as the manager who voided, and says so on the record - nobody is sent to Shipments", async () => {
    const { c, shipmentId, id, day } = await released();
    const res = await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "released to the wrong truck");
    expect(res.notice).toBe(
      `The shipment's warehouse released date (${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}) was set from this stamp: the gate takes it back on the shipment — nothing to correct in Shipments.`,
    );
    expect(takeBack).toHaveBeenCalledTimes(1);
    // With the time the release's update was queued: Shipments empties only a day written since then.
    expect(takeBack).toHaveBeenCalledWith({ shipmentId, which: "released", day, since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) }, { authData: { userID: manager, companyID: c, role: "user" } });
    // Never through the shipment's update (a person's edit of the day is what the fence refuses).
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);
    const rows = await outboxOf(id);
    expect(rows.map((r) => [r.kind, r.stamp, r.status])).toEqual([
      ["released", "impRelease", "sent"],
      ["released", "void", "sent"],
    ]);
    expect(rows[0]!.payload).toMatchObject({ warehouseReleasedDate: day, takenBack: "true" });
    expect(rows[1]!.payload).toEqual({ takeBack: day, since: rows[0]!.createdAt.toISOString() });
    expect(res.movement).toMatchObject({ impRelease: null, correctionNeeded: null, shipmentUpdate: null });
    expect(res.movement.events.slice(-2)).toMatchObject([
      { kind: "shipmentDayTakeBack", label: "Shipment's warehouse released date is taken back" },
      { kind: "shipmentUpdated", label: "Shipment updated: warehouse released date taken back", by: "Shipments" },
    ]);
  });

  it("leaves a day the shipment holds by now alone, and says which", async () => {
    const { c, shipmentId, id, day } = await released();
    shipmentDayNow.set(`${shipmentId}:released`, "2026-01-05");
    try {
      const res = await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "released to the wrong truck");
      expect(takeBack).toHaveBeenCalledTimes(1);
      expect(shipmentDayNow.get(`${shipmentId}:released`)).toBe("2026-01-05");
      // Settled as not needed, not as sent: it wrote nothing.
      expect((await outboxOf(id))[1]).toMatchObject({ stamp: "void", status: "cancelled", lastError: expect.stringContaining("the shipment holds 05.01.2026 now") });
      expect(res.movement.shipmentUpdate).toBeNull();
      expect(res.movement.events.at(-1)).toMatchObject({
        kind: "shipmentDayKept",
        label: "Shipment's warehouse released date not taken back",
        detail: `the shipment holds 05.01.2026 now, not the voided stamp's ${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`,
      });
    } finally {
      shipmentDayNow.delete(`${shipmentId}:released`);
    }
  });

  it("is not sent once the record stands released again: the day on the shipment is the new stamp's", async () => {
    const { c, id } = await released();
    // Shipments does not answer when the void asks ...
    takeBack.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { code: "unavailable" }));
    await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "stamped too early");
    expect((await outboxOf(id))[1]).toMatchObject({ stamp: "void", status: "pending", attempts: 1 });
    // ... and the cargo is released again, the same day, before the take-back is tried again.
    await gateMovementService.stamp(id, c, hand, "impRelease");
    await makeDue(id);
    await deliverDue(id);
    // Shipments was not asked again: emptying the day now would wipe the standing release's.
    expect(takeBack).toHaveBeenCalledTimes(1);
    const rows = await outboxOf(id);
    expect(rows.map((r) => [r.kind, r.stamp, r.status])).toEqual([
      ["released", "impRelease", "sent"],
      ["released", "void", "cancelled"],
      ["released", "impRelease", "sent"],
    ]);
    const m = await gateMovementService.get(id, c);
    expect(m.impRelease).not.toBeNull();
    // The new release's own day went out after it (the same day as `day`, unless midnight passed in between).
    expect(rows[2]!.payload.warehouseReleasedDate).toBe(pragueDate(new Date(m.impRelease!)));
    expect(m.shipmentUpdate).toBeNull();
    expect(m.events.find((e) => e.kind === "shipmentDayKept")).toMatchObject({ detail: expect.stringMatching(/ of this shipment stands released again — its day stays on the shipment$/) });
  });

  // Review, Minor 2: only a day this stamp's own delivery wrote - never one a person typed.
  it("leaves a day that was typed in Shipments, though it is the stamp's own day, and says whose it is", async () => {
    const { c, shipmentId, id, day } = await released();
    typedInShipments.add(`${shipmentId}:released`);
    try {
      const res = await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "released to the wrong truck");
      expect(takeBack).toHaveBeenCalledTimes(1);
      expect((await outboxOf(id))[1]).toMatchObject({ stamp: "void", status: "cancelled" });
      expect(res.movement.events.at(-1)).toMatchObject({
        kind: "shipmentDayKept",
        detail: `the shipment's ${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)} was set in Shipments, not by this stamp — a void leaves it`,
      });
    } finally {
      typedInShipments.delete(`${shipmentId}:released`);
    }
  });

  // Review, Minors 5 and 8: the shipment still held the voided stamp's day while the record stood released on
  // another day (the old update landing after the new stamp's, or a later one of two positions).
  it("gives the shipment the standing release's own day when it still holds the voided one", async () => {
    const { c, shipmentId, id, day } = await released();
    takeBack.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { code: "unavailable" }));
    await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "stamped on the wrong day");
    // The record stands released again, two days earlier (as a release stamped then would stand).
    const earlier = new Date(Date.now() - 2 * 86_400_000);
    await gateMovementRepository.update(id, c, { impRelease: earlier, status: "Released" });
    shipmentUpdate.mockReset();
    shipmentUpdate.mockImplementation(async (req) => ({ shipment: { warehouseReleasedDate: req.warehouseReleasedDate } }));
    await makeDue(id);
    await deliverDue(id);
    // Not emptied (the take-back is not asked again), but set to the standing day - only over the voided day.
    expect(takeBack).toHaveBeenCalledTimes(1);
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);
    expect(shipmentUpdate).toHaveBeenCalledWith({ shipmentId, warehouseReleasedDate: pragueDate(earlier), warehouseReleasedReplaces: [day] }, { authData: { userID: manager, companyID: c, role: "user", appWrite: true } });
    const m = await gateMovementService.get(id, c);
    const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
    expect(m.events.at(-1)).toMatchObject({ kind: "shipmentDayKept", detail: expect.stringContaining(`stands released again — the shipment now holds its day, ${dmy(pragueDate(earlier))}, not the voided stamp's ${dmy(day)}`) });
  });

  // Check of the WHC-2477 fix: another gate record of the shipment stands received by its typed day only. The voided
  // receipt's day must not stay on the shipment - it gets the day of the cargo that stands.
  it("gives the shipment the typed day of its other gate record, not the voided receipt's", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const [a, b] = await warehouseImportService.importShipments(c, hand, [shipmentId, randomUUID()]);
    const typed = pragueDate(new Date(Date.now() - 3 * 86_400_000));
    // Two gate records of one position: A typed received, B received by its receipt today.
    const { warehouseTaskId } = (await gateMovementRepository.findById(a!.movementId!, c))!;
    await gateMovementRepository.update(b!.movementId!, c, { colli: 10, warehouseTaskId });
    await gateMovementService.update(a!.movementId!, c, hand, { loadInDate: typed }, "manager");
    const received = await positionReceiptService.record(b!.movementId!, c, hand, "user", { pieces: 10 });
    // The receipt's day as the code stamped it, not the test's clock read again (a run across midnight in Prague).
    const receiptDay = pragueDate(new Date(received.movement.receivedAt!));
    shipmentDayNow.set(`${shipmentId}:received`, receiptDay);
    shipmentUpdate.mockClear();
    try {
      const res = await positionReceiptService.voidReceipt(b!.movementId!, c, manager, "manager", "wrong position");
      expect(takeBack).toHaveBeenCalledTimes(1);
      expect(shipmentUpdate).toHaveBeenCalledTimes(1);
      expect(shipmentUpdate).toHaveBeenCalledWith({ shipmentId, warehouseReceivedDate: typed }, expect.anything());
      const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
      expect(res.movement.events.at(-1)).toMatchObject({ kind: "shipmentDayKept", detail: expect.stringContaining(`the shipment now holds its day, ${dmy(typed)}, not the voided stamp's ${dmy(receiptDay)}`) });
    } finally {
      shipmentDayNow.delete(`${shipmentId}:received`);
    }
  });

  // Review of system-29: the other record stood received by its own receipt (not a typed day alone), so the voided
  // receipt's day stayed on the shipment while the History said the standing record's day did.
  it("gives the shipment the day of its other gate record's own receipt, not the voided receipt's", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const [a, b] = await warehouseImportService.importShipments(c, hand, [shipmentId, randomUUID()]);
    const { warehouseTaskId } = (await gateMovementRepository.findById(a!.movementId!, c))!;
    await gateMovementRepository.update(a!.movementId!, c, { colli: 10 });
    await gateMovementRepository.update(b!.movementId!, c, { colli: 10, warehouseTaskId });
    // A is received by its receipt on an earlier day (the receipt keeps a typed day before it), B by its receipt today.
    await gateMovementService.update(a!.movementId!, c, hand, { loadInDate: pragueDate(new Date(Date.now() - 3 * 86_400_000)) }, "manager");
    const first = await positionReceiptService.record(a!.movementId!, c, hand, "user", { pieces: 10 });
    const later = await positionReceiptService.record(b!.movementId!, c, hand, "user", { pieces: 10 });
    const aDay = pragueDate(new Date(first.movement.receivedAt!));
    const bDay = pragueDate(new Date(later.movement.receivedAt!));
    expect(aDay).not.toBe(bDay);
    shipmentUpdate.mockClear();
    const res = await positionReceiptService.voidReceipt(b!.movementId!, c, manager, "manager", "wrong position");
    // The shipment held B's day (the fake holds the day asked for): emptied, then given A's own.
    expect(takeBack).toHaveBeenCalledTimes(1);
    expect(takeBack).toHaveBeenCalledWith(expect.objectContaining({ shipmentId, which: "received", day: bDay }), expect.anything());
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);
    expect(shipmentUpdate).toHaveBeenCalledWith({ shipmentId, warehouseReceivedDate: aDay }, expect.anything());
    const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
    expect(res.movement.events.at(-1)).toMatchObject({
      kind: "shipmentDayKept",
      detail: expect.stringContaining(`of this shipment stands received now — the shipment now holds its day, ${dmy(aDay)}, not the voided stamp's ${dmy(bDay)}`),
    });
  });

  // The manager's move of the receipt's day was tried and its answer lost: it may be on the shipment, so the typed day is sent again.
  it("sends the typed day again when a moved receipt day only may have reached the shipment", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, hand, [randomUUID()]);
    const id = r!.movementId!;
    // Each day read from the clock once: written and asserted with the same value (a run across midnight in Prague).
    const typed = pragueDate(new Date(Date.now() - 2 * 86_400_000));
    const moved = pragueDate(new Date(Date.now() - 4 * 86_400_000));
    await gateMovementRepository.update(id, c, { colli: 10 });
    await gateMovementService.update(id, c, hand, { loadInDate: typed }, "manager");
    await positionReceiptService.record(id, c, hand, "user", { pieces: 10 });
    shipmentUpdate.mockRejectedValueOnce(new Error("answer lost"));
    await gateMovementService.update(id, c, hand, { loadInDate: moved }, "manager", "", "came on Monday");
    shipmentUpdate.mockClear();
    await positionReceiptService.voidReceipt(id, c, manager, "manager", "wrong position");
    expect(takeBack).not.toHaveBeenCalled();
    expect(shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ warehouseReceivedDate: typed }), expect.anything());
  });

  // Review, Minor 3: a row that was tried and then cancelled by the void may have written its day (its answer
  // was lost): Shipments is asked, and a day that is not there leaves no line.
  it("asks quietly about a day that only may have reached the shipment", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, hand, [shipmentId]);
    const id = r!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export" });
    shipmentUpdate.mockRejectedValueOnce(new Error("down"));
    await gateMovementService.stamp(id, c, hand, "gateIn");
    shipmentDayNow.set(`${shipmentId}:received`, "");
    try {
      const res = await gateAdminService.voidStamp(id, c, manager, "manager", "gateIn", "truck never came");
      expect(res.notice).toBe("");
      expect(takeBack).toHaveBeenCalledTimes(1);
      expect((await outboxOf(id)).map((row) => [row.stamp, row.status])).toEqual([
        ["gateIn", "cancelled"],
        ["void", "cancelled"],
      ]);
      expect(res.movement.events.some((e) => e.kind === "shipmentDayKept" || e.kind === "shipmentDayTakeBack" || e.kind === "shipmentMayNeedCorrecting")).toBe(false);
      expect(res.movement.shipmentUpdate).toBeNull();
    } finally {
      shipmentDayNow.delete(`${shipmentId}:received`);
    }
  });

  // Review, Minor 6: a take-back delivered twice - the second finds the day empty and must not write that over the first's success.
  it("is settled once: a second delivery of the same row changes neither the row nor the record's History", async () => {
    const { c, id } = await released();
    await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "released to the wrong truck");
    const [, done] = await outboxOf(id);
    expect(done).toMatchObject({ stamp: "void", status: "sent" });
    const { shipmentOutboxRepository } = await import("../repositories/shipmentOutbox.repository");
    // The late delivery's settling, with the claim it held: no row is its to settle any more.
    await expect(shipmentOutboxRepository.settleNotNeeded(done!.id, c, done!.attempts, "the shipment's warehouse released date is empty already")).resolves.toBe(false);
    expect((await outboxOf(id))[1]).toMatchObject({ status: "sent", lastError: "" });
  });

  // Review, Minor 7: the second void of the same step read the old, taken-back row as sent and said "correct it in Shipments".
  it("a second void of the same step, before anything new was sent, says nothing about the day taken back already - only that the plate stays", async () => {
    const { c, id } = await released();
    await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "released to the wrong truck");
    shipmentUpdate.mockRejectedValue(new Error("down"));
    await gateMovementService.stamp(id, c, hand, "impRelease");
    takeBack.mockClear();
    // Counted before and after: the question is what the SECOND void adds to the record's history.
    const asked = (events: { kind: string; detail?: string }[]) => events.filter((e) => e.kind === "shipmentMayNeedCorrecting");
    const before = asked((await gateMovementService.get(id, c)).events).length;
    const again = await gateAdminService.voidStamp(id, c, manager, "manager", "impRelease", "wrong truck again");
    // The first release's plate did reach the shipment and no void takes a plate back: that is said again, and only that.
    const added = asked(again.movement.events).slice(before);
    expect(added.map((e) => e.detail ?? "").join(" ")).not.toMatch(/released date/);
    expect(again.notice).not.toMatch(/correct it in Shipments/);
  });
});
