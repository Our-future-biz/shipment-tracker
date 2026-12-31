import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

const { world, EVA, JAN } = vi.hoisted(() => ({
  world: { boxes: [] as unknown[], warehouseDown: false },
  EVA: "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03",
  JAN: "1d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a04",
}));
vi.mock("~encore/clients", () => {
  const users = [{ id: EVA, name: "Eva", displayName: "Eva", email: "eva@test.cz" }, { id: JAN, name: "Jan", displayName: "Jan", email: "jan@test.cz" }];
  return {
    auth: {
      usersList: async () => ({ users }),
      userLookup: async ({ ids }: { ids: string[] }) => ({ users: users.filter((u) => ids.includes(u.id)) }),
      companyUsers: async () => ({ users }),
    },
    customers: {},
    invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }), _internalMasterJobShipmentLeft: async () => ({}) },
    trucking: {},
    quotes: {},
    warehouse: {
      _internalContainersOfMasterJobs: async () => ({ containers: [] }),
      _internalMasterJobBoxesStanding: async () => {
        if (world.warehouseDown) throw new Error("down");
        return { boxes: world.boxes };
      },
    },
  };
});
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../../repositories/masterJobHistory.repository";
import { containerTable } from "../../schemas/container.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentTaskTable } from "../../schemas/shipmentTask.schema";
import { shipmentTrackingEventTable as events } from "../../schemas/shipmentTrackingEvent.schema";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable } from "../../schemas/coLoadingSailingShipment.schema";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobTrackedBoxesService as service } from "../../services/masterJobTrackedBoxes.service";
import { shipmentService } from "../../services/shipment.service";
import { trackingService } from "../../services/tracking.service";

// A master job's containers on its Tracking tab against the shipments database (Council Outlay 17, step 5).

const BOX = "MSKU1234565";
const OTHER = "TGHU7654329";
const NOW = new Date("2026-12-30T10:00:00Z");
const SEA = { freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation" };
const manager = (companyID: string) => ({ userID: EVA, companyID, role: "manager" });
const line = (containerNumber: string, shipmentIds: string[]) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds });

async function house(companyId: string, jobNumber: string, over: object = {}) {
  const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber, ...SEA, ...over }).returning();
  return s!;
}

/** A master job with two shipments in one container. */
async function setUp(over: object = {}, houseOver: object = {}) {
  const companyId = randomUUID();
  const mj = await masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, ...over });
  const [a, b] = [await house(companyId, "CZLCL00000001", houseOver), await house(companyId, "CZLCL00000002", houseOver)];
  await masterJobService.linkShipments(mj.id, companyId, [a.id, b.id], EVA, { editor: { userID: EVA, role: "manager" } });
  await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id, b.id])], EVA, { userID: EVA, role: "manager" });
  return { companyId, mj, a, b, me: manager(companyId) };
}

const eventsOf = async (shipmentId: string) =>
  (await db.select().from(events).where(and(eq(events.shipmentId, shipmentId), isNull(events.deletedAt)))).map((e) => [e.kind, e.containerNumber, e.occurredOn, e.source]);
const ticksOf = async (shipmentId: string) => (await db.select().from(shipmentTaskTable).where(and(eq(shipmentTaskTable.shipmentId, shipmentId), eq(shipmentTaskTable.completed, true)))).map((t) => t.taskKey);
const freeTimeOf = async (shipmentId: string) => (await db.select().from(containerTable).where(eq(containerTable.shipmentId, shipmentId))).map((c) => [c.containerNumber, c.freeTimeDays, c.lastFreeDay]);
const history = async (id: string, companyId: string) => (await masterJobHistoryRepository.page(id, companyId, 5, null, [])).map((r) => [r.field, r.subject, r.oldValue, r.newValue]);
const record = (mj: { id: string }, me: ReturnType<typeof manager>, kind: string, day: string, seen = "", more: object = {}) =>
  service.setMilestone(mj.id, me, { kind, day, boxes: [{ containerNumber: BOX, seen }], ...more }, NOW);

