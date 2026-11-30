import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { warehouseConcept } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { db } from "../db/db";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { warehouseStockLineTable } from "../schemas/warehouseStock.schema";
import { gateMovementTable } from "../schemas/gateMovement.schema";
import { gateMovementService } from "../services/gateMovement.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { warehouseSwitchService } from "../services/warehouseSwitch.service";
import { pragueDayStart } from "../services/storage";
import { shipmentData } from "./shipmentFakes";

// Owl Council 2, step 8 (M6 / T2 / T5): the switch-over. A company's switch with its cut-over day,
// who the module's guard lets through, what the import does with cargo the live Warehouse already
// holds, and which jobs the fence closes to people.

const { shipmentUpdate } = vi.hoisted(() => ({ shipmentUpdate: vi.fn(async (_req: Record<string, unknown>, _opts?: unknown) => ({})) }));
vi.mock("~encore/clients", async (original) => {
  const real = await original<typeof import("~encore/clients")>();
  const { getShipment } = await import("./shipmentFakes");
  return {
    ...real,
    shipments: { shipmentUpdate, shipmentGet: vi.fn(getShipment) },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const superadmin = randomUUID();
// The clock is pinned (review of Test Council system-26): `Date.now() + n × 24 h` was still today on the October day
// the clocks go back, and "released a day later than the last stamp" was not later. Days are counted as days.
const NOW = new Date("2026-12-01T09:00:00Z");
const today = businessDay(NOW);
const dayFrom = (days: number) => addDays(today, days);
const as = (companyID: string, role: string) => ({ authData: { userID: randomUUID(), companyID, role } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  warehouseSwitchService.forget();
  shipmentUpdate.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a company's switch between the Warehouse and Warehouse Concept", () => {
  it("is Live until a superadmin sets it; Concept counts from its cut-over day, and every change is kept", async () => {
    const c = randomUUID();
    expect(await warehouseSwitchService.get(c)).toMatchObject({ mode: "live", cutoverDay: "", switched: false, events: [] });
    for (const role of ["admin", "manager", "user"]) {
      await expect(warehouseSwitchService.set(c, superadmin, role, { mode: "concept" })).rejects.toMatchObject({ code: "permission_denied" });
    }
    await expect(warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "both" })).rejects.toThrow(/Live or Concept/);
    await expect(warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "next week" })).rejects.toThrow(/must be a date/);

    // A day still to come: the company's people still work in the Warehouse.
    const planned = await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(7), note: "after the floor test" });
    expect(planned).toMatchObject({ mode: "concept", cutoverDay: dayFrom(7), switched: false });
    expect(await warehouseSwitchService.switched(c)).toBe(false);
    // The day has come.
    const live = await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: today });
    expect(live.switched).toBe(true);
    expect(await warehouseSwitchService.switched(c)).toBe(true);
    // Back to Live: no day is kept.
    const back = await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "live", cutoverDay: today, note: "floor test failed" });
    expect(back).toMatchObject({ mode: "live", cutoverDay: "", switched: false });
    expect(back.events.map((e) => [e.mode, e.cutoverDay, e.note])).toEqual([
      ["live", "", "floor test failed"],
      ["concept", today, ""],
      ["concept", dayFrom(7), "after the floor test"],
    ]);
    // Another company is not touched.
    expect((await warehouseSwitchService.get(randomUUID())).mode).toBe("live");
  });

  // Review of fix step 4: a cut-over day moved into the future closes the module like "back to Live".
  it("a cut-over day moved from a day that has come to one still to come takes a reason", async () => {
    const c = randomUUID();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: today });
    await expect(warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(5) })).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringMatching(/Say why the cut-over day moves to a day still to come/),
    });
    expect((await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(5), note: "the scanners are late" })).switched).toBe(false);
    // Moved again while it has not come, or brought forward: nothing is asked.
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(7) });
    expect((await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: today })).switched).toBe(true);
  });

  // Test Council S4-03 / S4-13 / X-Q1: what is open is shown before the switch is changed.
  it("counts the company's positions that still hold or expect cargo", async () => {
    const c = randomUUID();
    expect((await warehouseSwitchService.get(c)).positions).toEqual({ open: 0, inStock: 0, expected: 0 });
    const [held, expected] = [randomUUID(), randomUUID()];
    shipmentData.set(held, { tradeDirection: "Import", warehouseReceivedDate: "2026-11-02" } as never);
    await warehouseImportService.importShipments(c, superadmin, [held, expected]);
    expect((await warehouseSwitchService.get(c)).positions).toEqual({ open: 2, inStock: 1, expected: 1 });
    expect((await warehouseSwitchService.get(randomUUID())).positions.open).toBe(0);
  });
});

