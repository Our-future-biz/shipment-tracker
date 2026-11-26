import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { warehouseConcept } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { db } from "../db/db";
import { shipmentOutboxTable } from "../schemas/shipmentOutbox.schema";
import { warehouseStockLineTable } from "../schemas/warehouseStock.schema";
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
const today = businessDay(new Date());
const dayFrom = (days: number) => businessDay(new Date(Date.now() + days * 86_400_000));
const as = (companyID: string, role: string) => ({ authData: { userID: randomUUID(), companyID, role } });

beforeEach(() => {
  warehouseSwitchService.forget();
  shipmentUpdate.mockClear();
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
    // A role the module does not know stays out, and so does everybody of another company.
    await expect(warehouseConcept.gateMovementList({}, as(c, "guest"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(warehouseConcept.gateMovementList({}, as(randomUUID(), "warehouse"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(warehouseConcept.gateMovementList({}, as(randomUUID(), "admin"))).rejects.toMatchObject({ code: "permission_denied" });
    // The switch is read by the company's people; set by a superadmin only.
    expect((await warehouseConcept.warehouseSwitchGet(as(c, "user"))).switch).toMatchObject({ mode: "concept", switched: true });
    await expect(warehouseConcept.warehouseSwitchSet({ mode: "live" }, as(c, "admin"))).rejects.toMatchObject({ code: "permission_denied" });
    // Switched back: closed again at once.
    await warehouseConcept.warehouseSwitchSet({ mode: "live", note: "back" }, as(c, "superadmin"));
    await expect(warehouseConcept.gateMovementList({}, as(c, "manager"))).rejects.toMatchObject({ code: "permission_denied" });
    // What the live Warehouse answers the web with, for everybody.
    expect(await warehouseConcept._internalWarehouseSwitchState(as(c, "user"))).toEqual({ mode: "live", cutoverDay: "", switched: false });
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
    await warehouseSwitchService.set(c, superadmin, "superadmin", { mode: "live" });
    expect(await ask()).toEqual([]);
  });
});