describe("a container's milestone recorded on the master job", () => {
  it("is written on every shipment in it, ticks their checklist, and is corrected and taken back everywhere", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    for (const s of [a, b]) {
      expect(await eventsOf(s.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
      expect(await ticksOf(s.id)).toContain("imp_arrived_hub");
    }
    const [box] = (await service.get(mj.id, me, NOW)).boxes;
    expect(box!.milestones.find((m) => m.kind === "hub_arrived")).toEqual({ kind: "hub_arrived", label: "Arrived at HUB", day: "2026-12-20", by: "Eva", differs: [] });

    await record(mj, me, "hub_arrived", "2026-12-21", "2026-12-20");
    expect(await eventsOf(b.id)).toEqual([["hub_arrived", BOX, "2026-12-21", "master_job"]]);
    await record(mj, me, "hub_arrived", "", "2026-12-21", { reason: "the wrong container" });
    expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([[], []]);
    expect(await ticksOf(a.id)).not.toContain("imp_arrived_hub");
    expect((await history(mj.id, companyId)).slice(0, 3)).toEqual([
      ["hub_arrived", BOX, "2026-12-21", "Taken back: the wrong container"],
      ["hub_arrived", BOX, "2026-12-20", "2026-12-21"],
      ["hub_arrived", BOX, null, "2026-12-20"],
    ]);
    const audit = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, a.id), eq(shipmentAuditTable.field, "trackingEvent:hub_arrived")));
    expect(audit.map((r) => r.newValue).sort()).toEqual([`2026-12-21 (${BOX}, from the master job)`, "struck: the wrong container"]);
  });

  it("leaves a shipment's own event of the same day, and puts another day right", async () => {
    const { mj, a, b, me } = await setUp();
    const at = { userID: EVA, companyID: me.companyID, role: "manager" };
    await trackingService.record(a.id, at, { kind: "discharged", occurredOn: "2026-12-10" });
    await trackingService.record(b.id, at, { kind: "discharged", occurredOn: "2026-12-12", containerNumber: BOX });
    const shown = (await service.get(mj.id, me, NOW)).boxes[0]!.milestones[0]!;
    expect(shown).toMatchObject({ day: "2026-12-10", differs: [{ jobNumber: "CZLCL00000002", day: "2026-12-12" }] });
    await record(mj, me, "discharged", "2026-12-10", "2026-12-10");
    expect(await eventsOf(a.id)).toEqual([["discharged", "", "2026-12-10", "user"]]);
    expect(await eventsOf(b.id)).toEqual([["discharged", BOX, "2026-12-10", "master_job"]]);
  });

  it("is refused out of order, still to come, changed meanwhile, or of a kind that sets a date", async () => {
    const { mj, b, me } = await setUp();
    await record(mj, me, "discharged", "2026-12-10");
    await expect(record(mj, me, "terminal_out", "2026-12-09")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(record(mj, me, "terminal_out", "2027-01-09")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(record(mj, me, "discharged", "2026-12-11")).rejects.toMatchObject({ code: "aborted" });
    await expect(record(mj, me, "arrived", "2026-12-11")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(record(mj, me, "discharged", "", "2026-12-10")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await eventsOf(b.id)).toHaveLength(1);
  });

  it("keeps out cancelled shipments, and is refused for an export or another company", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await db.update(shipmentTable).set({ status: CANCELLED_STATUS }).where(eq(shipmentTable.id, b.id));
    await record(mj, me, "discharged", "2026-12-10");
    expect(await eventsOf(a.id)).toHaveLength(1);
    expect(await eventsOf(b.id)).toHaveLength(0);
    await expect(service.get(mj.id, manager(randomUUID()))).rejects.toMatchObject({ code: "not_found" });
    await expect(record(mj, manager(randomUUID()), "discharged", "2026-12-11")).rejects.toMatchObject({ code: "not_found" });
    const exported = await setUp({ tradeDirection: "Export" }, { tradeDirection: "Export" });
    await expect(record(exported.mj, exported.me, "discharged", "2026-12-10")).rejects.toMatchObject({ code: "failed_precondition" });
    expect((await service.get(exported.mj.id, exported.me)).import).toBe(false);
    expect(companyId).not.toBe(exported.companyId);
  });

  it("is a user's to record on a master job of theirs, or when every shipment is", async () => {
    const theirs = await setUp({ personInCharge: "jan@test.cz" }, { personInCharge: "eva@test.cz" });
    const jan = { userID: JAN, companyID: theirs.companyId, role: "user" };
    expect((await service.get(theirs.mj.id, jan)).refusal).toBe("");
    await record(theirs.mj, jan, "discharged", "2026-12-10");
    expect(await eventsOf(theirs.a.id)).toHaveLength(1);

    const others = await setUp({ personInCharge: "eva@test.cz" }, { personInCharge: "eva@test.cz" });
    const notJan = { ...jan, companyID: others.companyId };
    expect((await service.get(others.mj.id, notJan)).refusal).toContain("CZLCL00000001, CZLCL00000002");
    await expect(record(others.mj, notJan, "discharged", "2026-12-10")).rejects.toMatchObject({ code: "permission_denied" });

    // Another container's shipment is no reason: this one is all Jan's.
    const own = await house(others.companyId, "CZLCL00000009", { personInCharge: "jan@test.cz" });
    await masterJobService.linkShipments(others.mj.id, others.companyId, [own.id], EVA, { editor: { userID: EVA, role: "manager" } });
    await masterJobService.setContainers(others.mj.id, others.companyId, [line(BOX, [others.a.id, others.b.id]), line(OTHER, [own.id])], EVA, { userID: EVA, role: "manager" });
    expect((await service.get(others.mj.id, notJan)).boxes.map((x) => [x.containerNumber, x.mayRecord])).toEqual([[BOX, false], [OTHER, true]]);
    await service.setMilestone(others.mj.id, notJan, { kind: "discharged", day: "2026-12-10", boxes: [{ containerNumber: OTHER, seen: "" }] }, NOW);
    expect(await eventsOf(own.id)).toHaveLength(1);

    const open = await setUp({ personInCharge: "eva@test.cz" }, { personInCharge: "jan@test.cz" });
    await record(open.mj, { ...jan, companyID: open.companyId }, "discharged", "2026-12-10");
    // Nobody named on the master job is not everybody's leave for shipments that are someone's.
    const nobodys = await setUp({}, { personInCharge: "eva@test.cz" });
    await expect(record(nobodys.mj, { ...jan, companyID: nobodys.companyId }, "discharged", "2026-12-10")).rejects.toMatchObject({ code: "permission_denied" });
  });
});

