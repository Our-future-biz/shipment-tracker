import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { db } from "../db/db";
import { DELETED_NO_STAMPS, gateMovementService } from "../services/gateMovement.service";
import { reweighService } from "../services/reweigh.service";
import { gateAdminService, statusAfterVoid, voidBlocked } from "../services/gateAdmin.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { pragueDate } from "../services/storage";
import { containerService } from "../services/container.service";
import { gateFileService } from "../services/gateFile.service";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { gateExceptionService } from "../services/gateException.service";
import { EXCEPTION_GATE } from "../services/osd";
import { shipmentDayNow } from "./shipmentFakes";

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
beforeEach(() => {
  shipmentUpdate.mockReset();
  shipmentUpdate.mockImplementation(async () => ({}));
});

async function linked(inbound = false) {
  const c = randomUUID();
  const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
  if (inbound) await gateMovementRepository.update(r!.movementId!, c, { visit: "příjem", handling: "Export" });
  return { c, id: r!.movementId!, taskId: r!.taskId!, ref: r!.ref };
}

describe("deleting and archiving", () => {
  it("lets any user delete an unstamped record but not a stamped one", async () => {
    const c = randomUUID();
    const a = await gateMovementService.create(c, user, { gateRef: "A" });
    await gateMovementService.remove(a.id, c, user);
    // Kept with its reason: an empty one reads "Deleted before archiving existed" in the list.
    expect(await gateMovementService.get(a.id, c)).toMatchObject({ archivedAt: expect.any(String), archiveReason: DELETED_NO_STAMPS });

    const b = await gateMovementService.create(c, user, { gateRef: "B" });
    await gateMovementService.stamp(b.id, c, user, "gateIn");
    await expect(gateMovementService.remove(b.id, c, user)).rejects.toThrow(/manager can archive it/);
    expect((await gateMovementService.get(b.id, c)).archivedAt).toBeNull();
  });

  it("archives (manager, with reason) and restores a stamped record, logged", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "C" });
    await gateMovementService.stamp(m.id, c, user, "gateIn");
    await expect(gateAdminService.archive(m.id, c, user, "user", "duplicate")).rejects.toThrow(/Only a manager/);
    await expect(gateAdminService.archive(m.id, c, user, "manager", " ")).rejects.toThrow(/reason is required/);
    const archived = await gateAdminService.archive(m.id, c, user, "manager", "duplicate of C2");
    expect(archived).toMatchObject({ archiveReason: "duplicate of C2", gateIn: m.gateIn ?? expect.any(String) });
    expect(archived.archivedAt).not.toBeNull();
    expect((await gateMovementService.list(c)).some((x) => x.id === m.id)).toBe(false);
    expect((await gateMovementService.list(c, { archived: true })).map((x) => x.id)).toEqual([m.id]);
    // No gate action on an archived record.
    await expect(gateMovementService.stamp(m.id, c, user, "gateOut")).rejects.toThrow(/not found/);

    await expect(gateAdminService.restore(m.id, c, user, "user", "x")).rejects.toThrow(/Only a manager/);
    const restored = await gateAdminService.restore(m.id, c, user, "admin", "was right after all");
    expect(restored).toMatchObject({ archivedAt: null, archiveReason: "" });
    expect(restored.events.slice(-2).map((e) => [e.kind, e.detail])).toEqual([
      ["archived", "duplicate of C2"],
      ["restored", "was right after all"],
    ]);
    await expect(gateAdminService.restore(m.id, c, user, "admin", "again")).rejects.toThrow(/not archived/);
  });

  // Owner decision D5: the archive closed the open exceptions and left "No open exceptions" Blocked; the
  // restore touched neither, so the record stayed Blocked with nothing to resolve.
  it("opens again on restore the exceptions its archive closed, and the line follows what is open", async () => {
    const c = randomUUID();
    const exLine = (m: { releaseGates: { g: string; s: string }[] }) => m.releaseGates.find((g) => g.g === EXCEPTION_GATE)?.s;
    const held = await gateMovementService.create(c, user, { gateRef: "D5-HELD" });
    await gateExceptionService.create(held.id, c, user, { type: "Short", pieces: 1, note: "one carton missing", source: "manual" });
    await gateAdminService.archive(held.id, c, user, "manager", "duplicate");
    const back = await gateAdminService.restore(held.id, c, user, "manager", "was right");
    expect(back).toMatchObject({ openExceptions: 1 });
    expect(exLine(back)).toBe("Blocked");
    expect(back.exceptions.find((e) => e.status === "open")).toMatchObject({ resolvedBy: "", resolutionNote: "" });
    expect(back.events.at(-1)!.kind).toBe("exceptionReopened");

    // Resolved by hand before the archive: stays resolved, the line is OK after the restore.
    const clear = await gateMovementService.create(c, user, { gateRef: "D5-CLEAR" });
    const opened = await gateExceptionService.create(clear.id, c, user, { type: "Damaged", pieces: 2, note: "wet", source: "manual" });
    await gateExceptionService.resolve(clear.id, opened.exceptions[0]!.id, c, user, "dried, agreed", "manager");
    await gateAdminService.archive(clear.id, c, user, "manager", "duplicate");
    const clearBack = await gateAdminService.restore(clear.id, c, user, "manager", "was right");
    expect(clearBack).toMatchObject({ openExceptions: 0 });
    expect(exLine(clearBack)).toBe("OK");
    expect(clearBack.exceptions[0]).toMatchObject({ status: "resolved", resolutionNote: "dried, agreed" });

    // A record that never had an exception gets no exceptions line from the restore.
    const plain = await gateMovementService.create(c, user, { gateRef: "D5-PLAIN" });
    await gateAdminService.archive(plain.id, c, user, "manager", "duplicate");
    expect(exLine(await gateAdminService.restore(plain.id, c, user, "manager", "was right"))).toBeUndefined();
  });

  it("restores a position removed with its record, unless the shipment came back meanwhile", async () => {
    const { c, id, taskId, ref } = await linked();
    // Loose import cargo is received before its pick-up truck gates in (Q19): the typed date.
    await gateMovementRepository.update(id, c, { loadInDate: pragueDate(new Date()) });
    await gateMovementService.stamp(id, c, user, "gateIn");
    await gateAdminService.removePosition(taskId, c, user, "manager", "wrong shipment");
    const back = await gateAdminService.restore(id, c, user, "manager", "it was right");
    expect(back).toMatchObject({ positionRef: ref, archivedAt: null });
    expect(back.events.at(-1)!.label).toBe(`Restored with its position ${ref}`);

    // Removed again, then the shipment is imported again: the old record cannot come back.
    await gateAdminService.removePosition(taskId, c, user, "manager", "again wrong");
    const shipmentId = back.shipmentId!;
    const [again] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    expect(again!.outcome).toBe("created");
    await expect(gateAdminService.restore(id, c, user, "manager", "x")).rejects.toThrow(new RegExp(`in the warehouse again under ${again!.ref}`));
  });
});

