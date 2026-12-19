import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";

// The jobs' claims files are Shipments' (its own test: shipments/tests/db/openClaims); none is open unless a test says so.
const openClaims = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ auth: { _internalServiceUser: async () => ({ userId: "00000000-0000-4000-8000-000000000009" }) }, customers: {}, holidays: {}, quotes: {}, shipments: { _internalOpenClaims: openClaims } }));

import { db } from "../../db/db";
import { clearPersonalData } from "../../services/retention.service";
import { truckingConsignmentTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable } from "../../schemas/avizace.schema";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";
import { truckingPortalSessionTable, truckingPortalUserTable } from "../../schemas/portal.schema";
import { REMOVED } from "../../lib/retention";
import { retentionRepository } from "../../repositories/retention.repository";
import { truckingSettingsTable } from "../../schemas/truckingSettings.schema";

// The retention job against the trucking database (Owl Council 3, D29): what it clears, what it
// leaves, and the history's guard - only the job may take personal data out of an entry. Runs only
// under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db).

const c = truckingConsignmentTable;
const t = truckingTripTable;
const e = truckingEventTable;
let seq = 0;

beforeEach(() => void openClaims.mockReset().mockResolvedValue({ shipmentIds: [] }));

const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "Jan Novák", contactPhone: "+420 777 000 111" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(c)
    .values({
      companyId,
      ref: `TCZ2099${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      customerName: "Alfa",
      pickupDate: "2025-10-01",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      avizace: { at: daysAgo(400).toISOString(), by: "Petr", channel: "PHONE", contact: "Eva Malá", agreedFrom: null, agreedTo: null, note: "" },
      ...over,
    })
    .returning();
  return row!;
}

const delivered = (days: number): Partial<NewTruckingConsignmentRecord> => ({ pickedUpAt: daysAgo(days + 1), deliveredAt: daysAgo(days), status: "DELIVERED" });

async function trip(companyId: string, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(t)
    .values({ companyId, ref: `LCZ2099${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo", plannedPickupDate: "2025-10-01", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222", createdAt: daysAgo(420), ...over })
    .returning();
  return row!;
}

async function event(companyId: string, over: Partial<typeof e.$inferInsert>) {
  const [row] = await db.insert(e).values({ companyId, kind: "avizace_recorded", byName: "Petr", payload: { changes: {} }, ...over }).returning();
  return row!;
}

const read = async (id: string) => (await db.select().from(c).where(eq(c.id, id)))[0]!;
const readTrip = async (id: string) => (await db.select().from(t).where(eq(t.id, id)))[0]!;
const readEvent = async (id: string) => (await db.select().from(e).where(eq(e.id, id)))[0]!;

