import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {}, warehouse: { _internalPickupPlates: async () => ({ jobs: [] }) } }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { warehouseDueIn } from "../../services/warehouseDueIn.service";

// The jobs due at the warehouse, against the shipments database: not received, not released, not cancelled, ETA
// Warehouse set and less than 7 days from the Prague day (or passed), or booked on an export sailing with its cut-off within 7 days or passed. Runs only under the Encore test runner
// (SHIPMENTS_DB_TESTS=1, services/shipments/tests/db).

let jobs = 0;
const pragueDay = async (plusDays: number): Promise<string> => {
  const r = await db.execute(sql`SELECT ((now() AT TIME ZONE 'Europe/Prague')::date + ${plusDays}::int)::text AS d`);
  return (r.rows[0] as { d: string }).d;
};
const newShipment = async (companyId: string, v: Partial<typeof shipmentTable.$inferInsert> = {}) => {
  jobs += 1;
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${String(jobs).padStart(8, "0")}`, tradeDirection: "Import", ...v }).returning();
  return row!.id;
};
const idsOf = async (companyId: string, limit?: number) => (await warehouseDueIn(companyId, limit)).shipments.map((s) => s.shipmentId);

describe("the jobs due at the warehouse", () => {
  it("lists a job with ETA Warehouse within 7 days, not received", async () => {
    const company = randomUUID();
    const soon = await newShipment(company, { etaWarehouse: await pragueDay(3) });
    const edge = await newShipment(company, { etaWarehouse: await pragueDay(6) });
    expect(await idsOf(company)).toEqual([soon, edge]);
  });

  it("lists a job whose ETA Warehouse has passed and is not received", async () => {
    const company = randomUUID();
    const late = await newShipment(company, { etaWarehouse: await pragueDay(-4) });
    const today = await newShipment(company, { etaWarehouse: await pragueDay(0) });
    const out = await warehouseDueIn(company);
    expect(out.shipments.map((s) => s.shipmentId)).toEqual([late, today]);
    expect(out.truncated).toBe(false);
  });

  it("leaves out a job with ETA 7 or more days away, a received one, a released one, one with no ETA Warehouse, a deleted one, another company's", async () => {
    const company = randomUUID();
    const other = randomUUID();
    const due = await newShipment(company, { etaWarehouse: await pragueDay(1) });
    await newShipment(company, { etaWarehouse: await pragueDay(7) });
    await newShipment(company, { etaWarehouse: await pragueDay(30) });
    await newShipment(company, { etaWarehouse: await pragueDay(1), warehouseReceivedDate: await pragueDay(0) });
    await newShipment(company, { etaWarehouse: await pragueDay(1), warehouseReleasedDate: await pragueDay(0) });
    await newShipment(company, {});
    await newShipment(company, { etaWarehouse: await pragueDay(1), deletedAt: new Date() });
    await newShipment(other, { etaWarehouse: await pragueDay(1) });
    expect(await idsOf(company)).toEqual([due]);
  });

  it("leaves out a cancelled job: nothing comes to the warehouse on it", async () => {
    const company = randomUUID();
    const due = await newShipment(company, { etaWarehouse: await pragueDay(1) });
    await newShipment(company, { etaWarehouse: await pragueDay(1), status: CANCELLED_STATUS, cancelReason: "Customer withdrew" });
    expect(await idsOf(company)).toEqual([due]);
  });

  it("caps at the limit and says truncated", async () => {
    const company = randomUUID();
    const first = await newShipment(company, { etaWarehouse: await pragueDay(-2) });
    const second = await newShipment(company, { etaWarehouse: await pragueDay(-1) });
    await newShipment(company, { etaWarehouse: await pragueDay(2) });
    const out = await warehouseDueIn(company, 2);
    expect(out.shipments.map((s) => s.shipmentId)).toEqual([first, second]);
    expect(out.truncated).toBe(true);
    expect((await warehouseDueIn(company, 3)).truncated).toBe(false);
  });

  it("pages by offset in a stable order, with no job on two pages", async () => {
    const company = randomUUID();
    const ids: string[] = [];
    // The same ETA for all: the order falls to job number, then id.
    const day = await pragueDay(1);
    for (let i = 0; i < 5; i++) ids.push(await newShipment(company, { etaWarehouse: day }));
    const one = await warehouseDueIn(company, 2, 0);
    const two = await warehouseDueIn(company, 2, 2);
    const three = await warehouseDueIn(company, 2, 4);
    expect([...one.shipments, ...two.shipments, ...three.shipments].map((s) => s.shipmentId)).toEqual(ids);
    expect([one.truncated, two.truncated, three.truncated]).toEqual([true, true, false]);
  });
});

describe("cargo of an export sailing (Council Outlay 19, W2)", () => {
  const newSailing = async (companyId: string, more: Partial<typeof coLoadingSailingTable.$inferInsert> = {}, direction: "import" | "export" = "export") => {
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: `TEST ${randomUUID()}`, serviceName: `T ${randomUUID()}`, mode: "sea_lcl", direction, origin: "Praha (CZPRG)", destination: "Shanghai (CNSHA)", frequency: "weekly" }).returning();
    const [row] = await db
      .insert(coLoadingSailingTable)
      .values({ companyId, serviceId: service!.id, vessel: "MSC Anna", voyage: "445W", pol: "Hamburg (DEHAM)", pod: "Shanghai (CNSHA)", hub: "Praha (CZPRG)", containerType: "40' HC", ...more })
      .returning();
    return row!.id;
  };
  const booked = async (companyId: string, sailingId: string, more: Partial<typeof coLoadingSailingShipmentTable.$inferInsert> = {}, shipment: Partial<typeof shipmentTable.$inferInsert> = {}) => {
    const shipmentId = await newShipment(companyId, { tradeDirection: "Export", ...shipment });
    await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId, shipmentId, ...more });
    return shipmentId;
  };

  it("is due from 7 days before the cut-off until the sailing leaves, with the sailing named, the earliest day first", async () => {
    const company = randomUUID();
    const late = await booked(company, await newSailing(company, { cutoffDate: await pragueDay(-2), stage: "closed" }));
    const edge = await booked(company, await newSailing(company, { cutoffDate: await pragueDay(7), cutoffTime: "14:00" }));
    const byEta = await newShipment(company, { etaWarehouse: await pragueDay(1) });
    // Too far, no cut-off, gone, and an import sailing: none is waited for.
    await booked(company, await newSailing(company, { cutoffDate: await pragueDay(8) }));
    await booked(company, await newSailing(company));
    await booked(company, await newSailing(company, { cutoffDate: await pragueDay(-2), stage: "departed" }));
    await booked(company, await newSailing(company, { cutoffDate: await pragueDay(1) }, "import"));
    const { shipments } = await warehouseDueIn(company);
    expect(shipments.map((s) => s.shipmentId)).toEqual([late, byEta, edge]);
    expect(shipments.map((s) => s.sailing)).toEqual([
      { name: "MSC Anna 445W", hub: "Praha (CZPRG)", cutoffDate: await pragueDay(-2), cutoffTime: "", late: true },
      undefined,
      { name: "MSC Anna 445W", hub: "Praha (CZPRG)", cutoffDate: await pragueDay(7), cutoffTime: "14:00", late: false },
    ]);
    expect(shipments[0]!.etaWarehouse).toBe("");
  });

  it("is not once it is received, marked in the hub or left behind, taken off the sailing, or another company's", async () => {
    const [company, other] = [randomUUID(), randomUUID()];
    const sailing = await newSailing(company, { cutoffDate: await pragueDay(1) });
    const due = await booked(company, sailing);
    await booked(company, sailing, {}, { warehouseReceivedDate: await pragueDay(0) });
    for (const loadState of ["in_hub", "loaded", "short_shipped"]) await booked(company, sailing, { loadState });
    await booked(company, sailing, { deletedAt: new Date() });
    await booked(other, await newSailing(other, { cutoffDate: await pragueDay(1) }));
    expect(await idsOf(company)).toEqual([due]);
  });
});