describe("restoring a removed position", () => {
  it("brings back the position's other records archived with it, not one archived on its own before", async () => {
    const { c, id, taskId, ref } = await linked();
    // Loose import cargo is received before its pick-up truck gates in (Q19): the typed date.
    await gateMovementRepository.update(id, c, { loadInDate: pragueDate(new Date()) });
    await gateMovementService.stamp(id, c, user, "gateIn");
    const second = await gateMovementService.create(c, user, { gateRef: "S2", warehouseTaskId: taskId });
    const alone = await gateMovementService.create(c, user, { gateRef: "S3", warehouseTaskId: taskId });
    await gateAdminService.archive(alone.id, c, user, "manager", "duplicate");
    await gateAdminService.removePosition(taskId, c, user, "manager", "wrong shipment");
    expect((await gateMovementService.get(second.id, c)).archivedAt).not.toBeNull();

    await gateAdminService.restore(id, c, user, "manager", "it was right");
    const back = await gateMovementService.get(second.id, c);
    expect(back).toMatchObject({ archivedAt: null, archiveReason: "" });
    expect(back.events.at(-1)).toMatchObject({ kind: "restored", label: `Restored with its position ${ref}`, detail: "it was right" });
    expect((await gateMovementService.get(alone.id, c))).toMatchObject({ archiveReason: "duplicate" });
    expect((await gateMovementService.get(alone.id, c)).archivedAt).not.toBeNull();
  });
});

