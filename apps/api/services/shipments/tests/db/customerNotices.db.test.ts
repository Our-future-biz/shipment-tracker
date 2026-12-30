import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const customersClient = vi.hoisted(() => ({ _internalNoteFromShipment: vi.fn() }));
vi.mock("~encore/clients", () => ({ auth: {}, customers: customersClient, invoicing: {}, quotes: {} }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/companyUsers", async (original) => ({ ...(await original<object>()), userEmailOf: async () => "jan@firma.cz" }));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentCustomerNoticeTable } from "../../schemas/shipmentCustomerNotice.schema";
import { shipmentAttachmentRepository } from "../../repositories/shipmentAttachment.repository";
import { shipmentCustomerNoticeRepository } from "../../repositories/shipmentCustomerNotice.repository";
import { trackingBellRepository } from "../../repositories/trackingBell.repository";
import { customerNoticeService } from "../../services/customerNotice.service";
import { trackingBellService } from "../../services/trackingBell.service";

// Migration 0066 against the shipments database: what was told, what the bell reads from it. Runs
// only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const USER = randomUUID();
const COLLEAGUE = randomUUID();

const newShipment = async (over: Partial<typeof shipmentTable.$inferInsert> = {}) => {
  const companyId = randomUUID();
  const [row] = await db
    .insert(shipmentTable)
    .values({ companyId, jobNumber: "CZ00000001", tradeDirection: "Import", personInCharge: "jan@firma.cz", estimatedArrival: "2026-12-09", ...over })
    .returning();
  return row!;
};

describe("what the customer was told", () => {
  it("keeps the dates as they stand", async () => {
    const s = await newShipment();
    const row = await customerNoticeService.record(s.id, s.companyId, USER, { kind: "status", channel: "email", toldTo: "jana@alza.cz" });
    expect(row).toMatchObject({ etaPod: "2026-12-09", toldById: USER, kind: "status" });
  });

  it("the database refuses an unknown kind or channel", async () => {
    const s = await newShipment();
    await expect(customerNoticeService.record(s.id, s.companyId, USER, { kind: "gossip", channel: "email" })).rejects.toThrow();
  });

  it("the bell says so when a date told has moved, until the customer is told again", async () => {
    const s = await newShipment();
    await customerNoticeService.record(s.id, s.companyId, USER, { kind: "status", channel: "email" });
    expect((await trackingBellService.notices(s.companyId, USER)).filter((n) => n.kind === "not_told")).toEqual([]);
    await db.update(shipmentTable).set({ estimatedArrival: "2026-12-16" }).where(eq(shipmentTable.id, s.id));
    expect((await trackingBellService.notices(s.companyId, USER)).filter((n) => n.kind === "not_told")).toMatchObject([{ text: "ETA: told 09.12.2026, now 16.12.2026", unread: true }]);
    await customerNoticeService.record(s.id, s.companyId, USER, { kind: "eta_change", channel: "phone" });
    expect((await trackingBellService.notices(s.companyId, USER)).filter((n) => n.kind === "not_told")).toEqual([]);
  });
});

describe("a customer told the same already (system-31 no. 192)", () => {
  const notice = (shipmentId: string, kind = "status") => ({ shipmentId, kind, channel: "email", toldTo: "Alfa", subject: "", note: "", toldById: USER });

  it("is not recorded twice unseen, also when two people record at once, and is once the notice there was shown", async () => {
    const s = await newShipment();
    const write = (seen: string, since: Date | null = null, kind?: string) => shipmentCustomerNoticeRepository.createUnlessTold(s.companyId, notice(s.id, kind), since, seen);
    const both = await Promise.all([write(""), write("")]);
    const row = both.flatMap((w) => (w && "row" in w ? [w.row] : []));
    expect(row).toHaveLength(1);
    expect(both.flatMap((w) => (w && "told" in w ? [w.told.id] : []))).toEqual([row[0]!.id]);
    expect(await write(row[0]!.id)).toHaveProperty("row");
    // Another kind, and one told before the moment that counts, are not the same thing.
    expect(await write("", null, "sailed")).toHaveProperty("row");
    expect(await write("", new Date(Date.now() + 60_000))).toHaveProperty("row");
  });

  it("is news again with another date, until that date was told too", async () => {
    const s = await newShipment();
    const write = (etaPod: string, byDates = true) => shipmentCustomerNoticeRepository.createUnlessTold(s.companyId, { ...notice(s.id, "eta_change"), etaPod }, null, "", byDates);
    expect(await write("2027-01-10")).toHaveProperty("row");
    expect(await write("2027-01-10")).toHaveProperty("told");
    expect(await write("2027-01-12")).toHaveProperty("row");
    // Back to the first day: the latest word was another.
    expect(await write("2027-01-10")).toHaveProperty("row");
    expect(await write("2027-01-12", false)).toHaveProperty("told");
  });

  it("is written on no other company's shipment", async () => {
    const s = await newShipment();
    expect(await shipmentCustomerNoticeRepository.createUnlessTold(randomUUID(), notice(s.id), null, "")).toBeNull();
    expect(await shipmentCustomerNoticeRepository.ofKind([s.id], "status", s.companyId)).toEqual([]);
  });
});

describe("the bell's customer not told", () => {
  const told = (shipmentId: string, companyId: string) => customerNoticeService.record(shipmentId, companyId, USER, { kind: "status", channel: "email" });
  const moveEta = (shipmentId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) =>
    db.update(shipmentTable).set({ estimatedArrival: "2026-12-16", ...more }).where(eq(shipmentTable.id, shipmentId));

  it("reads only the latest notices still news, so its limit can't hide a live job behind told ones", async () => {
    const moved = await newShipment();
    const { companyId } = moved;
    await told(moved.id, companyId);
    await moveEta(moved.id);
    const quiet = await newShipment({ companyId, jobNumber: "CZ00000002" });
    await told(quiet.id, companyId);
    const delivered = await newShipment({ companyId, jobNumber: "CZ00000003" });
    await told(delivered.id, companyId);
    await moveEta(delivered.id, { actualDeliveryDate: "2026-12-17" });
    const invoiced = await newShipment({ companyId, jobNumber: "CZ00000004" });
    await told(invoiced.id, companyId);
    await moveEta(invoiced.id, { invoicingStatus: "Invoiced" });
    const cancelled = await newShipment({ companyId, jobNumber: "CZ00000005" });
    await told(cancelled.id, companyId);
    await moveEta(cancelled.id, { status: "Cancelled Shipment" });
    expect((await trackingBellRepository.latestToldOnOwnShipments(companyId, USER, "jan@firma.cz", 1)).map((r) => r.shipmentId)).toEqual([moved.id]);
    // Told again: only the latest notice counts, and it says the date as it is now.
    await customerNoticeService.record(moved.id, companyId, USER, { kind: "eta_change", channel: "phone" });
    expect(await trackingBellRepository.latestToldOnOwnShipments(companyId, USER, "jan@firma.cz", 10)).toEqual([]);
  });
});

describe("the bell's read mark", () => {
  it("makes a moved date read, and a later move new again", async () => {
    const s = await newShipment();
    const move = (newValue: string) =>
      db.insert(shipmentAuditTable).values({ companyId: s.companyId, shipmentId: s.id, userId: COLLEAGUE, field: "estimatedArrival", oldValue: "2026-12-09", newValue, changedAt: new Date() });
    await move("2026-12-16");
    expect((await trackingBellService.notices(s.companyId, USER))[0]).toMatchObject({ kind: "date_moved", unread: true });
    await trackingBellRepository.markRead(s.companyId, USER, [s.id]);
    await trackingBellRepository.markRead(s.companyId, USER, [s.id]);
    expect((await trackingBellService.notices(s.companyId, USER))[0]).toMatchObject({ kind: "date_moved", unread: false });
    await move("2026-12-20");
    expect((await trackingBellService.notices(s.companyId, USER))[0]).toMatchObject({ kind: "date_moved", unread: true, text: "09.12.2026 → 20.12.2026" });
  });

  it("isn't told of one's own move, or of a shipment that isn't one's own", async () => {
    const mine = await newShipment();
    await db.insert(shipmentAuditTable).values({ companyId: mine.companyId, shipmentId: mine.id, userId: USER, field: "estimatedArrival", oldValue: "2026-12-09", newValue: "2026-12-16" });
    expect(await trackingBellService.notices(mine.companyId, USER)).toEqual([]);
    const others = await newShipment({ personInCharge: "eva@firma.cz" });
    await db.insert(shipmentAuditTable).values({ companyId: others.companyId, shipmentId: others.id, userId: COLLEAGUE, field: "estimatedArrival", oldValue: "2026-12-09", newValue: "2026-12-16" });
    expect(await trackingBellService.notices(others.companyId, USER)).toEqual([]);
  });
});

describe("a file handed over by another module", () => {
  it("is stored once per source", async () => {
    const s = await newShipment();
    const row = { companyId: s.companyId, shipmentId: s.id, fileName: "pod.pdf", fileSize: 1, fileType: "application/pdf", storageKey: "x", documentType: "CMR / POD", uploadedById: USER, sourceRef: "trucking:abc" };
    expect(await shipmentAttachmentRepository.addOnce(row)).toBe(true);
    expect(await shipmentAttachmentRepository.addOnce({ ...row, storageKey: "y" })).toBe(false);
    expect(await shipmentAttachmentRepository.findBySourceRef(s.id, s.companyId, "trucking:abc")).toMatchObject({ storageKey: "x" });
  });

  it("uploads without a source can repeat", async () => {
    const s = await newShipment();
    const row = { companyId: s.companyId, shipmentId: s.id, fileName: "a.pdf", fileSize: 1, fileType: "", storageKey: "x", documentType: "", uploadedById: USER };
    await shipmentAttachmentRepository.addOnce(row);
    expect(await shipmentAttachmentRepository.addOnce(row)).toBe(true);
  });
});

describe("a sailing's customers told together (Council Outlay 14, C6)", () => {
  const sailed = (shipmentId: string, subject = "Sailed on MSC Anna 445W") => ({ shipmentId, kind: "sailed", channel: "email", toldTo: "Alfa", subject, note: "", toldById: USER });

  it("writes one notice on each shipment, each with the dates its shipment holds", async () => {
    const a = await newShipment({ estimatedArrival: "2026-12-09", etaWarehouse: "2026-12-12" });
    const b = await newShipment({ companyId: a.companyId, jobNumber: "CZ00000002", estimatedArrival: "2026-12-20" });
    expect(await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id), sailed(b.id, "Sailed on WEEK 51")])).toHaveLength(2);
    const told = await shipmentCustomerNoticeRepository.ofKind([a.id, b.id], "sailed", a.companyId);
    expect(told.map((n) => [n.shipmentId, n.subject, n.etaPod, n.etaWarehouse, n.toldById]).sort()).toEqual(
      [
        [a.id, "Sailed on MSC Anna 445W", "2026-12-09", "2026-12-12", USER],
        [b.id, "Sailed on WEEK 51", "2026-12-20", null, USER],
      ].sort(),
    );
  });

  it("writes none when one of the shipments is deleted or another company's", async () => {
    const a = await newShipment();
    const deleted = await newShipment({ companyId: a.companyId, jobNumber: "CZ00000002", deletedAt: new Date() });
    const foreign = await newShipment();
    expect(await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id), sailed(deleted.id)])).toBeNull();
    expect(await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id), sailed(foreign.id)])).toBeNull();
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id, deleted.id, foreign.id], "sailed", a.companyId)).toEqual([]);
    expect(await shipmentCustomerNoticeRepository.ofKind([foreign.id], "sailed", foreign.companyId)).toEqual([]);
  });

  it("writes none when the database refuses one of them", async () => {
    const a = await newShipment();
    const b = await newShipment({ companyId: a.companyId, jobNumber: "CZ00000002" });
    await expect(shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id), { ...sailed(b.id), channel: "pigeon" }])).rejects.toThrow();
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id, b.id], "sailed", a.companyId)).toEqual([]);
  });

  it("writes no second notice on a shipment told since the caller read it, also when two recordings run at once", async () => {
    const a = await newShipment();
    const b = await newShipment({ companyId: a.companyId, jobNumber: "CZ00000002" });
    // Both callers read the lists with nobody told yet, and record at the same moment.
    const seen = new Map<string, string>();
    const both = await Promise.all([
      shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id, "one"), sailed(b.id, "one")], seen),
      shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id, "two"), sailed(b.id, "two")], seen),
    ]);
    expect(both.map((w) => w?.length).sort()).toEqual([0, 2]);
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id, b.id], "sailed", a.companyId)).toHaveLength(2);
    // One who read the notice now there tells the customer again: the latest word stands.
    const [latest] = await shipmentCustomerNoticeRepository.ofKind([a.id], "sailed", a.companyId);
    expect(await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id, "three")], new Map([[a.id, latest!.id]]))).toHaveLength(1);
    // Another kind is judged by its own latest notice.
    expect(await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [{ ...sailed(a.id, "rolled"), kind: "rolled" }], new Map())).toHaveLength(1);
  });

  it("reads the notices of one kind, of these shipments, in the company, the latest first", async () => {
    const a = await newShipment();
    await customerNoticeService.record(a.id, a.companyId, USER, { kind: "status", channel: "email" });
    await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id, "first")]);
    await shipmentCustomerNoticeRepository.createForShipments(a.companyId, [sailed(a.id, "second")]);
    expect((await shipmentCustomerNoticeRepository.ofKind([a.id], "sailed", a.companyId)).map((n) => n.subject)).toEqual(["second", "first"]);
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id], "rolled", a.companyId)).toEqual([]);
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id], "sailed", randomUUID())).toEqual([]);
    expect(await shipmentCustomerNoticeRepository.ofKind([], "sailed", a.companyId)).toEqual([]);
  });

  it("reads every notice, however many there are: past 2,000 the older ones read as not told", async () => {
    const a = await newShipment();
    const row = { ...sailed(a.id, "one"), companyId: a.companyId };
    for (let i = 0; i < 3; i++) await db.insert(shipmentCustomerNoticeTable).values(Array.from({ length: 700 }, () => ({ ...row })));
    expect(await shipmentCustomerNoticeRepository.ofKind([a.id], "sailed", a.companyId)).toHaveLength(2100);
  });
});