describe("a container's free time on the master job", () => {
  const set = (mj: { id: string }, me: ReturnType<typeof manager>, days: number | null, stated: string, seen: object) =>
    service.setFreeTime(mj.id, me, { freeTimeDays: days, freeTimeFrom: "discharge", lastFreeDayStated: stated, boxes: [{ containerNumber: BOX, seen: seen as never }] });
  const NONE = { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" };

  it("is one for all its shipments, runs one clock, and the carrier's day wins", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await set(mj, me, 7, "", NONE);
    expect([await freeTimeOf(a.id), await freeTimeOf(b.id)]).toEqual([[[BOX, 7, null]], [[BOX, 7, null]]]);
    await record(mj, me, "discharged", "2026-12-10");
    expect((await service.get(mj.id, me, NOW)).boxes[0]!.clock).toEqual({ state: "chargeable", lastFreeDay: "2026-12-17", daysLeft: expect.anything(), chargeableDays: 13 });
    await expect(set(mj, me, 9, "", NONE)).rejects.toMatchObject({ code: "aborted" });
    await set(mj, me, 7, "2026-12-28", { ...NONE, freeTimeDays: 7 });
    expect((await service.get(mj.id, me, NOW)).boxes[0]!.clock).toMatchObject({ lastFreeDay: "2026-12-28", chargeableDays: 2 });
    expect((await history(mj.id, companyId))[0]).toEqual(["freeTime", BOX, "7 d from discharge", "7 d from discharge, carrier's date 2026-12-28"]);
    await expect(set(mj, me, 400, "", NONE)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("a shipment that comes into the container later", () => {
  it("gets its milestones and free time; one already there keeps its own", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    await service.setFreeTime(mj.id, me, { freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "", boxes: [{ containerNumber: BOX, seen: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" } }] });
    const late = await house(companyId, "CZLCL00000003");
    await masterJobService.linkShipments(mj.id, companyId, [late.id], EVA, { editor: { userID: EVA, role: "manager" } });
    await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id, b.id, late.id])], EVA, { userID: EVA, role: "manager" });
    expect(await eventsOf(late.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    expect(await ticksOf(late.id)).toContain("imp_arrived_hub");
    expect(await freeTimeOf(late.id)).toEqual([[BOX, 7, null]]);
    expect(await eventsOf(a.id)).toHaveLength(1);
  });

  it("moved to another container, has that one's and no longer the first one's", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "discharged", "2026-12-10");
    const editor = { userID: EVA, role: "manager" };
    await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id]), line(OTHER, [b.id])], EVA, editor);
    expect(await eventsOf(b.id)).toEqual([]);
    await service.setMilestone(mj.id, me, { kind: "discharged", day: "2026-12-11", boxes: [{ containerNumber: OTHER, seen: "" }] }, NOW);
    await masterJobService.setContainers(mj.id, companyId, [line(BOX, []), line(OTHER, [a.id, b.id])], EVA, editor);
    expect(await eventsOf(a.id)).toEqual([["discharged", OTHER, "2026-12-11", "master_job"]]);
    expect(await eventsOf(b.id)).toHaveLength(1);
  });

  it("keeps the milestones with a corrected container number", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "discharged", "2026-12-10");
    await masterJobService.setContainers(mj.id, companyId, [line(OTHER, [a.id, b.id])], EVA, { userID: EVA, role: "manager" }, undefined, [{ from: BOX, to: OTHER }]);
    expect(await eventsOf(b.id)).toEqual([["discharged", OTHER, "2026-12-10", "master_job"]]);
    expect((await service.get(mj.id, me, NOW)).boxes[0]).toMatchObject({ containerNumber: OTHER });
  });
});

