import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../db/db";
import { stockLineItem, warehouseStockService as svc, zoneItem } from "../services/warehouseStock.service";

const user = randomUUID();
const now = new Date("2026-08-20T09:00:00Z");

const line = (receivedAt: string, freeDays: number, cbm: number, weightKg: number) =>
  ({
    id: "x",
    companyId: "c",
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    job: "WCZ2026081101",
    customer: "",
    shipper: "",
    pod: "",
    pieces: 1,
    packageType: "",
    weightKg,
    cbm,
    location: "A-04-2",
    receivedAt,
    freeDays,
    customs: "Free circulation",
    status: "Available",
    consol: "",
    marks: "",
  }) as Parameters<typeof stockLineItem>[0];

describe("stock on hand", () => {
  it("counts free time from the receipt date (day 1) and accrues storage once it runs out", () => {
    // Received 08-07, today 08-20: day 14 with 7 free days (08-07 … 08-13), 7 chargeable days at
    // max(2.6 × 22, 120) = 120 CZK.
    expect(stockLineItem(line("2026-08-07", 7, 2.6, 1180), now)).toMatchObject({
      daysInStock: 14,
      overFreeTime: 7,
      freeTimeState: "Chargeable",
      lastFreeDay: "2026-08-13",
      chargeableDays: 7,
      accruedCzk: 840,
      wm: 2.6,
    });
    // w/m is the larger of cbm and tonnes; with 2 free days left or fewer it is expiring.
    expect(stockLineItem(line("2026-08-15", 7, 2.9, 3980), now)).toMatchObject({ wm: 3.98, daysInStock: 6, overFreeTime: -1, freeTimeState: "Expiring", accruedCzk: 0 });
    expect(stockLineItem(line("2026-08-19", 7, 1, 100), now).freeTimeState).toBe("Within free time");
    // Prague dates: 23:30 UTC on 08-20 is already 08-21 in the warehouse.
    expect(stockLineItem(line("2026-08-21", 7, 1, 100), new Date("2026-08-20T23:30:00Z")).daysInStock).toBe(1);
  });

  it("validates lines and keeps them per company", async () => {
    const c = randomUUID();
    const created = await svc.createStockLine(c, { job: " WCZ2026082001 ", receivedAt: "2026-08-20", location: "a-04-2", pieces: 6, cbm: 5.4, weightKg: 2180 });
    expect(created).toMatchObject({ job: "WCZ2026082001", location: "A-04-2", status: "Available", customs: "Free circulation", freeDays: 7 });

    await expect(svc.createStockLine(c, { job: "X", receivedAt: "20.8.2026" })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(svc.updateStockLine(created.id, c, { status: "Lost" })).rejects.toThrow(/Status/);
    await expect(svc.updateStockLine(created.id, c, { pieces: -1 })).rejects.toThrow(/negative/);
    await expect(svc.updateStockLine(created.id, randomUUID(), { pieces: 2 })).rejects.toThrow(/not found/);

    expect((await svc.updateStockLine(created.id, c, { status: "Allocated", consol: "CZM0000231" })).status).toBe("Allocated");
    await svc.deleteStockLine(created.id, c);
    expect(await svc.listStockLines(c)).toEqual([]);
  });
});

describe("zones", () => {
  // The capacity is pallet positions; occupancy counted the lines' pieces against it (500 cartons
  // in a 120-position zone read 417 %). A position in use is a location holding stock now.
  it("count the pallet positions in use: the distinct locations of the zone holding stock", async () => {
    const lines = [
      { location: "A-04-2", pieces: 500 },
      // Another line in the same position shares it.
      { location: "A-04-2", pieces: 6 },
      { location: "A-04-3", pieces: 5 },
      { location: "A-01-1", pieces: 2 },
      { location: "B-02-1", pieces: 12 },
    ];
    const zone = { id: "z", companyId: "c", deletedAt: null, createdAt: now, updatedAt: now, name: "", blockedBays: "", note: "" };
    expect(zoneItem({ ...zone, code: "A", bays: 10, capacity: 120 }, lines)).toMatchObject({ usedBays: 2, occupied: 3, fullPercent: 3 });
    // Floor zones (no pallet capacity) count bays instead.
    expect(zoneItem({ ...zone, code: "B", bays: 4, capacity: 0 }, lines)).toMatchObject({ usedBays: 1, occupied: 1, fullPercent: 25 });
    // A zone code with digits counts its bays as well.
    expect(zoneItem({ ...zone, code: "Z1", bays: 4, capacity: 0 }, [{ location: "Z1-03-1" }, { location: "Z1-03-2" }, { location: "Z1-04" }])).toMatchObject({ usedBays: 2, occupied: 3 });

    const c = randomUUID();
    const z = await svc.createZone(c, { code: "c", name: "Bonded cage (T1)", bays: 6, capacity: 48, blockedBays: "c-05, ,c-06" });
    expect(z).toMatchObject({ code: "C", blockedBays: "C-05, C-06", usedBays: 0 });
    await svc.createStockLine(c, { job: "WCZ2026082002", receivedAt: "2026-08-13", location: "C-02-2", pieces: 3 });
    expect((await svc.listZones(c))[0]).toMatchObject({ usedBays: 1, occupied: 1, fullPercent: 2 });
  });
});

describe("movements and bonded register", () => {
  it("records movements with who and when, and discharges bonded entries by balance", async () => {
    const c = randomUUID();
    const m = await svc.recordMovement(c, user, { type: "Put-away", job: "WCZ2026082001", pieces: 6, fromLocation: "Dock 2", toLocation: "A-04-2" });
    expect(m.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    // With no time given it is now in Prague, as the automatic rows: 09:00 UTC is 11:00 in summer
    // (it was the UTC time, so it sorted before the rows around it).
    expect((await svc.recordMovement(c, user, { type: "Transfer", job: "WCZ2026082001" }, now)).at).toBe("2026-08-20T11:00");
    expect((await svc.recordMovement(c, user, { type: "Transfer", job: "WCZ2026082001" }, new Date("2026-12-31T23:30:00Z"))).at).toBe("2027-01-01T00:30");
    await expect(svc.recordMovement(c, user, { type: "Teleport" })).rejects.toThrow(/Movement type/);
    expect(await svc.listMovements(c)).toHaveLength(3);

    const entry = await svc.createBonded(c, { mrn: "26cz510000001234a7", job: "WCZ2026081301", entryDate: "2026-08-13", pieces: 3 });
    expect(entry).toMatchObject({ mrn: "26CZ510000001234A7", balance: 3, status: "In stock" });
    // Owl Council 2, C6: a hand-made customs entry is changed and deleted by a manager only.
    await expect(svc.updateBonded(entry.id, c, { balance: 0 }, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(svc.deleteBonded(entry.id, c, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(await svc.updateBonded(entry.id, c, { balance: 0, discharge: "2026-08-20 · 40 00 release" }, user, "manager")).toMatchObject({ status: "Discharged" });
    await expect(svc.createBonded(c, { mrn: " " })).rejects.toThrow(/required/);
    // Mock test CU30-2107: an MRN's format is asked, as on the position; the entry's other fields still save.
    await expect(svc.createBonded(c, { mrn: "26CZ5100001234A7", entryDate: "2026-08-13", pieces: 3 })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(svc.updateBonded(entry.id, c, { mrn: "nonsense" }, user, "manager")).rejects.toMatchObject({ code: "invalid_argument" });
    // An entry stored before the check opens and saves with the number it has.
    await db.execute(sql`UPDATE warehouse_bonded_entry SET mrn = '26CZ5100001234A7' WHERE id = ${entry.id}`);
    expect(await svc.updateBonded(entry.id, c, { mrn: "26CZ5100001234A7", consignee: "ACME" }, user, "manager")).toMatchObject({ mrn: "26CZ5100001234A7", consignee: "ACME" });
    // CU30-2101: written with no colli, it is in stock until its discharge is filled in - in the open list too.
    const none = await svc.createBonded(c, { mrn: "26CZ510000005555A1", entryDate: "2026-08-13", pieces: 0 });
    expect(none).toMatchObject({ balance: 0, status: "In stock" });
    expect((await svc.listBonded(c)).find((b) => b.id === none.id)).toMatchObject({ status: "In stock" });
    expect(await svc.updateBonded(none.id, c, { discharge: "2026-08-20 · 40 00 release" }, user, "manager")).toMatchObject({ status: "Discharged" });
  });
});

// Group recheck WC-0931/0932/0962: the forms send an emptied number box as null, which the API
// refused with a raw "unable to decode request body". Colli / weight / volume save as 0; free days
// and the balance keep their default (new) or what was there (edit).
describe("empty number boxes", () => {
  it("save a stock line, a movement and a bonded entry with empty Colli, weight and volume", async () => {
    const c = randomUUID();
    const line = await svc.createStockLine(c, { job: "WCZ2026082003", receivedAt: "2026-08-20", pieces: null, weightKg: null, cbm: null, freeDays: null });
    expect(line).toMatchObject({ pieces: 0, weightKg: 0, cbm: 0, freeDays: 7 });
    const edited = await svc.updateStockLine(line.id, c, { pieces: 4, freeDays: 10 });
    expect(await svc.updateStockLine(edited.id, c, { pieces: null, freeDays: null })).toMatchObject({ pieces: 0, freeDays: 10 });

    expect(await svc.recordMovement(c, user, { type: "Transfer", job: "WCZ2026082003", pieces: null })).toMatchObject({ pieces: 0 });

    const entry = await svc.createBonded(c, { mrn: "26CZ510000001235A1", job: "WCZ2026082003", entryDate: "2026-08-20", pieces: null, weightKg: null, balance: null });
    expect(entry).toMatchObject({ pieces: 0, weightKg: 0, balance: 0 });
    const filled = await svc.createBonded(c, { mrn: "26CZ510000001236A1", job: "WCZ2026082004", entryDate: "2026-08-20", pieces: 5, weightKg: null, balance: null });
    expect(filled).toMatchObject({ pieces: 5, balance: 5 });
    expect(await svc.updateBonded(filled.id, c, { weightKg: null, balance: null }, user, "manager")).toMatchObject({ weightKg: 0, balance: 5 });
  });
});

describe("a long-stored line is never cut off by newer closed ones", () => {
  it("lists and edits an old open line under 5001 newer closed lines", async () => {
    const c = randomUUID();
    const old = await svc.createStockLine(c, { job: "WCZ2025010001", receivedAt: "2025-01-15", location: "A-01-1", pieces: 3 });
    // 5001 lines that left since, all newer than the open one.
    await db.execute(sql`
      INSERT INTO warehouse_stock_line (company_id, job, received_at, status, created_at)
      SELECT ${c}::uuid, 'WCZ2026' || lpad(g::text, 6, '0'), '2026-10-01', 'Picked', now() + (g || ' seconds')::interval
      FROM generate_series(1, 5001) g`);
    const all = await svc.listStockLines(c);
    expect(all.some((l) => l.id === old.id)).toBe(true);
    expect((await svc.listStockLines(c, { openOnly: true })).map((l) => l.id)).toEqual([old.id]);
    // Saved and answered (before: saved, then 404 because the line was past the newest 5000).
    expect(await svc.updateStockLine(old.id, c, { location: "B-02-1" })).toMatchObject({ id: old.id, location: "B-02-1" });
  });
});