describe("voiding a stamp", () => {
  it("follows the order of the stamps", () => {
    const none = { gateIn: null, gateOut: null, impRelease: null, expDraft: null, expReceipt: null };
    const d = new Date();
    expect(voidBlocked(none, "gateIn")).toMatch(/not stamped/);
    expect(voidBlocked({ ...none, gateIn: d, expDraft: d }, "gateIn")).toMatch(/receipt/);
    expect(voidBlocked({ ...none, gateIn: d, impRelease: d }, "gateIn")).toMatch(/WH release first/);
    expect(voidBlocked({ ...none, gateIn: d, gateOut: d }, "gateIn")).toMatch(/gate-out first/);
    expect(voidBlocked({ ...none, expDraft: d, expReceipt: d }, "expDraft")).toMatch(/WH receipt first/);
    expect(voidBlocked({ ...none, expDraft: d, expReceipt: d }, "expReceipt")).toBeNull();
    // A gate-out stamped with the WH release goes only with it; an outgoing gate-out stamped
    // later is voided before the release.
    expect(voidBlocked({ ...none, impRelease: d, gateOut: d }, "gateOut")).toMatch(/void the WH release instead/);
    const later = new Date(d.getTime() + 60_000);
    expect(voidBlocked({ ...none, impRelease: d, gateOut: later, visit: "výdej" }, "impRelease")).toMatch(/gate-out first/);
    expect(voidBlocked({ ...none, impRelease: d, gateOut: later, visit: "výdej" }, "gateOut")).toBeNull();
    expect(voidBlocked({ ...none, impRelease: d, gateOut: d, visit: "výdej" }, "impRelease")).toBeNull();
    expect(statusAfterVoid("Released", { ...none, gateIn: d })).toBe("In Warehouse");
    expect(statusAfterVoid("In Warehouse", none)).toBe("Expected");
    expect(statusAfterVoid("Refused", none)).toBe("Refused");
    // Cargo received at its receipt or tally stays in the warehouse when a truck stamp is voided.
    expect(statusAfterVoid("In Warehouse", { ...none, receivedAt: d })).toBe("In Warehouse");
    expect(statusAfterVoid("Released", { ...none, receivedAt: d })).toBe("In Warehouse");
    // A typed "Received in warehouse" day keeps it in, as typing it put it in (mock test sheet WC + TC).
    expect(statusAfterVoid("In Warehouse", { ...none, loadInDate: "2026-11-20" })).toBe("In Warehouse");
    expect(statusAfterVoid("In Warehouse", { ...none, loadInDate: "" })).toBe("Expected");
  });

  it("keeps received cargo In Warehouse when the pick-up truck's gate-in is voided, and when its WH release is", async () => {
    const c = randomUUID();
    // Loose import cargo received at its receipt (the received day typed), then the pick-up truck comes in.
    const m = await gateMovementService.create(c, user, { gateRef: "WCZ2026112699-1", visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26CZ00000000000001", loadInDate: pragueDate(new Date()) });
    await gateMovementRepository.update(m.id, c, { receivedAt: new Date(), status: "In Warehouse", releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678" });
    await gateMovementService.stamp(m.id, c, user, "gateIn");
    const voided = await gateAdminService.voidStamp(m.id, c, user, "manager", "gateIn", "wrong truck stamped");
    expect(voided.movement).toMatchObject({ status: "In Warehouse", gateIn: null });
    await gateMovementService.stamp(m.id, c, user, "gateIn");
    await gateMovementService.stamp(m.id, c, user, "impRelease");
    expect((await gateAdminService.voidStamp(m.id, c, user, "manager", "impRelease", "released by mistake")).movement.status).toBe("In Warehouse");
  });

  // Test Council S3-04: the void left the day on the shipment and said "correct it in Shipments" - which the fence
  // refuses every person on a job with a position. The gate takes the day back itself (this test pinned the old words).
  it("voids the WH release with its gate-out and takes the released day back on the shipment", async () => {
    const { c, id } = await linked();
    // An override never clears Customs (Q18 (b)): the Customs line is ticked as well.
    const gates = (await gateMovementRepository.findById(id, c))!.releaseGates;
    // Loose import cargo is received before its WH release (Q19): the typed date, today.
    await gateMovementRepository.update(id, c, { overridden: true, departureMrn: "26CZ51000012345678", loadInDate: pragueDate(new Date()), releaseGates: gates.map((g) => (g.g === "Customs" ? { ...g, s: "OK" as const } : g)) });
    await gateMovementService.stamp(id, c, user, "gateIn");
    await gateMovementService.stamp(id, c, user, "impRelease");
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);

    await expect(gateAdminService.voidStamp(id, c, user, "user", "impRelease", "wrong truck")).rejects.toThrow(/Only a manager/);
    await expect(gateAdminService.voidStamp(id, c, user, "manager", "gateIn", "wrong")).rejects.toThrow(/WH release first/);
    const res = await gateAdminService.voidStamp(id, c, user, "manager", "impRelease", "wrong truck");
    expect(res.movement).toMatchObject({ impRelease: null, gateOut: null, status: "In Warehouse" });
    expect(res.notice).toMatch(/the gate takes it back on the shipment — nothing to correct in Shipments/);
    expect(res.movement.events.slice(-4).map((e) => e.label)).toEqual([
      "WH release voided",
      "Gate-out voided",
      "Shipment's warehouse released date is taken back",
      "Shipment updated: warehouse released date taken back",
    ]);
    expect(res.movement.events.at(-4)!.detail).toMatch(/^wrong truck · was /);
    expect(res.movement.correctionNeeded).toBeNull();
    expect(res.movement.shipmentUpdate).toBeNull();
    // Asked of Shipments once, for the day the release sent, as the manager who voided - never as a plain update of the shipment.
    const { takeBackCalls } = await import("./shipmentFakes");
    expect(takeBackCalls.filter((x) => x.shipmentId === res.movement.shipmentId)).toEqual([{ shipmentId: res.movement.shipmentId, which: "released", day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    expect(shipmentUpdate).toHaveBeenCalledTimes(1);
    // The release can be stamped again.
    expect((await gateMovementService.stamp(id, c, user, "impRelease")).status).toBe("Released");
  });

  it("cancels a received date not yet sent", async () => {
    const { c, id } = await linked(true);
    shipmentUpdate.mockRejectedValueOnce(new Error("down"));
    await gateMovementService.stamp(id, c, user, "gateIn");
    // The send failed: the shipment holds no day. The void asks Shipments quietly (the try may have landed with its answer lost),
    // finds nothing, and says nothing (voidTakeBack, "maybe").
    shipmentDayNow.set(`${(await gateMovementService.get(id, c)).shipmentId}:received`, "");
    const res = await gateAdminService.voidStamp(id, c, user, "manager", "gateIn", "truck never came");
    expect(res).toMatchObject({ notice: "", movement: { gateIn: null, status: "Expected", shipmentUpdate: null } });
    expect(res.movement.events.at(-1)!.kind).toBe("shipmentUpdateCancelled");
    const rows = await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, id)).orderBy(shipmentOutboxTable.createdAt, shipmentOutboxTable.id);
    expect(rows.map((r) => [r.stamp, r.status])).toEqual([["gateIn", "cancelled"], ["void", "cancelled"]]);
  });

  it("lets one of a void and a stamp racing on the record win", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "R", handling: "Export" });
    await gateMovementService.stamp(m.id, c, user, "expDraft");
    // LCL cargo is re-weighed before its receipt.
    await reweighService.record(m.id, c, user, { weighedKg: 500 });
    // The record is read before the receipt lands; the void must not go through on what it read.
    const load = gateMovementRepository.findById.bind(gateMovementRepository);
    const spy = vi.spyOn(gateMovementRepository, "findById").mockImplementationOnce(async (...args) => {
      const row = await load(...args);
      await gateMovementService.stamp(m.id, c, user, "expReceipt");
      return row;
    });
    await expect(gateAdminService.voidStamp(m.id, c, user, "manager", "expDraft", "wrong")).rejects.toThrow(/changed meanwhile/);
    spy.mockRestore();
    expect((await gateMovementService.get(m.id, c)).expDraft).not.toBeNull();
  });
});

describe("an id that is not a record's id", () => {
  it("is not found (404), never a database error", async () => {
    const c = randomUUID();
    const notFound = { code: "not_found" };
    await expect(gateAdminService.voidStamp("not-an-id", c, user, "manager", "gateIn", "wrong")).rejects.toMatchObject(notFound);
    await expect(gateAdminService.archive("not-an-id", c, user, "manager", "duplicate")).rejects.toMatchObject(notFound);
    await expect(gateAdminService.restore("not-an-id", c, user, "manager", "back")).rejects.toMatchObject(notFound);
    await expect(gateAdminService.removePosition("not-an-id", c, user, "manager", "wrong")).rejects.toMatchObject(notFound);
    await expect(gateMovementService.get("not-an-id", c)).rejects.toMatchObject(notFound);
    await expect(gateMovementService.stamp("not-an-id", c, user, "gateIn")).rejects.toMatchObject(notFound);
    await expect(containerService.voidStamp("not-an-id", c, user, "manager", "gateIn", "wrong")).rejects.toMatchObject(notFound);
    await expect(gateMovementService.update("not-an-id", c, user, { gateRef: "X" })).rejects.toMatchObject(notFound);
    await expect(gateMovementService.remove("not-an-id", c, user)).rejects.toMatchObject(notFound);
    await expect(gateMovementService.refuse("not-an-id", c, user, "no papers")).rejects.toMatchObject(notFound);
    await expect(gateMovementService.override("not-an-id", c, user, "ok")).rejects.toMatchObject(notFound);
    await expect(gateMovementService.verifyPin("not-an-id", c, user, "1234")).rejects.toMatchObject(notFound);
    await expect(gateAdminService.retryShipmentUpdate("not-an-id", c, user)).rejects.toMatchObject(notFound);
    await expect(gateFileService.list("not-an-id", c)).rejects.toMatchObject(notFound);
    await expect(reweighService.record("not-an-id", c, user, { weighedKg: 100 })).rejects.toMatchObject(notFound);
    const m = await gateMovementService.create(c, user, { gateRef: "D" });
    await expect(gateFileService.content(m.id, "not-an-id", c)).rejects.toMatchObject(notFound);
    await expect(gateFileService.remove(m.id, "not-an-id", c)).rejects.toMatchObject(notFound);
  });
});

// Owl Council 2, step 6: the real time of a WH release (W11) and evidence after the cargo left (C6).
describe("the real time of a WH release", () => {
  // A linked import record, released just now.
  async function released() {
    const { c, id } = await linked();
    const gates = (await gateMovementRepository.findById(id, c))!.releaseGates;
    await gateMovementRepository.update(id, c, { overridden: true, departureMrn: "26CZ51000012345678", loadInDate: "2026-11-01", releaseGates: gates.map((g) => (g.g === "Customs" ? { ...g, s: "OK" as const } : g)) });
    const m = await gateMovementService.stamp(id, c, user, "impRelease");
    return { c, id, stamped: new Date(m.impRelease!) };
  }
  const before = (d: Date, minutes: number) => new Date(d.getTime() - minutes * 60_000).toISOString();

  it("is set by a manager, at most 24 hours before the stamp, with a reason: the gate-out follows and History keeps what it was", async () => {
    const { c, id, stamped } = await released();
    await expect(gateAdminService.setReleaseTime(id, c, user, "user", before(stamped, 120), "Truck left yesterday")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", before(stamped, 24 * 60 + 1), "Truck left yesterday")).rejects.toThrow(/at most 24 hours/);
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", before(stamped, -5), "Truck left yesterday")).rejects.toThrow(/earlier than the stamp/);
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", before(stamped, 120), " no ")).rejects.toThrow(/at least 5 characters/);
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", "yesterday", "Truck left yesterday")).rejects.toThrow(/Give the time/);

    const wanted = before(stamped, 120);
    const m = await gateAdminService.setReleaseTime(id, c, user, "manager", wanted, "Truck left two hours before the stamp");
    expect(m.impRelease).toBe(wanted);
    expect(m.gateOut).toBe(wanted);
    expect(m.status).toBe("Released");
    expect(m.events.at(-1)).toMatchObject({ kind: "releaseTimeSet", label: expect.stringMatching(/^WH release time set to /), detail: expect.stringMatching(/^was .* · reason: Truck left two hours before the stamp$/) });
    // The 24 hours count from the stamp itself: a second correction cannot walk it back a further day.
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", before(stamped, 25 * 60), "Once more, a day earlier")).rejects.toThrow(/at most 24 hours/);
  });

  it("tells the shipment the new released day when the day changed, and nothing when it did not", async () => {
    const { c, id, stamped } = await released();
    // In the order they were written (the outbox stamps each row with the clock as it is written): without an
    // order the database is free to answer the two rows either way round.
    const rows = () => db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, id)).orderBy(asc(shipmentOutboxTable.createdAt), asc(shipmentOutboxTable.id));
    const days = async () => (await rows()).filter((r) => r.kind === "released").map((r) => r.payload.warehouseReleasedDate);
    expect(await days()).toEqual([pragueDate(stamped)]);
    // Almost 24 hours earlier is the day before, whatever the hour of the stamp.
    const dayBefore = new Date(stamped.getTime() - (24 * 60 - 1) * 60_000);
    await gateAdminService.setReleaseTime(id, c, user, "manager", dayBefore.toISOString(), "Truck left the evening before");
    expect(await days()).toEqual([pragueDate(stamped), pragueDate(dayBefore)]);
    expect(pragueDate(dayBefore)).not.toBe(pragueDate(stamped));
    // The storage clock stops on the real day.
    expect((await gateMovementService.get(id, c)).storage.stopDate).toBe(pragueDate(dayBefore));
  });

  it("refuses a record that is not released", async () => {
    const { c, id } = await linked();
    await expect(gateAdminService.setReleaseTime(id, c, user, "manager", new Date().toISOString(), "Truck left yesterday")).rejects.toThrow(/not released yet/);
  });
});

