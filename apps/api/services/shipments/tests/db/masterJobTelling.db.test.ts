import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { APIError } from "encore.dev/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { world, EVA } = vi.hoisted(() => ({
  world: { notes: [] as { customerId: string; content: string }[], agents: [] as string[], customersDown: false },
  EVA: "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a13",
}));
vi.mock("~encore/clients", () => {
  const users = [{ id: EVA, name: "Eva", displayName: "Eva", email: "eva@test.cz" }];
  return {
    auth: {
      usersList: async () => ({ users }),
      userLookup: async ({ ids }: { ids: string[] }) => ({ users: users.filter((u) => ids.includes(u.id)) }),
      companyUsers: async () => ({ users }),
    },
    customers: {
      _internalCustomerRefs: async ({ customerIds }: { customerIds: string[] }) => {
        if (world.customersDown) throw new Error("down");
        return { customers: customerIds.map((id) => ({ id, companyName: "x", roles: world.agents.includes(id) ? ["agent"] : ["customer"] })) };
      },
      _internalNoteFromShipment: async (note: { customerId: string; content: string }) => void world.notes.push(note),
    },
    invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalOpenInvoiceShipments: async () => ({ shipmentIds: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }), _internalMasterJobShipmentLeft: async () => ({}) },
    trucking: {},
    quotes: {},
    warehouse: { _internalContainersOfMasterJobs: async () => ({ containers: [] }), _internalMasterJobBoxesStanding: async () => ({ boxes: [] }) },
  };
});
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/companyUsers", async (original) => ({ ...(await original<object>()), userEmailOf: async () => "eva@test.cz" }));

import { db } from "../../db/db";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../../repositories/masterJobHistory.repository";
import { trackingBellRepository } from "../../repositories/trackingBell.repository";
import { containerTable } from "../../schemas/container.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentCustomerNoticeTable } from "../../schemas/shipmentCustomerNotice.schema";
import { shipmentTrackingEventTable as events } from "../../schemas/shipmentTrackingEvent.schema";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobCustomersService } from "../../services/masterJobCustomers.service";
import { masterJobDocumentService } from "../../services/masterJobDocument.service";
import { masterJobReadingService } from "../../services/masterJobReading.service";
import { masterJobScheduleService } from "../../services/masterJobSchedule.service";
import { trackingBellService } from "../../services/trackingBell.service";

// A master job's customers to tell, a new schedule and a carrier's notice against the shipments database (Council Outlay 17, step 7).

const BOX = "MSKU1234565";
const NOW = new Date("2026-12-30T10:00:00Z");
const SEA = { freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation" };
const DATES = { vessel: "MSC ANNA", voyage: "445W", pol: "Shanghai", pod: "Hamburg", estimatedDeparture: "2027-01-02", estimatedArrival: "2027-02-01" };

beforeEach(() => {
  world.notes = [];
  world.agents = [];
  world.customersDown = false;
});

async function house(companyId: string, jobNumber: string, over: object = {}) {
  const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber, customer: `Customer ${jobNumber}`, ...SEA, ...over }).returning();
  return s!;
}

async function setUp({ mj: mjOver = {}, a: aOver = {}, b: bOver = {} }: { mj?: object; a?: object; b?: object } = {}) {
  const companyId = randomUUID();
  const mj = await masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, ...DATES, ...mjOver });
  const [a, b] = [await house(companyId, "CZLCL00000001", aOver), await house(companyId, "CZLCL00000002", bOver)];
  await masterJobService.linkShipments(mj.id, companyId, [a.id, b.id], EVA, { editor: { userID: EVA, role: "manager" } });
  await masterJobService.setContainers(mj.id, companyId, [{ containerNumber: BOX, sealNumber: "", type: "40' HC", shipmentIds: [a.id, b.id] }], EVA, { userID: EVA, role: "manager" });
  return { companyId, mj, a, b, me: { userID: EVA, companyID: companyId, role: "manager" } };
}