describe("the retention job", () => {
  it("clears stop and delivery notice contacts 12 months after the delivery, in the booking and its history, and nothing younger", async () => {
    const company = randomUUID();
    const old = await consignment(company, delivered(400));
    const young = await consignment(company, delivered(300));
    const open = await consignment(company);
    const cancelled = await consignment(company, { status: "CANCELLED", cancelledAt: daysAgo(380) });
    const oldEvent = await event(company, {
      consignmentId: old.id,
      payload: { changes: { avizace: { before: null, after: { contact: "Eva Malá", channel: "PHONE" } } }, summary: "Delivery notice given by phone to Eva Malá" },
    });
    const youngEvent = await event(company, {
      consignmentId: young.id,
      payload: { changes: { avizace: { before: null, after: { contact: "Eva Malá", channel: "PHONE" } } }, summary: "Delivery notice given by phone to Eva Malá" },
    });

    await clearPersonalData(NOW, company, "test");

    const cleared = await read(old.id);
    expect(cleared.pickup).toMatchObject({ contactName: "", contactPhone: "", city: "Praha" });
    expect(cleared.delivery).toMatchObject({ contactName: "", contactPhone: "" });
    expect(cleared.avizace).toMatchObject({ contact: "", by: "Petr" });
    expect(cleared.personalDataClearedAt).not.toBeNull();
    expect(cleared.version).toBe(old.version + 1);
    expect((await read(cancelled.id)).delivery).toMatchObject({ contactName: "" });
    expect((await read(young.id)).delivery).toMatchObject({ contactName: "Jan Novák" });
    expect((await read(open.id)).delivery).toMatchObject({ contactName: "Jan Novák" });

    const scrubbed = await readEvent(oldEvent.id);
    expect(scrubbed.payload.summary).toBe("Delivery notice given by phone");
    expect(scrubbed.payload.changes.avizace!.after).toMatchObject({ contact: "" });
    expect(scrubbed.at).toEqual(oldEvent.at);
    expect((await readEvent(youngEvent.id)).payload.summary).toBe("Delivery notice given by phone to Eva Malá");

    // A second run finds nothing left.
    const again = await clearPersonalData(NOW, company, "test");
    expect([...again.values()].every((r) => r.consignments === 0 && r.events === 0)).toBe(true);
  });

  it("keeps them while a delivery exception is open and 12 months after it was closed (Owl Council 4, K24)", async () => {
    const company = randomUUID();
    const [open, recent, longAgo] = [await consignment(company, delivered(400)), await consignment(company, delivered(400)), await consignment(company, delivered(800))];
    const ex = (consignmentId: string, closedAt: Date | null) =>
      db.insert(truckingExceptionTable).values({ companyId: company, consignmentId, kind: "DAMAGE", description: "Wet cartons", closedAt, ...(closedAt ? { decision: "ABSORB" as const } : {}) } as never);
    await ex(open.id, null);
    await ex(recent.id, daysAgo(30));
    await ex(longAgo.id, daysAgo(700));
    await clearPersonalData(NOW, company, "test");
    expect((await read(open.id)).pickup.contactName).toBe("Jan Novák");
    expect((await read(recent.id)).pickup.contactName).toBe("Jan Novák");
    expect((await read(longAgo.id)).pickup.contactName).toBe("");
  });

  it("keeps them while the job has a claim, and clears no booking when the claims cannot be read (Owl Council 4, K24)", async () => {
    const company = randomUUID();
    const [claimed, free] = [await consignment(company, delivered(400)), await consignment(company, delivered(400))];
    openClaims.mockRejectedValueOnce(new Error("shipments down"));
    await expect(clearPersonalData(NOW, company, "Jana")).rejects.toMatchObject({ code: "unavailable" });
    expect((await read(free.id)).pickup.contactName).toBe("Jan Novák");

    openClaims.mockResolvedValue({ shipmentIds: [claimed.shipmentId] });
    await clearPersonalData(NOW, company, "test");
    // Asked as the company, for the jobs past the period only.
    const [asked, as] = openClaims.mock.calls.at(-1)!;
    expect([...asked.shipmentIds].sort()).toEqual([claimed.shipmentId, free.shipmentId].sort());
    expect(as.authData).toMatchObject({ companyID: company });
    expect((await read(claimed.id)).pickup.contactName).toBe("Jan Novák");
    expect((await read(free.id)).pickup.contactName).toBe("");
  });

  it("clears a trip's driver once every booking on it is past the period, and in its history", async () => {
    const company = randomUUID();
    const doneTrip = await trip(company);
    await consignment(company, { ...delivered(400), tripId: doneTrip.id });
    const liveTrip = await trip(company);
    await consignment(company, { ...delivered(100), tripId: liveTrip.id });
    const cancelledTrip = await trip(company, { cancelledAt: daysAgo(390), status: "CANCELLED" });
    const driverEvent = await event(company, {
      kind: "trip_updated",
      tripId: doneTrip.id,
      payload: { changes: { driverName: { before: "", after: "Petr Svoboda" } }, summary: "Trip: changed driverName" },
    });

    await clearPersonalData(NOW, company, "test");

    expect(await readTrip(doneTrip.id)).toMatchObject({ driverName: "", driverPhone: "", version: doneTrip.version + 1 });
    expect((await readTrip(doneTrip.id)).personalDataClearedAt).not.toBeNull();
    expect(await readTrip(cancelledTrip.id)).toMatchObject({ driverName: "", driverPhone: "" });
    expect(await readTrip(liveTrip.id)).toMatchObject({ driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect((await readEvent(driverEvent.id)).payload.changes.driverName).toEqual({ before: "", after: REMOVED });
  });

  it("clears a portal login's IP and browser after 6 months", async () => {
    const company = randomUUID();
    const [user] = await db
      .insert(truckingPortalUserTable)
      .values({ companyId: company, haulierCustomerId: randomUUID(), email: `r${++seq}@bravo.cz`, name: "Eva", createdBy: randomUUID() })
      .returning();
    const session = (createdAt: Date) => ({
      companyId: company,
      userId: user!.id,
      tokenHash: randomUUID().replace(/-/g, "").padEnd(64, "0"),
      createdAt,
      expiresAt: createdAt,
      absoluteExpiresAt: createdAt,
      ip: "203.0.113.5",
      userAgent: "Firefox",
    });
    const [old] = await db.insert(truckingPortalSessionTable).values(session(daysAgo(200))).returning();
    const [young] = await db.insert(truckingPortalSessionTable).values(session(daysAgo(30))).returning();

    await clearPersonalData(NOW, company, "test");

    const s = async (id: string) => (await db.select().from(truckingPortalSessionTable).where(eq(truckingPortalSessionTable.id, id)))[0]!;
    expect(await s(old!.id)).toMatchObject({ ip: "", userAgent: "" });
    expect(await s(young!.id)).toMatchObject({ ip: "203.0.113.5", userAgent: "Firefox" });
  });

  it("records a run in a company that never saved its settings, without making a settings row", async () => {
    const company = randomUUID();
    await consignment(company, delivered(400));
    await clearPersonalData(NOW, company, "Jana");
    expect(await retentionRepository.lastRun(company)).toMatchObject({ by: "Jana", consignments: 1 });
    expect(await db.select().from(truckingSettingsTable).where(eq(truckingSettingsTable.companyId, company))).toEqual([]);
  });
});

// Review of system-26: the daily run read and wrote every company's rows in one go, none of them by its company.
describe("company by company", () => {
  it("a company's run clears its own bookings, trips and logins only, and the daily run walks every company with Trucking data", async () => {
    const alfa = randomUUID();
    const bravo = randomUUID();
    const alfaOld = await consignment(alfa, delivered(400));
    const bravoOld = await consignment(bravo, delivered(400));
    const bravoTrip = await trip(bravo);
    await consignment(bravo, { ...delivered(400), tripId: bravoTrip.id });

    const alfaRun = await clearPersonalData(NOW, alfa, "test");
    expect([...alfaRun.keys()]).toEqual([alfa]);
    expect(alfaRun.get(alfa)).toMatchObject({ consignments: 1, trips: 0, by: "test" });
    expect((await read(alfaOld.id)).delivery).toMatchObject({ contactName: "" });
    // Bravo's rows are not Alfa's to clear.
    expect((await read(bravoOld.id)).delivery).toMatchObject({ contactName: "Jan Novák" });
    expect(await readTrip(bravoTrip.id)).toMatchObject({ driverName: "Petr Svoboda" });

    const daily = await clearPersonalData(NOW);
    expect(daily.get(bravo)).toMatchObject({ consignments: 2, trips: 1, by: "the daily job" });
    // Alfa is walked too, and has nothing left.
    expect(daily.get(alfa)).toMatchObject({ consignments: 0, trips: 0, events: 0 });
    expect((await read(bravoOld.id)).delivery).toMatchObject({ contactName: "" });
    expect(await readTrip(bravoTrip.id)).toMatchObject({ driverName: "", driverPhone: "" });
  });
});

// Review of system-26: a returned booking kept the consignee's contact in returned.delivery, and a booking whose stops held
// no contact (typed out by hand) kept it in its history.
describe("what a finished booking keeps elsewhere", () => {
  it("clears the consignee's contact a return to the sender keeps, and the history of a booking whose stops hold none", async () => {
    const company = randomUUID();
    const returned = await consignment(company, {
      ...delivered(400),
      returned: { at: daysAgo(402).toISOString(), by: "Jana", reason: "Refused by the consignee", delivery: stopOf("DELIVERY") } as NewTruckingConsignmentRecord["returned"],
    });
    const typedOut = await consignment(company, { ...delivered(400), pickup: { ...stopOf("PICKUP"), contactName: "", contactPhone: "" }, delivery: { ...stopOf("DELIVERY"), contactName: "", contactPhone: "" }, avizace: null });
    const history = await event(company, {
      kind: "consignment_updated",
      consignmentId: typedOut.id,
      payload: { changes: { delivery: { before: { contactName: "Jan Novák", contactPhone: "+420 777 000 111" }, after: { contactName: "", contactPhone: "" } } }, summary: "Changed delivery" },
    });

    await clearPersonalData(NOW, company, "test");

    const r = await read(returned.id);
    expect(r.returned!.delivery).toMatchObject({ contactName: "", contactPhone: "", city: "Praha" });
    expect(r.returned).toMatchObject({ reason: "Refused by the consignee", by: "Jana" });
    expect((await readEvent(history.id)).payload.changes.delivery!.before).toMatchObject({ contactName: "", contactPhone: "" });
    expect((await read(typedOut.id)).personalDataClearedAt).not.toBeNull();
    // Cleared once: the next run reads neither again.
    const again = await clearPersonalData(NOW, company, "test");
    expect(again.get(company)).toMatchObject({ consignments: 0, events: 0 });
  });
});

describe("the history stays append-only", () => {
  it("refuses a change or a delete outside the retention job, and any change but the payload inside it", async () => {
    const company = randomUUID();
    const row = await event(company, { payload: { changes: {}, summary: "x" } });
    await expect(db.update(e).set({ payload: { changes: {}, summary: "y" } }).where(eq(e.id, row.id))).rejects.toThrow();
    await expect(db.delete(e).where(eq(e.id, row.id))).rejects.toThrow();
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('trucking.retention', 'on', true)`);
        await tx.update(e).set({ byName: "Someone else" }).where(eq(e.id, row.id));
      }),
    ).rejects.toThrow();
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('trucking.retention', 'on', true)`);
        await tx.delete(e).where(eq(e.id, row.id));
      }),
    ).rejects.toThrow();
    expect((await readEvent(row.id)).payload.summary).toBe("x");
  });
});