describe("struck on one shipment", () => {
  it("goes off that one only, with its tick, and the master job shows it", async () => {
    const { mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    const [e] = await db.select().from(events).where(eq(events.shipmentId, b.id));
    await trackingService.strike(b.id, e!.id, "it was not in it", { userID: EVA, companyID: me.companyID, role: "manager" });
    expect(await ticksOf(b.id)).not.toContain("imp_arrived_hub");
    expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    expect((await service.get(mj.id, me, NOW)).boxes[0]!.milestones[2]).toMatchObject({ day: "2026-12-20", differs: [{ jobNumber: "CZLCL00000002", day: "" }] });
  });
});

// Checked on 30 Dec 2026: what was struck came back with the next save, and what went with the container stayed behind.
describe("a container's milestones follow the container, and only it", () => {
  const editor = { userID: EVA, role: "manager" };
  const set = (mjId: string, companyId: string, ...lines: ReturnType<typeof line>[]) => masterJobService.setContainers(mjId, companyId, lines, EVA, editor);

  it("do not come back on a shipment they were struck on, nor a free time cleared there, when the containers are saved again", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    await service.setFreeTime(mj.id, me, { freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "", boxes: [{ containerNumber: BOX, seen: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" } }] });
    const [e] = await db.select().from(events).where(eq(events.shipmentId, b.id));
    await trackingService.strike(b.id, e!.id, "it was not in it", me);
    await db.update(containerTable).set({ freeTimeDays: null }).where(eq(containerTable.shipmentId, b.id));
    await set(mj.id, companyId, { ...line(BOX, [a.id, b.id]), sealNumber: "S2" });
    // Its number corrected changes nothing either.
    await masterJobService.setContainers(mj.id, companyId, [{ ...line(OTHER, [a.id, b.id]), sealNumber: "S2" }], EVA, editor, undefined, [{ from: BOX, to: OTHER }]);
    expect(await eventsOf(b.id)).toEqual([]);
    expect(await ticksOf(b.id)).not.toContain("imp_arrived_hub");
    expect(await freeTimeOf(b.id)).toEqual([[OTHER, null, null]]);
    expect(await eventsOf(a.id)).toEqual([["hub_arrived", OTHER, "2026-12-20", "master_job"]]);
  });

  it("go off a shipment taken off the master job, with their ticks; what it said itself stays", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await trackingService.record(b.id, me, { kind: "discharged", occurredOn: "2026-12-10" });
    await record(mj, me, "discharged", "2026-12-10", "2026-12-10");
    await record(mj, me, "hub_arrived", "2026-12-20");
    await masterJobService.unlinkShipment(mj.id, companyId, b.id, EVA);
    expect(await eventsOf(b.id)).toEqual([["discharged", "", "2026-12-10", "user"]]);
    expect(await ticksOf(b.id)).not.toContain("imp_arrived_hub");
    expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    // Also off one with a container of its own that has no number yet.
    await db.insert(containerTable).values({ companyId, shipmentId: a.id, containerNumber: "", type: "40' HC" });
    await masterJobService.unlinkShipment(mj.id, companyId, a.id, EVA);
    expect([await eventsOf(a.id), await ticksOf(a.id)]).toEqual([[], []]);
  });

  it("go with a shipment to the other container: its tick is true only when that one arrived", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    await set(mj.id, companyId, line(BOX, [a.id]), line(OTHER, [b.id]));
    expect([await eventsOf(b.id), await ticksOf(b.id)]).toEqual([[], []]);
    // Two shipments that change places in one save: each container keeps its days.
    await set(mj.id, companyId, line(BOX, [b.id]), line(OTHER, [a.id]));
    expect([await eventsOf(a.id), await ticksOf(a.id)]).toEqual([[], []]);
    expect(await eventsOf(b.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    expect(await ticksOf(b.id)).toContain("imp_arrived_hub");
  });

  it("follow a container put in and taken out on the shipment's own page too", async () => {
    const { companyId, mj, a, b, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    await record(mj, me, "hub_arrived", "2026-12-20");
    const late = await house(companyId, "CZFCL00000003", { loadType: "Full Load" });
    await masterJobService.linkShipments(mj.id, companyId, [late.id], EVA, { editor });
    const save = (containers: object[]) => shipmentService.update(late.id, companyId, { containers } as never, EVA, "manager");
    await save([{ containerNumber: BOX, sealNumber: "", type: "40' HC" }]);
    expect(await eventsOf(late.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    expect(await ticksOf(late.id)).toContain("imp_arrived_hub");
    await save([]);
    expect([await eventsOf(late.id), await ticksOf(late.id)]).toEqual([[], []]);
    expect([await eventsOf(a.id), await eventsOf(b.id)].map((e) => e.length)).toEqual([1, 1]);
  });

  it("reach a shipment whose number is corrected into a container others are in, and nobody by a correction of all of them", async () => {
    const { companyId, mj, a, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    await record(mj, me, "hub_arrived", "2026-12-20");
    await service.setFreeTime(mj.id, me, { freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "", boxes: [{ containerNumber: BOX, seen: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" } }] });
    const late = await house(companyId, "CZFCL00000003", { loadType: "Full Load" });
    await masterJobService.linkShipments(mj.id, companyId, [late.id], EVA, { editor });
    const save = (containers: object[]) => shipmentService.update(late.id, companyId, { containers } as never, EVA, "manager");
    await save([{ containerNumber: OTHER, sealNumber: "", type: "40' HC" }]);
    expect([await eventsOf(late.id), await ticksOf(late.id)]).toEqual([[], []]);
    const [row] = await db.select().from(containerTable).where(eq(containerTable.shipmentId, late.id));
    await save([{ id: row!.id, containerNumber: BOX, sealNumber: "", type: "40' HC" }]);
    expect(await eventsOf(late.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    expect(await ticksOf(late.id)).toContain("imp_arrived_hub");
    expect(await freeTimeOf(late.id)).toEqual(await freeTimeOf(a.id));
    expect((await freeTimeOf(late.id))[0]![1]).toBe(7);
  });

  /** What `days` of free time from discharge, and a milestone's day, make of a container on the master job. */
  const facts = async (mjId: string, me: ReturnType<typeof manager>, containerNumber: string, day: string, days: number) => {
    await service.setMilestone(mjId, me, { kind: "hub_arrived", day, boxes: [{ containerNumber, seen: "" }] }, NOW);
    await service.setFreeTime(mjId, me, { freeTimeDays: days, freeTimeFrom: "discharge", lastFreeDayStated: "", boxes: [{ containerNumber, seen: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" } }] });
  };
  const arrived = (containerNumber: string, day: string) => [["hub_arrived", containerNumber, day, "master_job"]];
  const strikes = async (shipmentId: string) =>
    (await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, shipmentId), eq(shipmentAuditTable.field, "trackingEvent:hub_arrived")))).map((r) => r.newValue);

  // The days of the number it had by mistake were taken along, and passed on as the container's: the last ones written.
  it("are those of the container a shipment is corrected into, not of the number it had by mistake", async () => {
    const { companyId, mj, a, b, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    const late = await house(companyId, "CZFCL00000003", { loadType: "Full Load" });
    await masterJobService.linkShipments(mj.id, companyId, [late.id], EVA, { editor });
    const save = (containers: object[]) => shipmentService.update(late.id, companyId, { containers } as never, EVA, "manager");
    await save([{ containerNumber: OTHER, sealNumber: "", type: "40' HC" }]);
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await facts(mj.id, me, OTHER, "2026-12-18", 3);
    await trackingService.record(late.id, me, { kind: "discharged", occurredOn: "2026-12-10", containerNumber: OTHER });
    const [row] = await db.select().from(containerTable).where(eq(containerTable.shipmentId, late.id));
    await save([{ id: row!.id, containerNumber: BOX, sealNumber: "", type: "40' HC" }]);
    // What somebody recorded on the shipment itself goes on with its number.
    expect((await eventsOf(late.id)).sort()).toEqual([["discharged", BOX, "2026-12-10", "user"], ...arrived(BOX, "2026-12-20")]);
    expect(await freeTimeOf(late.id)).toEqual([[BOX, 7, null]]);
    expect(await strikes(late.id)).toEqual([`struck: it was recorded of ${OTHER}, and the container is ${BOX}`]);
    expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([arrived(BOX, "2026-12-20"), arrived(BOX, "2026-12-20")]);
    expect((await service.get(mj.id, me, NOW)).boxes[0]!.milestones.find((m) => m.kind === "hub_arrived")).toMatchObject({ day: "2026-12-20", differs: [] });
  });

  it("are the container's own on the master job's Container Details too, and go with a tick that is not true of it", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const apart = [line(BOX, [a.id]), line(OTHER, [b.id])];
    await set(mj.id, companyId, ...apart);
    await facts(mj.id, me, OTHER, "2026-12-18", 3);
    await db.update(containerTable).set({ freeTimeDays: 7 }).where(eq(containerTable.shipmentId, a.id));
    expect(await ticksOf(b.id)).toContain("imp_arrived_hub");
    await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id, b.id])], EVA, editor, apart, [{ from: OTHER, to: BOX }]);
    expect([await eventsOf(b.id), await ticksOf(b.id), await freeTimeOf(b.id)]).toEqual([[], [], [[BOX, 7, null]]]);
    expect(await eventsOf(a.id)).toEqual([]);
  });

  it("stay the container's when its row is removed and another is corrected into its number at once, on either screen", async () => {
    for (const onShipment of [true, false]) {
      const load = onShipment ? { loadType: "Full Load" } : {};
      const { companyId, mj, a, b, me } = await setUp(load, load);
      const both = [line(OTHER, [a.id]), line(BOX, [a.id, b.id])];
      await set(mj.id, companyId, ...both);
      await facts(mj.id, me, BOX, "2026-12-20", 7);
      await facts(mj.id, me, OTHER, "2026-12-18", 3);
      const row = (await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id))).find((c) => c.containerNumber === OTHER)!;
      if (onShipment) await shipmentService.update(a.id, companyId, { containers: [{ id: row.id, containerNumber: BOX, sealNumber: "", type: "40' HC" }] } as never, EVA, "manager");
      else await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id, b.id])], EVA, editor, both, [{ from: OTHER, to: BOX }]);
      expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([arrived(BOX, "2026-12-20"), arrived(BOX, "2026-12-20")]);
      expect([await freeTimeOf(a.id), await freeTimeOf(b.id)]).toEqual([[[BOX, 7, null]], [[BOX, 7, null]]]);
      expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    }
  });

  it("stay the only shipment's own, of the container and not of the number corrected into it", async () => {
    const { companyId, mj, a, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    await set(mj.id, companyId, line(OTHER, [a.id]), line(BOX, [a.id]));
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await facts(mj.id, me, OTHER, "2026-12-18", 3);
    const row = (await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id))).find((c) => c.containerNumber === OTHER)!;
    await shipmentService.update(a.id, companyId, { containers: [{ id: row.id, containerNumber: BOX, sealNumber: "", type: "40' HC" }] } as never, EVA, "manager");
    expect([await eventsOf(a.id), await freeTimeOf(a.id)]).toEqual([arrived(BOX, "2026-12-20"), [[BOX, 7, null]]]);
  });

  it("go with a container corrected and given to another shipment in one save", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const now = [line(BOX, [b.id])];
    await set(mj.id, companyId, ...now);
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await masterJobService.setContainers(mj.id, companyId, [line(OTHER, [a.id])], EVA, editor, now, [{ from: BOX, to: OTHER }]);
    expect([await eventsOf(a.id), await freeTimeOf(a.id)]).toEqual([arrived(OTHER, "2026-12-20"), [[OTHER, 7, null]]]);
    expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    expect([await eventsOf(b.id), await ticksOf(b.id)]).toEqual([[], []]);
  });

  // A shipment in BOX, whose number goes to another container in the same save: it is in that other one now.
  it("are those of the container that has the number now, for a shipment that stays on the number", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const now = [line(BOX, [a.id]), line(OTHER, [b.id])];
    await set(mj.id, companyId, ...now);
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await facts(mj.id, me, OTHER, "2026-12-18", 3);
    const THIRD = "TCLU4265447";
    await masterJobService.setContainers(mj.id, companyId, [line(THIRD, []), line(BOX, [a.id, b.id])], EVA, editor, now, [{ from: BOX, to: THIRD }, { from: OTHER, to: BOX }]);
    expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([arrived(BOX, "2026-12-18"), arrived(BOX, "2026-12-18")]);
    expect([await freeTimeOf(a.id), await freeTimeOf(b.id)]).toEqual([[[BOX, 3, null]], [[BOX, 3, null]]]);
  });

  // Linked with a row of the same number and not given it on the master job: the correction there does not reach its row.
  it("stay on a shipment whose own row the master job's correction leaves as it is", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const now = [line(BOX, [a.id])];
    await set(mj.id, companyId, ...now);
    await db.delete(containerTable).where(eq(containerTable.shipmentId, b.id));
    await db.insert(containerTable).values({ companyId, shipmentId: b.id, containerNumber: BOX, type: "40' HC" });
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await masterJobService.setContainers(mj.id, companyId, [line(OTHER, [a.id])], EVA, editor, now, [{ from: BOX, to: OTHER }]);
    expect([await eventsOf(a.id), await freeTimeOf(a.id)]).toEqual([arrived(OTHER, "2026-12-20"), [[OTHER, 7, null]]]);
    expect([await eventsOf(b.id), await freeTimeOf(b.id), await strikes(b.id)]).toEqual([arrived(BOX, "2026-12-20"), [[BOX, 7, null]], []]);
    expect(await ticksOf(b.id)).toContain("imp_arrived_hub");
  });

  // The number was corrected on one shipment first, so it is on a row already, and is the same container all the same.
  it("stay when the number is corrected on one shipment first, then on the master job or on the other shipment", async () => {
    for (const onMasterJob of [true, false]) {
      const { companyId, mj, a, b, me } = await setUp();
      const correct = async (id: string) => {
        const [row] = await db.select().from(containerTable).where(eq(containerTable.shipmentId, id));
        await shipmentService.update(id, companyId, { containers: [{ id: row!.id, containerNumber: OTHER, sealNumber: "", type: "40' HC" }] } as never, EVA, "manager");
      };
      await correct(a.id);
      await facts(mj.id, me, BOX, "2026-12-20", 7);
      expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([[], arrived(BOX, "2026-12-20")]);
      if (onMasterJob) await masterJobService.setContainers(mj.id, companyId, [line(OTHER, [a.id, b.id])], EVA, editor, [line(BOX, [a.id, b.id])], [{ from: BOX, to: OTHER }]);
      else await correct(b.id);
      expect([await eventsOf(b.id), await freeTimeOf(b.id)]).toEqual([arrived(OTHER, "2026-12-20"), [[OTHER, 7, null]]]);
      expect(await ticksOf(b.id)).toContain("imp_arrived_hub");
    }
  });

  it("take the tick with them from a shipment that has a container without a number too", async () => {
    const { companyId, mj, a, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    const other = await house(companyId, "CZFCL00000003", { loadType: "Full Load" });
    await masterJobService.linkShipments(mj.id, companyId, [other.id], EVA, { editor });
    const save = (id: string, containers: object[]) => shipmentService.update(id, companyId, { containers: containers.map((c) => ({ sealNumber: "", type: "40' HC", ...c })) } as never, EVA, "manager");
    await save(other.id, [{ containerNumber: OTHER }]);
    const [row] = await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id));
    await save(a.id, [{ id: row!.id, containerNumber: BOX }, { containerNumber: "" }]);
    const blank = (await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id))).find((c) => !c.containerNumber)!;
    await record(mj, me, "hub_arrived", "2026-12-20");
    expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    await save(a.id, [{ id: row!.id, containerNumber: OTHER }, { id: blank.id, containerNumber: "" }]);
    expect([await eventsOf(a.id), await ticksOf(a.id)]).toEqual([[], []]);
  });

  it("take the HUB tick back when the shipment gets a second container that has not arrived (K-11k)", async () => {
    const { mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    await masterJobService.setContainers(mj.id, me.companyID, [line(BOX, [a.id, b.id]), line(OTHER, [a.id])], EVA, editor);
    expect([await ticksOf(a.id), await ticksOf(b.id)]).toEqual([[], [expect.stringContaining("imp_arrived_hub")]]);
    // The day itself stays with the container that arrived.
    expect(await eventsOf(a.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
  });

  it("keep the free time of a number typed again on another row, and leave none on the row without one (K-11j)", async () => {
    const { companyId, a } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    const save = (containers: object[]) => shipmentService.update(a.id, companyId, { containers: containers.map((c) => ({ sealNumber: "", type: "40' HC", ...c })) } as never, EVA, "manager");
    const [row] = await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id));
    await db.update(containerTable).set({ freeTimeDays: 7, lastFreeDay: "2026-12-28" }).where(eq(containerTable.id, row!.id));
    await save([{ id: row!.id, containerNumber: "" }, { containerNumber: BOX }]);
    expect((await freeTimeOf(a.id)).sort()).toEqual([["", null, null], [BOX, 7, "2026-12-28"]]);
  });

  it("stay each container's own when a shipment's two numbers change places and another shipment is in one of them", async () => {
    const { companyId, mj, a, b, me } = await setUp({ loadType: "Full Load" }, { loadType: "Full Load" });
    await set(mj.id, companyId, line(BOX, [a.id, b.id]), line(OTHER, [a.id]));
    await facts(mj.id, me, BOX, "2026-12-20", 7);
    await facts(mj.id, me, OTHER, "2026-12-18", 3);
    const rows = await db.select().from(containerTable).where(eq(containerTable.shipmentId, a.id));
    const swapped = rows.map((r) => ({ id: r.id, containerNumber: r.containerNumber === BOX ? OTHER : BOX, sealNumber: "", type: "40' HC" }));
    await shipmentService.update(a.id, companyId, { containers: swapped } as never, EVA, "manager");
    expect((await eventsOf(a.id)).sort()).toEqual([...arrived(BOX, "2026-12-20"), ...arrived(OTHER, "2026-12-18")]);
    expect((await freeTimeOf(a.id)).sort()).toEqual([[BOX, 7, null], [OTHER, 3, null]]);
    expect(await ticksOf(a.id)).toContain("imp_arrived_hub");
    expect([await eventsOf(b.id), await freeTimeOf(b.id)]).toEqual([arrived(BOX, "2026-12-20"), [[BOX, 7, null]]]);
  });

  it("reach the shipments of a container corrected on the master job into one there was already, and bring back nothing struck", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const at = { userID: EVA, role: "manager" };
    const apart = [line(BOX, [a.id]), line(OTHER, [b.id])];
    await masterJobService.setContainers(mj.id, companyId, apart, EVA, at);
    await record(mj, me, "hub_arrived", "2026-12-20");
    expect(await eventsOf(b.id)).toEqual([]);
    await masterJobService.setContainers(mj.id, companyId, [line(BOX, [a.id, b.id])], EVA, at, apart, [{ from: OTHER, to: BOX }]);
    expect(await eventsOf(b.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    // Struck on one, then the number corrected for both: the same container, so it stays off.
    await db.update(events).set({ deletedAt: new Date() }).where(eq(events.shipmentId, b.id));
    await masterJobService.setContainers(mj.id, companyId, [line(OTHER, [a.id, b.id])], EVA, at, undefined, [{ from: BOX, to: OTHER }]);
    expect([await eventsOf(a.id), await eventsOf(b.id)]).toEqual([[["hub_arrived", OTHER, "2026-12-20", "master_job"]], []]);
  });

  it("reach a cancelled shipment that counts again", async () => {
    const { companyId, mj, b, me } = await setUp();
    await shipmentService.update(b.id, companyId, { status: CANCELLED_STATUS, cancelReason: "TEST" } as never, EVA, "manager");
    await record(mj, me, "hub_arrived", "2026-12-20");
    expect(await eventsOf(b.id)).toEqual([]);
    await shipmentService.update(b.id, companyId, { status: "Booked For Further Transport [IMP]" } as never, EVA, "manager");
    expect(await eventsOf(b.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
  });

  it("go off one marked Short-shipped, and onto it again once that is taken back", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await record(mj, me, "hub_arrived", "2026-12-20");
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: randomUUID(), vessel: "MSC ANNA", pol: "Shanghai", pod: "Hamburg", hub: "Hamburg", containerType: "40' HC", masterJobId: mj.id }).returning();
    const [link] = await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId: sailing!.id, shipmentId: b.id, loadState: "short_shipped" }).returning();
    await masterJobService.takeBoxFactsBack(b.id, companyId, editor);
    expect([await eventsOf(b.id), await ticksOf(b.id)]).toEqual([[], []]);
    expect(await eventsOf(a.id)).toHaveLength(1);
    await db.update(coLoadingSailingShipmentTable).set({ loadState: "loaded" }).where(eq(coLoadingSailingShipmentTable.id, link!.id));
    await masterJobService.giveBoxFacts(b.id, companyId, editor);
    expect(await eventsOf(b.id)).toEqual([["hub_arrived", BOX, "2026-12-20", "master_job"]]);
    expect(await ticksOf(b.id)).toContain("imp_arrived_hub");
  });
});