const toTell = async (id: string, companyId: string) => (await masterJobCustomersService.toTell(id, companyId)).customers;
const told = (shipmentId: string, over: object = {}) => ({ shipmentId, kind: "arrival_notice", party: "customer", dates: { etaPod: "2027-02-01", etaWarehouse: null, plannedDelivery: null }, seenTold: "", ...over });
const eventsOf = async (shipmentId: string) => (await db.select().from(events).where(and(eq(events.shipmentId, shipmentId), isNull(events.deletedAt)))).map((e) => [e.kind, e.occurredOn, e.note, e.source]);
const live = async (id: string) => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, id)))[0]!;
const history = async (id: string, companyId: string) => (await masterJobHistoryRepository.page(id, companyId, 10, null, [])).map((r) => [r.field, r.newValue]);

describe("customers to tell", () => {
  it("lists every shipment but a cancelled one, with what each was told and what moved since", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    expect(await toTell(mj.id, companyId)).toMatchObject([{ jobNumber: "CZLCL00000001", told: null, etaPod: "2027-02-01", moved: [], rolled: false }, { jobNumber: "CZLCL00000002" }]);
    await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "phone", told: [told(a.id)] });
    await masterJobScheduleService.save(mj.id, me, { fields: { estimatedArrival: "2027-02-05" } }, NOW);
    const [first] = await toTell(mj.id, companyId);
    expect(first).toMatchObject({ told: { label: "Arrival notice", channel: "phone", by: "Eva" }, moved: [{ what: "ETA", told: "2027-02-01", now: "2027-02-05" }] });
    await db.update(shipmentTable).set({ status: "Cancelled Shipment" }).where(eq(shipmentTable.id, b.id));
    expect(await toTell(mj.id, companyId)).toHaveLength(1);
  });

  it("names the consignee of an agent's shipment, and says when the Customer Database could not be asked", async () => {
    const [agent, consignee] = [randomUUID(), randomUUID()];
    world.agents = [agent];
    const { companyId, mj, a } = await setUp({ a: { customerId: agent, consigneeId: consignee, consignee: "Beta s.r.o." }, b: { customerId: consignee, consigneeId: consignee, consignee: "Same" } });
    expect((await toTell(mj.id, companyId)).map((c) => [c.customerIsAgent, c.consignee])).toEqual([[true, "Beta s.r.o."], [false, ""]]);
    // Told to the consignee: kept in the consignee's Communication log, under its name.
    await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id, { party: "consignee" })] });
    expect(world.notes).toMatchObject([{ customerId: consignee }]);
    expect((await toTell(mj.id, companyId))[0]!.told).toMatchObject({ toldTo: "Beta s.r.o." });
    world.customersDown = true;
    const unread = await masterJobCustomersService.toTell(mj.id, companyId);
    expect([unread.partiesRead, unread.customers[0]!.customerIsAgent]).toEqual([false, false]);
  });

  it("records nothing for a company that is no longer the one on the shipment, and holds up no other", async () => {
    const { companyId, mj, a, b } = await setUp();
    await db.update(shipmentTable).set({ customer: "Gama" }).where(eq(shipmentTable.id, a.id));
    const answer = await masterJobCustomersService.record(mj.id, companyId, EVA, {
      channel: "email",
      told: [told(a.id, { shownTo: "Customer CZLCL00000001" }), told(b.id, { shownTo: "Customer CZLCL00000002" })],
    });
    expect(answer).toMatchObject({ recorded: 1, notRecorded: [{ jobNumber: "CZLCL00000001", why: expect.stringContaining("its customer is Gama now"), alreadyTold: "" }] });
    expect((await toTell(mj.id, companyId)).map((c) => c.told?.toldTo ?? null)).toEqual([null, "Customer CZLCL00000002"]);
  });

  it("records several at once; one told the same already holds up no other, and is recorded once that was seen", async () => {
    const { companyId, mj, a, b } = await setUp();
    await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id)] });
    const answer = await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id), told(b.id)] });
    expect(answer).toMatchObject({ recorded: 1, notRecorded: [{ jobNumber: "CZLCL00000001" }] });
    const seenTold = answer.notRecorded[0]!.alreadyTold;
    expect(seenTold).not.toBe("");
    expect(await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id, { seenTold })] })).toMatchObject({ recorded: 1, notRecorded: [] });
    expect(await db.select().from(shipmentCustomerNoticeTable).where(eq(shipmentCustomerNoticeTable.shipmentId, a.id))).toHaveLength(2);
  });

  it("writes nothing for a shipment that is not on it, nor for another company", async () => {
    const { companyId, mj, a } = await setUp();
    const stray = await house(companyId, "CZLCL00000009");
    await expect(masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id), told(stray.id)] })).rejects.toMatchObject({ code: "aborted" });
    expect((await toTell(mj.id, companyId))[0]!.told).toBeNull();
    await expect(masterJobCustomersService.toTell(mj.id, randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(masterJobCustomersService.record(mj.id, randomUUID(), EVA, { channel: "email", told: [told(a.id)] })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a new schedule", () => {
  const fields = { vessel: "MSC BELLA", voyage: "446W", estimatedDeparture: "2027-01-09", closingDate: "2027-01-05", closingTime: "12:00" };

  it("goes on every shipment in one save, with Rolled and one reason, and asks for the customers to be told", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id)] });
    expect(await masterJobScheduleService.save(mj.id, me, { fields, reason: "No space", rolled: true, expected: { vessel: "MSC ANNA" } }, NOW)).toEqual({ changed: true, rolled: 2 });
    for (const s of [a, b]) {
      expect(await live(s.id)).toMatchObject({ vessel: "MSC BELLA", voyage: "446W", estimatedDeparture: "2027-01-09" });
      expect(await eventsOf(s.id)).toContainEqual(["rolled", "2026-12-30", "No space", "user"]);
    }
    expect(await history(mj.id, companyId)).toContainEqual(["schedule", "Rolled: No space"]);
    expect((await toTell(mj.id, companyId)).map((c) => c.rolled)).toEqual([true, true]);
    await masterJobCustomersService.record(mj.id, companyId, EVA, { channel: "email", told: [told(a.id, { kind: "rolled" })] });
    expect((await toTell(mj.id, companyId)).map((c) => c.rolled)).toEqual([false, true]);
  });

  it("is no Rolled for one who may not change every shipment, also with a date every department may change", async () => {
    const others = { personInCharge: "adam@test.cz" };
    const { mj, a, b, me } = await setUp({ a: others, b: others });
    const user = { ...me, role: "user" };
    await expect(masterJobScheduleService.save(mj.id, user, { fields: { etaWarehouse: "2027-02-03" }, reason: "No space", rolled: true }, NOW)).rejects.toMatchObject({ code: "permission_denied" });
    for (const s of [a, b]) expect((await eventsOf(s.id)).map(([kind]) => kind)).not.toContain("rolled");
    // The date by itself is theirs to save.
    expect(await masterJobScheduleService.save(mj.id, user, { fields: { etaWarehouse: "2027-02-03" }, reason: "No space" }, NOW)).toEqual({ changed: true, rolled: 0 });
  });

  it("is refused without a reason, once it left, changed meanwhile, empty, or for another company; saved again it marks nothing", async () => {
    const { companyId, mj, a, me } = await setUp();
    await expect(masterJobScheduleService.save(mj.id, me, { fields, rolled: true }, NOW)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobScheduleService.save(mj.id, me, { fields: {} }, NOW)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobScheduleService.save(mj.id, me, { fields, expected: { vessel: "MSC CLARA" } }, NOW)).rejects.toMatchObject({ code: "aborted" });
    await expect(masterJobScheduleService.save(mj.id, { ...me, companyID: randomUUID() }, { fields }, NOW)).rejects.toMatchObject({ code: "not_found" });
    expect(await live(a.id)).toMatchObject({ vessel: "MSC ANNA" });
    await masterJobScheduleService.save(mj.id, me, { fields }, NOW);
    expect(await masterJobScheduleService.save(mj.id, me, { fields, reason: "again", rolled: true }, NOW)).toEqual({ changed: false, rolled: 0 });
    expect((await eventsOf(a.id)).map(([kind]) => kind)).not.toContain("rolled");
    await masterJobService.update(mj.id, companyId, { actualDeparture: "2026-12-29" }, EVA, me);
    await expect(masterJobScheduleService.save(mj.id, me, { fields: { voyage: "447W" }, reason: "x", rolled: true }, NOW)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("offers the other master jobs on the same vessel that have not left, never one of another company or on a mere week", async () => {
    const { companyId, mj } = await setUp();
    const make = (company: string, over: object) => masterJobRepository.createWithMczNumber(company, "", { ...SEA, ...DATES, ...over });
    const same = await make(companyId, { vessel: "msc anna ", pod: "Rotterdam" });
    await make(companyId, { voyage: "446W" });
    await make(companyId, { actualDeparture: "2026-12-29" });
    await make(randomUUID(), {});
    expect((await masterJobScheduleService.onSameVessel(mj.id, companyId)).map((m) => [m.id, m.shipments, m.schedule.estimatedDeparture])).toEqual([[same.id, 0, "2027-01-02"]]);
    const week = await make(companyId, { vessel: "WEEK 2", voyage: "" });
    await make(companyId, { vessel: "WEEK 2", voyage: "" });
    expect(await masterJobScheduleService.onSameVessel(week.id, companyId)).toEqual([]);
  });
});

describe("a carrier's notice for the whole master job", () => {
  const extracted = { Vessel: "MSC BELLA", Voyage: "446W", "New ETA": "2027-02-08", "Container Numbers": BOX, "Last Free Day": "2027-02-15" };

  it("offers what is new, and keeps the ticked things where they belong", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const { items } = await masterJobReadingService.preview(mj.id, me, extracted, NOW);
    expect(items.map((i) => [i.group, i.day, i.ticked])).toEqual([["vessel", "", true], ["date", "2027-02-08", true], ["lastFreeDay", "2027-02-15", true]]);
    const keys = items.filter((i) => i.group !== "vessel").map((i) => i.key);
    expect(await masterJobReadingService.keep(mj.id, me, { extracted, keys }, NOW)).toEqual({ kept: 2, datesMoved: true });
    for (const s of [a, b]) {
      expect(await live(s.id)).toMatchObject({ vessel: "MSC ANNA", estimatedArrival: "2027-02-08" });
      expect((await db.select().from(containerTable).where(eq(containerTable.shipmentId, s.id))).map((c) => c.lastFreeDay)).toEqual(["2027-02-15"]);
    }
    // Read again only the vessel is left; the old keys are refused as changed, for another company it is not there.
    expect((await masterJobReadingService.preview(mj.id, me, extracted, NOW)).items.map((i) => i.group)).toEqual(["vessel"]);
    await expect(masterJobReadingService.keep(mj.id, me, { extracted, keys }, NOW)).rejects.toMatchObject({ code: "aborted" });
    await expect(masterJobReadingService.preview(mj.id, { ...me, companyID: randomUUID() }, extracted, NOW)).rejects.toMatchObject({ code: "not_found" });
    expect(await history(mj.id, companyId)).toContainEqual(["estimatedArrival", "2027-02-08"]);
  });

  it("keeps the file when the dates can't be saved, and says so; the file alone is kept with nothing ticked", async () => {
    const { mj, me } = await setUp();
    const file = { fileName: "notice.pdf", fileType: "application/pdf", contentBase64: "JVBERg==" };
    vi.spyOn(masterJobDocumentService, "list").mockResolvedValue([]);
    const filed = vi.spyOn(masterJobDocumentService, "create").mockResolvedValue({} as never);
    const refused = vi.spyOn(masterJobService, "update").mockRejectedValue(APIError.failedPrecondition("the service is closed"));
    const keys = (await masterJobReadingService.preview(mj.id, me, extracted, NOW)).items.filter((i) => i.group === "date").map((i) => i.key);
    await expect(masterJobReadingService.keep(mj.id, me, { extracted, keys, file }, NOW)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "notice.pdf is in Documents, but not everything you ticked was saved: the service is closed",
    });
    // Without a file there is nothing in Documents to speak of.
    await expect(masterJobReadingService.keep(mj.id, me, { extracted, keys }, NOW)).rejects.toMatchObject({ message: "the service is closed" });
    expect(await masterJobReadingService.keep(mj.id, me, { extracted, keys: [], file }, NOW)).toEqual({ kept: 0, datesMoved: false });
    expect(filed).toHaveBeenCalledTimes(2);
    expect(refused).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("ticks nothing of a notice about other containers", async () => {
    const { mj, me } = await setUp();
    const preview = await masterJobReadingService.preview(mj.id, me, { ...extracted, "Container Numbers": "TGHU7654329" }, NOW);
    expect(preview.otherMasterJob).toBe(true);
    expect(preview.items.filter((i) => i.ticked)).toEqual([]);
  });
});

describe("the bell", () => {
  it("says a moved ETA once for the master job, and marks all its shipments read, only the company's own", async () => {
    const colleague = randomUUID();
    const mine = { personInCharge: "eva@test.cz" };
    const { companyId, mj, a, b } = await setUp({ a: mine, b: mine });
    const at = new Date();
    for (const s of [a, b]) await db.insert(shipmentAuditTable).values({ companyId, shipmentId: s.id, userId: colleague, field: "estimatedArrival", oldValue: "2027-01-02", newValue: "2027-01-06", changedAt: at });
    const moved = async () => (await trackingBellService.notices(companyId, EVA)).filter((n) => n.title === "ETA moved");
    expect(await moved()).toMatchObject([{ jobNumber: mj.mczNumber, masterJobId: mj.id, text: "02.01.2027 → 06.01.2027 · 2 shipments", unread: true }]);
    await trackingBellRepository.markRead(randomUUID(), EVA, [a.id, b.id]);
    expect((await moved())[0]!.unread).toBe(true);
    await trackingBellService.markManyRead([a.id], companyId, EVA);
    expect((await moved())[0]!.unread).toBe(true);
    await trackingBellService.markManyRead([a.id, b.id], companyId, EVA);
    expect((await moved())[0]!.unread).toBe(false);
  });

  // Checked on 30 Dec 2026: one new ETA of a master job with 200 shipments pushed every older notice out of the bell.
  it("keeps what is older than one new ETA of a large master job", async () => {
    const mine = { personInCharge: "eva@test.cz" };
    const { companyId, mj } = await setUp();
    const older = await house(companyId, "CZLCL00000900", mine);
    const many = await db
      .insert(shipmentTable)
      .values(Array.from({ length: 205 }, (_, i) => ({ companyId, jobNumber: `CZLCL0000${1000 + i}`, customer: "Alfa", ...SEA, ...mine, masterJobId: mj.id })))
      .returning({ id: shipmentTable.id });
    const move = { companyId, userId: randomUUID(), field: "estimatedArrival", oldValue: "2027-01-02", newValue: "2027-01-06" };
    await db.insert(shipmentAuditTable).values([{ ...move, shipmentId: older.id, changedAt: new Date(Date.now() - 3_600_000) }, ...many.map((s) => ({ ...move, shipmentId: s.id, changedAt: new Date() }))]);
    const moved = (await trackingBellService.notices(companyId, EVA)).filter((n) => n.title === "ETA moved");
    expect(moved.map((n) => [n.jobNumber, n.text])).toEqual([
      [mj.mczNumber, "02.01.2027 → 06.01.2027 · 205 shipments"],
      ["CZLCL00000900", "02.01.2027 → 06.01.2027"],
    ]);
  });
});