describe("the module's guard, asked through Encore", () => {
  it("lets a switched company's admins, managers and users through, and nobody of a company that is not", async () => {
    const c = randomUUID();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(3) });
    // Before the cut-over day only a superadmin (preparing the carry-over).
    await expect(warehouseConcept.gateMovementList({}, as(c, "user"))).rejects.toMatchObject({ code: "permission_denied" });
    expect(await warehouseConcept.gateMovementList({}, as(c, "superadmin"))).toEqual({ movements: [] });
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    for (const role of ["user", "manager", "admin", "warehouse"]) {
      expect(await warehouseConcept.gateMovementList({}, as(c, role)), role).toEqual({ movements: [] });
    }
    // A warehouse account reaches only what floor mode calls (Test Council S4-Q1): not the money lines, the
    // registers, the settings or the switch - while a user of the same company reaches them as before.
    const floorOnly = { code: "permission_denied", message: expect.stringContaining("A warehouse account works in floor mode only.") };
    await expect(warehouseConcept.warehouseSettingsGet(as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    await expect(warehouseConcept.warehouseSwitchGet(as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    await expect(warehouseConcept.warehouseBondedList(as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    await expect(warehouseConcept.gateMovementReleaseGate({ id: randomUUID(), gate: "Charges", ok: true, settle: { how: "invoiced", reference: "FV1" } }, as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    expect(await warehouseConcept.warehouseSettingsGet(as(c, "user"))).toBeDefined();
    expect((await warehouseConcept.warehouseZoneList(as(c, "warehouse"))).zones).toBeDefined();
    // A role the module does not know stays out, and so does everybody of another company.
    await expect(warehouseConcept.gateMovementList({}, as(c, "guest"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(warehouseConcept.gateMovementList({}, as(randomUUID(), "warehouse"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(warehouseConcept.gateMovementList({}, as(randomUUID(), "admin"))).rejects.toMatchObject({ code: "permission_denied" });
    // The switch is read by the company's people; set by a superadmin only.
    expect((await warehouseConcept.warehouseSwitchGet(as(c, "user"))).switch).toMatchObject({ mode: "concept", switched: true });
    await expect(warehouseConcept.warehouseSwitchSet({ mode: "live" }, as(c, "admin"))).rejects.toMatchObject({ code: "permission_denied" });
    // Switched back: closed again at once.
    // Back to Live takes a reason (Test Council X-Q1 c): positions holding stock close to the company's people.
    await expect(warehouseConcept.warehouseSwitchSet({ mode: "live", note: "back" }, as(c, "superadmin"))).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/Say why the company goes back to the live Warehouse/) });
    await warehouseConcept.warehouseSwitchSet({ mode: "live", note: "back to the old floor" }, as(c, "superadmin"));
    await expect(warehouseConcept.gateMovementList({}, as(c, "manager"))).rejects.toMatchObject({ code: "permission_denied" });
    // What the live Warehouse answers the web with, for everybody.
    expect(await warehouseConcept._internalWarehouseSwitchState(as(c, "user"))).toEqual({ mode: "live", cutoverDay: "", switched: false });
  });
});

// Review of Test Council system-26: the floor's own endpoints answered a warehouse account the whole record (the
// storage charge, the notes of the money lines), and a two-person override did not say who had asked it.
describe("a warehouse account's new gate records", () => {
  // Review of Test Council system-26: floor mode's "Record a walk-in" was refused - the floor's list missed it.
  it("is a walk-in from floor mode's scan box, and nothing else", async () => {
    const c = randomUUID();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    const { movement } = await warehouseConcept.gateMovementWalkIn({ direction: "In", note: "blue Iveco, no papers" }, as(c, "warehouse"));
    expect(movement).toMatchObject({ status: "In Warehouse", note: "blue Iveco, no papers" });
    expect(movement.gateRef).toMatch(/^WALKIN-\d{6}-\d{3}$/);
    // The old `walkIn` flag on the plain create is not a walk-in: refused like any other new record.
    await expect(warehouseConcept.gateMovementCreate({ walkIn: true, note: "x" } as Parameters<typeof warehouseConcept.gateMovementCreate>[0], as(c, "warehouse"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(warehouseConcept.gateMovementCreate({ gateRef: "WCZ2026120101-3" }, as(c, "warehouse"))).rejects.toMatchObject({
      // The plain create is not on floor mode's list: the module's guard refuses it before the gate service is asked.
      code: "permission_denied",
      message: expect.stringMatching(/^A warehouse account works in floor mode/),
    });
    expect((await warehouseConcept.gateMovementCreate({ gateRef: "WCZ2026120101-3" }, as(c, "user"))).movement.gateRef).toBe("WCZ2026120101-3");
  });
});

describe("a gate record as the module answers its reader", () => {
  it("carries no money for a warehouse account, and all of it for a manager", async () => {
    const c = randomUUID();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    const m = await gateMovementService.create(c, superadmin, { gateRef: "WCZ2026120101-1", visit: "výdej", handling: "Import", loadInDate: dayFrom(-30), weightKg: 2000, measureCbm: 4 }, "superadmin");
    const managers = (await warehouseConcept.gateMovementGet({ id: m.id }, as(c, "manager"))).movement;
    expect(managers.storage.estimatedCzk).toBeGreaterThan(0);
    expect(managers.releaseGates.find((g) => g.g === "Storage settled")?.note).toMatch(/est\. CZK/);
    const hands = (await warehouseConcept.gateMovementGet({ id: m.id }, as(c, "warehouse"))).movement;
    expect(hands.storage).toMatchObject({ estimatedCzk: 0, dailyCzk: 0, chargeableDays: managers.storage.chargeableDays });
    expect(JSON.stringify(hands)).not.toMatch(/CZK/);
    const listed = (await warehouseConcept.gateMovementList({}, as(c, "warehouse"))).movements.find((x) => x.id === m.id);
    expect(listed?.storage.estimatedCzk).toBe(0);
  });

  it("tells the manager who asked a two-person override that it is theirs, and nobody else", async () => {
    const c = randomUUID();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    const m = await gateMovementService.create(c, superadmin, { gateRef: "WCZ2026120101-2", visit: "výdej", handling: "Import" }, "superadmin");
    const [eva, petr] = [randomUUID(), randomUUID()];
    await gateMovementService.override(m.id, c, eva, "telex confirmed by phone");
    const asRead = (userID: string) => warehouseConcept.gateMovementGet({ id: m.id }, { authData: { userID, companyID: c, role: "manager" } });
    expect((await asRead(eva)).movement.overrideRequest).toMatchObject({ byUserId: eva, askedByMe: true, lines: ["B/L / release order"] });
    expect((await asRead(petr)).movement.overrideRequest).toMatchObject({ byUserId: eva, askedByMe: false });
  });
});

describe("bringing in a shipment the Warehouse already holds", () => {
  it("refuses one already released; one already a position keeps it", async () => {
    const c = randomUUID();
    const [released, fresh] = [randomUUID(), randomUUID()];
    shipmentData.set(released, { tradeDirection: "Import", warehouseReceivedDate: "2026-11-02", warehouseReleasedDate: "2026-11-20" } as never);
    const res = await warehouseImportService.importShipments(c, superadmin, [released, fresh]);
    expect(res[0]).toMatchObject({ outcome: "failed", reason: "Already released from the warehouse on 20.11.2026 — there is no cargo left to bring in", taskId: null });
    expect(res[1]).toMatchObject({ outcome: "created" });
    // Released after it became a position: the import answers "already", as before.
    shipmentData.set(fresh, { warehouseReleasedDate: "2026-11-25" } as never);
    expect((await warehouseImportService.importShipments(c, superadmin, [fresh]))[0]).toMatchObject({ outcome: "already" });
  });

  it("carries the received day of import cargo: received on that day, its storage clock from it, a stock line, nothing written back", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Import", warehouseReceivedDate: "2026-11-02", pcs: "6" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const m = await gateMovementService.get(r!.movementId!, c);
    expect(m).toMatchObject({ visit: "výdej", loadInDate: "2026-11-02", status: "In Warehouse", receivedAt: null });
    expect(m.storage).toMatchObject({ started: true, startDate: "2026-11-02" });
    expect(m.events.map((e) => e.kind)).toEqual(["created", "carriedOver"]);
    expect(m.events[1]).toMatchObject({ label: "Carried over from the Warehouse: received 2026-11-02" });
    const lines = await db.select().from(warehouseStockLineTable).where(eq(warehouseStockLineTable.movementId, m.id));
    expect(lines).toHaveLength(1);
    expect(await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, m.id))).toEqual([]);
    expect(shipmentUpdate).not.toHaveBeenCalled();
  });

  it("carries the received day of export cargo as its gate-in: the receipt counted here writes no new received date", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load", warehouseReceivedDate: "2026-11-05" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const id = r!.movementId!;
    const m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ visit: "příjem", status: "In Warehouse", gateIn: pragueDayStart("2026-11-05").toISOString() });
    // The counted carry-over: the draft and the receipt with the count and the location.
    await gateMovementService.stamp(id, c, superadmin, "expDraft");
    const received = await gateMovementService.stampWithOutcome(id, c, superadmin, "expReceipt", "user", { receipt: { pieces: 4, condition: "Good", location: "B-01" } });
    expect(received.movement.gateIn).toBe(pragueDayStart("2026-11-05").toISOString());
    expect(await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, id))).toEqual([]);
    expect(shipmentUpdate).not.toHaveBeenCalled();
  });

  it("a shipment the Warehouse has not received comes in as Expected, as before", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, superadmin, [randomUUID()]);
    const m = await gateMovementService.get(r!.movementId!, c);
    expect(m).toMatchObject({ status: "Expected", loadInDate: "", gateIn: null });
    expect(m.events.map((e) => e.kind)).toEqual(["created"]);
  });
});

// Test Council S4-03: the stock is carried over before the cut-over day, while the live Warehouse still works the
// jobs - what it received or released until the day never reached the positions.
describe("a position brought in before the cut-over day", () => {
  // The 5-minute follow, with the record made due again (an import counts as a read of its shipment).
  const follow = async (c: string, id: string) => {
    await db.update(gateMovementTable).set({ shipmentCheckedAt: null }).where(eq(gateMovementTable.id, id));
    return gateMovementService.followShipments(c);
  };

  it("takes in what the live Warehouse received meanwhile, once the company is set to Warehouse Concept", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Import", pcs: "6" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const id = r!.movementId!;
    // The live Warehouse receives it after the import.
    shipmentData.set(s, { tradeDirection: "Import", pcs: "6", warehouseReceivedDate: "2026-11-28" } as never);
    // A company still on Live: a prototype record is left as it is.
    await follow(c, id);
    expect(await gateMovementService.get(id, c)).toMatchObject({ status: "Expected", loadInDate: "" });
    // Set to Concept, the day still to come: the carry-over is kept up to date.
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(3) });
    await follow(c, id);
    const m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ status: "In Warehouse", loadInDate: "2026-11-28", receivedAt: null });
    expect(m.storage).toMatchObject({ started: true, startDate: "2026-11-28" });
    expect(m.events.at(-1)).toMatchObject({ kind: "carriedOver", label: "Carried over from the Warehouse: received 28.11.2026", by: "Shipments" });
    expect(await db.select().from(warehouseStockLineTable).where(eq(warehouseStockLineTable.movementId, id))).toHaveLength(1);
    // Nothing is written back to the shipment.
    expect(await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, id))).toEqual([]);
    expect(shipmentUpdate).not.toHaveBeenCalled();
    // Read again: nothing more happens.
    await follow(c, id);
    expect((await gateMovementService.get(id, c)).events.filter((e) => e.kind === "carriedOver")).toHaveLength(1);
  });

  it("no longer shows cargo the live Warehouse released meanwhile: left on that day, its storage clock stopped", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Import", warehouseReceivedDate: "2026-11-02" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const id = r!.movementId!;
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(3) });
    shipmentData.set(s, { tradeDirection: "Import", warehouseReceivedDate: "2026-11-02", warehouseReleasedDate: "2026-11-20" } as never);
    await follow(c, id);
    const m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ status: "Released", impRelease: pragueDayStart("2026-11-20").toISOString(), loadInDate: "2026-11-02" });
    expect(m.storage).toMatchObject({ stopped: true, stopDate: "2026-11-20" });
    expect(m.events.at(-1)).toMatchObject({ kind: "carriedOver", label: "Carried over from the Warehouse: released 20.11.2026 — the cargo left before the cut-over" });
    expect(await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, id))).toEqual([]);
    expect(shipmentUpdate).not.toHaveBeenCalled();
  });

  // Review of fix step 4, B-M1: worked here, the company back to Live, released there, switched on again.
  it("worked here, released by the live Warehouse on a later day while the company was back there: it reads as left", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const id = r!.movementId!;
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    await gateMovementService.stamp(id, c, superadmin, "gateIn");
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "live", note: "back to the old floor" });
    // The live Warehouse releases it on a later day; back on Live nothing is carried.
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load", warehouseReleasedDate: dayFrom(1) } as never);
    await follow(c, id);
    expect((await gateMovementService.get(id, c)).impRelease).toBeNull();
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    await follow(c, id);
    const m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ status: "Released", impRelease: pragueDayStart(dayFrom(1)).toISOString() });
    expect(m.events.at(-1)).toMatchObject({ kind: "carriedOver", label: expect.stringMatching(/released in the live Warehouse while the company worked there$/) });
  });

  // Review of Test Council system-26: a split pick-up - two gate records of one shipment. Record A's own WH release
  // wrote the shipment's Warehouse Released; the follow read it on record B, still on the floor, as the live
  // Warehouse's: B turned Released, its storage stopped and its own WH release (PIN, hand-over, customs) was refused.
  it("does not take another record's own WH release of the same shipment for the live Warehouse's", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Import", pcs: "6" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const a = r!.movementId!;
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    const b = (await gateMovementService.create(c, superadmin, { warehouseTaskId: r!.taskId!, visit: "výdej" }, "superadmin")).id;
    // Both parts received here, every release line clear (under its transit document); A leaves on the first truck.
    for (const id of [a, b]) {
      const m = await gateMovementService.get(id, c);
      const ready = { receivedAt: NOW, loadInDate: today, status: "In Warehouse", customsMode: "T1" as const, departureMrn: "26CZ51000012345678", departureMrnBy: "Eva" };
      await gateMovementRepository.update(id, c, { ...ready, releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })) });
    }
    await gateMovementService.stamp(a, c, superadmin, "impRelease", "superadmin");
    const [sent] = await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, a));
    expect(sent).toMatchObject({ kind: "released", status: "sent", payload: { warehouseReleasedDate: today } });
    // The shipment now holds A's day, as the gate wrote it.
    shipmentData.set(s, { tradeDirection: "Import", pcs: "6", warehouseReceivedDate: today, warehouseReleasedDate: today } as never);
    await follow(c, b);
    const after = await gateMovementService.get(b, c);
    expect(after).toMatchObject({ status: "In Warehouse", impRelease: null, gateOut: null });
    expect(after.storage.stopped).toBe(false);
    expect(after.events.some((e) => e.kind === "carriedOver")).toBe(false);
  });

  it("does not take another record's own receipt of the same shipment for the live Warehouse's", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const a = r!.movementId!;
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    // The second truck of the export, not here yet.
    const b = (await gateMovementService.create(c, superadmin, { warehouseTaskId: r!.taskId!, visit: "příjem", handling: "Export" }, "superadmin")).id;
    await gateMovementService.stamp(a, c, superadmin, "gateIn");
    const [sent] = await db.select().from(shipmentOutboxTable).where(eq(shipmentOutboxTable.movementId, a));
    expect(sent).toMatchObject({ kind: "received", status: "sent", payload: { warehouseReceivedDate: today } });
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load", warehouseReceivedDate: today } as never);
    await follow(c, b);
    const after = await gateMovementService.get(b, c);
    expect(after).toMatchObject({ status: "Expected", gateIn: null });
    expect(after.events.some((e) => e.kind === "carriedOver")).toBe(false);
  });

  it("leaves a position worked here alone: its own receipt stands whatever the shipment says", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load" } as never);
    const [r] = await warehouseImportService.importShipments(c, superadmin, [s]);
    const id = r!.movementId!;
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: "" });
    await gateMovementService.stamp(id, c, superadmin, "gateIn");
    const stamped = await gateMovementService.get(id, c);
    shipmentData.set(s, { tradeDirection: "Export", loadType: "Full Load", warehouseReceivedDate: "2026-11-05", warehouseReleasedDate: "2026-11-06" } as never);
    await follow(c, id);
    const after = await gateMovementService.get(id, c);
    expect(after.gateIn).toBe(stamped.gateIn);
    expect(after.impRelease).toBeNull();
    expect(after.events.some((e) => e.kind === "carriedOver")).toBe(false);
  });
});

describe("the fence: which jobs are closed to people in Shipments and the live Warehouse", () => {
  it("names the positions of a switched company, and none before its cut-over day or in Live", async () => {
    const c = randomUUID();
    const [position, other] = [randomUUID(), randomUUID()];
    await warehouseImportService.importShipments(c, superadmin, [position]);
    const ask = () => warehouseSwitchService.switchedJobs(c, [position, other, "not-an-id"]);
    expect(await ask()).toEqual([]);
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: dayFrom(2) });
    expect(await ask()).toEqual([]);
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "concept", cutoverDay: today });
    expect(await ask()).toEqual([position]);
    // As Shipments asks it, for whoever is saving.
    expect((await warehouseConcept._internalSwitchedJobs({ shipmentIds: [position, other] }, as(c, "user"))).shipmentIds).toEqual([position]);
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "live", note: "trial over" });
    expect(await ask()).toEqual([]);
  });
});