describe("the other master jobs on the same vessel", () => {
  it("are found whatever the spaces and letters in its name", async () => {
    const companyId = randomUUID();
    const on = (vessel: string, voyage: string) => masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, vessel, voyage });
    const [one, two] = [await on("MSC  ANNA ", "445 W"), await on("msc anna", "445  w")];
    await on("MSC ANNABELLA", "445 W");
    expect((await masterJobRepository.onSameVessel(one, companyId)).map((m) => m.id)).toEqual([two.id]);
  });
});

describe("what the warehouse knows of it", () => {
  it("is beside its container, one of another number apart, and missing only that when it does not answer", async () => {
    const { mj, me } = await setUp();
    const at = (id: string, number: string, gateOutAt: string | null = null) => ({ id, number, kind: "import", status: "Stripping", gateInAt: "2026-12-20T08:00:00.000Z", gateOutAt, houses: 4, housesDone: 3, vgmSentAt: null, vgmDiffers: false, sealOnPapers: "", sealArrived: "" });
    world.boxes = [at("w1", "MSKU 123456-5", "2026-12-01T08:00:00.000Z"), at("w2", BOX), at("w3", "")];
    const seen = await service.get(mj.id, me, NOW);
    expect(seen.boxes[0]!.warehouse).toMatchObject({ id: "w2", housesDone: 3 });
    expect(seen.otherWarehouseBoxes.map((w) => w.id)).toEqual(["w1", "w3"]);
    world.warehouseDown = true;
    expect(await service.get(mj.id, me, NOW)).toMatchObject({ warehouseRead: false, boxes: [{ containerNumber: BOX, warehouse: null }] });
    world.warehouseDown = false;
  });
});
