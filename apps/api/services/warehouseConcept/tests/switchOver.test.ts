import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { warehouseConcept } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import { db } from "../db/db";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { warehouseStockLineTable } from "../schemas/warehouseStock.schema";
import { gateMovementService } from "../services/gateMovement.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { pragueDayStart } from "../services/storage";
import { shipmentData } from "./shipmentFakes";

// Owl Council 2, step 8 (M6 / T2 / T5): who the module's guard lets through, what the import does
// with cargo the live Warehouse already holds, and which jobs the fence closes to people.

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
  shipmentUpdate.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the module's guard, asked through Encore", () => {
  it("lets every company role through with no switch, and keeps a warehouse account to floor mode", async () => {
    const c = randomUUID();
    for (const role of ["user", "manager", "admin", "superadmin", "warehouse"]) {
      expect(await warehouseConcept.gateMovementList({}, as(c, role)), role).toEqual({ movements: [] });
    }
    // A warehouse account reaches only what floor mode calls (Test Council S4-Q1): not the money lines, the
    // registers or the settings - while a user of the same company reaches them.
    const floorOnly = { code: "permission_denied", message: expect.stringContaining("A warehouse account works in floor mode only.") };
    await expect(warehouseConcept.warehouseSettingsGet(as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    await expect(warehouseConcept.warehouseBondedList(as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    await expect(warehouseConcept.gateMovementReleaseGate({ id: randomUUID(), gate: "Charges", ok: true, settle: { how: "invoiced", reference: "FV1" } }, as(c, "warehouse"))).rejects.toMatchObject(floorOnly);
    expect(await warehouseConcept.warehouseSettingsGet(as(c, "user"))).toBeDefined();
    expect((await warehouseConcept.warehouseZoneList(as(c, "warehouse"))).zones).toBeDefined();
    // A company that never had a switch row works like any other.
    expect(await warehouseConcept.gateMovementList({}, as(randomUUID(), "admin"))).toEqual({ movements: [] });
  });
});

// Review of Test Council system-26: the floor's own endpoints answered a warehouse account the whole record (the
// storage charge, the notes of the money lines), and a two-person override did not say who had asked it.
describe("a warehouse account's new gate records", () => {
  // Review of Test Council system-26: floor mode's "Record a walk-in" was refused - the floor's list missed it.
  it("is a walk-in from floor mode's scan box, and nothing else", async () => {
    const c = randomUUID();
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

describe("the fence: which jobs are closed to people in Shipments and the live Warehouse", () => {
  it("names the positions of a company, as Shipments asks it, whoever is saving", async () => {
    const c = randomUUID();
    const [position, other] = [randomUUID(), randomUUID()];
    await warehouseImportService.importShipments(c, superadmin, [position]);
    expect((await warehouseConcept._internalSwitchedJobs({ shipmentIds: [position, other, "not-an-id"] }, as(c, "user"))).shipmentIds).toEqual([position]);
    expect((await warehouseConcept._internalSwitchedJobs({ shipmentIds: [] }, as(c, "user"))).shipmentIds).toEqual([]);
    expect((await warehouseConcept._internalSwitchedJobs({ shipmentIds: [position] }, as(randomUUID(), "user"))).shipmentIds).toEqual([]);
  });
});