describe("evidence of cargo that has left", () => {
  const upload = (id: string, c: string) => gateFileService.upload(id, c, user, { fileName: "corner-damage.jpg", fileType: "image/jpeg", contentBase64: Buffer.from("jpeg").toString("base64"), tag: "PC 3" });
  const survey = { phase: "Receipt — survey on gate in", container: "", damaged: 1, lost: 0, lines: [], driverNote: "", warehouseNote: "" };

  it("keeps who removed a file; once the cargo left only a manager removes one, with a reason", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "E1", colli: 4 });
    const first = await upload(m.id, c);
    await gateFileService.remove(m.id, first.id, c, user, "user");
    expect((await gateMovementService.get(m.id, c)).events.at(-1)).toMatchObject({ kind: "fileRemoved", label: "File removed: corner-damage.jpg", detail: expect.stringMatching(/^PC 3/) });

    const second = await upload(m.id, c);
    await gateMovementRepository.update(m.id, c, { impRelease: new Date(), status: "Released" });
    await expect(gateFileService.remove(m.id, second.id, c, user, "user", "wrong photo")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/evidence of cargo that has left/) });
    await expect(gateFileService.remove(m.id, second.id, c, user, "manager", " ")).rejects.toMatchObject({ code: "failed_precondition" });
    expect(await gateFileService.list(m.id, c)).toHaveLength(1);
    await gateFileService.remove(m.id, second.id, c, user, "manager", "Photo of another job");
    expect(await gateFileService.list(m.id, c)).toEqual([]);
    expect((await gateMovementService.get(m.id, c)).events.at(-1)).toMatchObject({ kind: "fileRemoved", detail: expect.stringMatching(/reason: Photo of another job$/) });
  });

  it("logs a survey saved over an earlier pass, and locks the pass once the cargo left", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "E2", colli: 4 });
    await gateMovementService.saveSurvey(m.id, c, user, survey);
    // A first save leaves no "saved over" line; a second one says what the pass said before.
    expect((await gateMovementService.get(m.id, c)).events.some((e) => e.kind === "surveyReplaced")).toBe(false);
    const again = await gateMovementService.saveSurvey(m.id, c, user, { ...survey, damaged: 2 });
    expect(again.events.at(-1)).toMatchObject({ kind: "surveyReplaced", label: "Survey saved over the earlier one (receipt)", detail: expect.stringMatching(/^was 1 damaged, 0 lost.* · now 2 damaged, 0 lost$/) });

    await gateMovementRepository.update(m.id, c, { impRelease: new Date(), status: "Released" });
    await expect(gateMovementService.saveSurvey(m.id, c, user, { ...survey, damaged: 0 })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(gateMovementService.saveSurvey(m.id, c, user, { ...survey, damaged: 0 }, { role: "manager" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect((await gateMovementService.get(m.id, c)).surveys[0]).toMatchObject({ damaged: 2 });
    const corrected = await gateMovementService.saveSurvey(m.id, c, user, { ...survey, damaged: 0 }, { role: "manager", evidenceReason: "Counted again with the customer" });
    expect(corrected.surveys[0]).toMatchObject({ damaged: 0 });
    expect(corrected.events.at(-1)).toMatchObject({ kind: "surveyReplaced", detail: expect.stringMatching(/reason: Counted again with the customer$/) });
    // A pass not surveyed before the cargo left is still taken (a late release survey), by anyone.
    const late = await gateMovementService.saveSurvey(m.id, c, user, { ...survey, phase: "Release — survey on gate out" });
    expect(late.surveys).toHaveLength(2);
  });
});
