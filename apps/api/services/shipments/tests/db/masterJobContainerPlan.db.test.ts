import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

const { world, renameCosts, EVA } = vi.hoisted(() => ({
  renameCosts: vi.fn(async (_req: object) => undefined),
  world: { boxes: [] as object[], warehouseDown: false },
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
    customers: { _internalCustomerRefs: async () => ({ customers: [] }) },
    invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalOpenInvoiceShipments: async () => ({ shipmentIds: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }), _internalMasterJobShipmentLeft: async () => ({}), _internalRenameMasterJobContainers: renameCosts, invoicingMasterJobCosts: async () => ({ lines: [], split: { leftCarrying: [] } }) },
    holidays: { _internalHolidaysNational: async () => ({ days: [] }) },
    trucking: {},
    quotes: {},
    warehouse: {
      _internalContainersOfMasterJobs: async () => ({ containers: [] }),
      _internalMasterJobBoxesStanding: async () => ({ boxes: [] }),
      _internalWarehouseBoxes: async () => {
        if (world.warehouseDown) throw new Error("down");
        return { boxes: world.boxes };
      },
    },
  };
});

import { db } from "../../db/db";
import type { PlannedContainerInput } from "../../interfaces/interfaces";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../../repositories/masterJobHistory.repository";
import { containerTable } from "../../schemas/container.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobCarrierPapersService } from "../../services/masterJobCarrierPapers.service";
import { masterJobContainerPlanService as service } from "../../services/masterJobContainerPlan.service";
import { shipmentService } from "../../services/shipment.service";

// The containers of a master job before they have a number, against the shipments database (Council Outlay 17, E5).

const [BOX, OTHER] = ["MSKU1234565", "TCLU1234568"];
const editor = { userID: EVA, role: "manager" };
const planned = (over: Partial<PlannedContainerInput> = {}): PlannedContainerInput => ({ type: "40' HC", shipmentIds: [], emptyPickup: null, loadingDay: null, gateIn: null, tareKg: null, vgmKg: null, ...over });

async function setUp(loadType = "Consolidation", over: object = {}) {
  const companyId = randomUUID();
  const kind = { freightMode: "Sea Freight", tradeDirection: "Export", loadType };
  const mj = await masterJobRepository.createWithMczNumber(companyId, "", kind);
  const [a, b] = await db
    .insert(shipmentTable)
    .values(["1", "2"].map((n) => ({ companyId, jobNumber: `CZFCL0000000${n}`, customer: "ACME", houseBolNumber: `H${n}`, ...kind, ...over })))
    .returning();
  await masterJobService.linkShipments(mj.id, companyId, [a!.id, b!.id], EVA, { editor });
  return { companyId, mj, a: a!, b: b!, me: { userID: EVA, companyID: companyId, role: "manager" } };
}
const boxesOf = async (shipmentId: string) => (await db.select().from(containerTable).where(and(eq(containerTable.shipmentId, shipmentId), isNull(containerTable.deletedAt)))).map((c) => [c.containerNumber, c.type]);
const history = async (id: string, companyId: string) => (await masterJobHistoryRepository.page(id, companyId, 20, null, [])).filter((r) => r.field === "containerPlan").map((r) => [r.subject, r.oldValue, r.newValue]);

describe("a master job's container plan", () => {
  it("keeps containers without a number to itself: no shipment and no list of containers has them", async () => {
    const { companyId, mj, a, me } = await setUp();
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id], emptyPickup: "2027-01-04", loadingDay: "2027-01-05", gateIn: "2027-01-07", tareKg: 3900, vgmKg: 24350 }), planned({ type: "20' DC" })], []);
    const { rows, missing, refusal } = await service.get(mj.id, me);
    expect(rows).toMatchObject([
      { containerNumber: "", type: "40' HC", shipmentIds: [a.id], emptyPickup: "2027-01-04", loadingDay: "2027-01-05", gateIn: "2027-01-07", tareKg: 3900, vgmKg: 24350 },
      { type: "20' DC", shipmentIds: [], emptyPickup: null, vgmKg: null },
    ]);
    expect([missing, refusal]).toEqual([[], ""]);
    expect((await masterJobService.get(mj.id, companyId)).containers).toEqual([]);
    expect(await boxesOf(a.id)).toEqual([]);
    expect(await history(mj.id, companyId)).toHaveLength(2);
  });

  it("changes, puts in another order and takes out rows, and is refused from a page a colleague saved after", async () => {
    const { companyId, mj, me } = await setUp();
    await service.save(mj.id, me, [planned(), planned({ type: "20' DC" }), planned({ type: "40' OT" })], []);
    const { rows: seen } = await service.get(mj.id, me);
    await service.save(mj.id, me, [{ ...seen[1]!, tareKg: 2300 }, seen[0]!], seen);
    const { rows } = await service.get(mj.id, me);
    expect(rows.map((r) => [r.id, r.type, r.tareKg])).toEqual([[seen[1]!.id, "20' DC", 2300], [seen[0]!.id, "40' HC", null]]);
    await expect(service.save(mj.id, me, [], seen)).rejects.toThrow("changed meanwhile");
    expect((await service.get(mj.id, me)).rows).toHaveLength(2);
    // The same plan again changes nothing.
    const lines = (await history(mj.id, companyId)).length;
    await service.save(mj.id, me, rows, rows);
    expect(await history(mj.id, companyId)).toHaveLength(lines);
  });

  it("gives a container its number: it is in Container Details and on its shipments, and keeps its days and weights here", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id], tareKg: 3900, vgmKg: 24350, gateIn: "2027-01-07" })], []);
    const [row] = (await service.get(mj.id, me)).rows;
    await service.giveNumber(mj.id, me, row!.id, "msku 123456-5", " S1 ");
    expect((await masterJobService.get(mj.id, companyId)).containers).toMatchObject([{ containerNumber: BOX, sealNumber: "S1", type: "40' HC", shipmentIds: [a.id] }]);
    expect([await boxesOf(a.id), await boxesOf(b.id)]).toEqual([[[BOX, "40' HC"]], []]);
    expect((await service.get(mj.id, me)).rows).toMatchObject([{ containerNumber: BOX, vgmKg: 24350, gateIn: "2027-01-07" }]);
    // The VGM list for the carrier has what was typed here.
    expect((await masterJobCarrierPapersService.get(mj.id, companyId)).containers).toMatchObject([{ containerNumber: BOX, plannedVgmKg: 24350 }]);
    // Sent again after a lost answer: nothing twice.
    const lines = await history(mj.id, companyId);
    await service.giveNumber(mj.id, me, row!.id, BOX, "S1");
    expect((await masterJobService.get(mj.id, companyId)).containers).toHaveLength(1);
    expect(await history(mj.id, companyId)).toEqual(lines);
    await expect(service.giveNumber(mj.id, me, row!.id, OTHER, "")).rejects.toThrow("correct it in Container Details");
  });

  it("takes the number of a container typed in Container Details already: fills what is blank there, and says what it keeps", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await masterJobService.setContainers(mj.id, companyId, [{ containerNumber: BOX, sealNumber: "OWN", type: "40' HC", shipmentIds: [b.id] }], EVA, editor, []);
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id] }), planned()], []);
    const { rows } = await service.get(mj.id, me);
    // By the job numbers they have now: linking them made them CZLCL.
    const jobs = new Map((await db.select().from(shipmentTable).where(eq(shipmentTable.companyId, companyId))).map((s) => [s.id, s.jobNumber]));
    expect(await service.giveNumber(mj.id, me, rows[0]!.id, BOX, "S9")).toEqual(["Seal Number: OWN, not S9", `Shipments: ${jobs.get(b.id)}, not ${jobs.get(a.id)}`]);
    expect((await masterJobService.get(mj.id, companyId)).containers).toMatchObject([{ containerNumber: BOX, sealNumber: "OWN", shipmentIds: [b.id] }]);
    await expect(service.giveNumber(mj.id, me, rows[1]!.id, BOX, "")).rejects.toThrow("another container of the plan");
    const now = (await masterJobService.get(mj.id, companyId)).containers;
    await masterJobService.setContainers(mj.id, companyId, [...now, { containerNumber: OTHER, sealNumber: "", type: "", shipmentIds: [] }], EVA, editor, now);
    await service.save(mj.id, me, [rows[0]!, { ...rows[1]!, shipmentIds: [a.id] }], (await service.get(mj.id, me)).rows);
    expect(await service.giveNumber(mj.id, me, rows[1]!.id, OTHER, "S7")).toEqual([]);
    expect((await masterJobService.get(mj.id, companyId)).containers.find((c) => c.containerNumber === OTHER)).toMatchObject({ sealNumber: "S7", type: "40' HC", shipmentIds: [a.id] });
    expect(await boxesOf(a.id)).toEqual([[OTHER, "40' HC"]]);
  });

  it("follows a number corrected in Container Details, says one that is gone, and lets it get another", async () => {
    const { companyId, mj, a, me } = await setUp();
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id] })], []);
    const [row] = (await service.get(mj.id, me)).rows;
    await service.giveNumber(mj.id, me, row!.id, BOX, "");
    const now = (await masterJobService.get(mj.id, companyId)).containers;
    await masterJobService.setContainers(mj.id, companyId, [{ ...now[0]!, containerNumber: OTHER }], EVA, editor, now, [{ from: BOX, to: OTHER }]);
    expect(await service.get(mj.id, me)).toMatchObject({ rows: [{ containerNumber: OTHER }], missing: [] });
    // Its cost lines follow it: Invoicing is told once.
    expect(renameCosts.mock.calls.filter(([r]) => (r as { masterJobId: string }).masterJobId === mj.id).map(([r]) => r)).toEqual([{ masterJobId: mj.id, changeId: expect.any(String), correctedAt: expect.any(String), renames: [{ from: BOX, to: OTHER }] }]);
    await masterJobService.setContainers(mj.id, companyId, [], EVA, editor, (await masterJobService.get(mj.id, companyId)).containers);
    expect(await service.get(mj.id, me)).toMatchObject({ rows: [{ containerNumber: OTHER }], missing: [OTHER] });
    await service.giveNumber(mj.id, me, row!.id, BOX, "");
    expect(await service.get(mj.id, me)).toMatchObject({ rows: [{ containerNumber: BOX }], missing: [] });
  });

  it("puts a Full Load's container on its shipment, and refuses the number of one that has none", async () => {
    const { mj, a, me } = await setUp("Full Load");
    await service.save(mj.id, me, [planned(), planned({ shipmentIds: [a.id] })], []);
    const { rows } = await service.get(mj.id, me);
    await expect(service.giveNumber(mj.id, me, rows[0]!.id, BOX, "")).rejects.toThrow("every container needs a shipment");
    expect((await service.get(mj.id, me)).rows[0]!.containerNumber).toBe("");
    await service.giveNumber(mj.id, me, rows[1]!.id, BOX, "");
    expect(await boxesOf(a.id)).toEqual([[BOX, "40' HC"]]);
    expect((await service.get(mj.id, me)).missing).toEqual([]);
  });

  it("follows a number corrected on the shipment's own page of a Full Load, there and on the cost lines", async () => {
    const { companyId, mj, a, b, me } = await setUp("Full Load");
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id], tareKg: 3900 })], []);
    const [row] = (await service.get(mj.id, me)).rows;
    await service.giveNumber(mj.id, me, row!.id, BOX, "");
    const given = (await masterJobService.get(mj.id, companyId)).containers;
    await masterJobService.setContainers(mj.id, companyId, [{ ...given[0]!, shipmentIds: [a.id, b.id] }], EVA, editor, given);
    const correct = async (shipmentId: string) => {
      const [line] = await db.select().from(containerTable).where(and(eq(containerTable.shipmentId, shipmentId), isNull(containerTable.deletedAt)));
      const { id, sealNumber, type, teu, packages, packageType, grossWeight, volume } = line!;
      await shipmentService.update(shipmentId, companyId, { containers: [{ id, containerNumber: OTHER, sealNumber, type, teu, packages, packageType, grossWeight, volume }] }, EVA, "manager");
    };
    const told = () => renameCosts.mock.calls.map(([r]) => r as { masterJobId: string }).filter((r) => r.masterJobId === mj.id);
    // The other shipment still has the old number: it is that container's until it is corrected there too.
    await correct(b.id);
    expect([(await service.get(mj.id, me)).rows[0]!.containerNumber, told()]).toEqual([BOX, []]);
    await correct(a.id);
    expect(await service.get(mj.id, me)).toMatchObject({ rows: [{ containerNumber: OTHER, tareKg: 3900 }], missing: [] });
    expect(told()).toMatchObject([{ renames: [{ from: BOX, to: OTHER }] }]);
  });

  it("forgets a shipment that left, and is refused to one who may not change the shipments and to another company", async () => {
    const { companyId, mj, a, b, me } = await setUp("Consolidation", { personInCharge: "adam@test.cz" });
    await service.save(mj.id, me, [planned({ shipmentIds: [a.id, b.id, randomUUID()] })], []);
    const { rows: seen } = await service.get(mj.id, me);
    expect(seen[0]!.shipmentIds).toHaveLength(2);
    await masterJobService.unlinkShipment(mj.id, companyId, b.id, EVA);
    expect((await service.get(mj.id, me)).rows[0]!.shipmentIds).toEqual([a.id]);
    // The page that still shows it may save.
    await service.save(mj.id, me, seen, seen);
    const user = { ...me, role: "user" };
    expect((await service.get(mj.id, user)).refusal).not.toBe("");
    const { rows } = await service.get(mj.id, me);
    await expect(service.save(mj.id, user, [], rows)).rejects.toThrow();
    await expect(service.giveNumber(mj.id, user, rows[0]!.id, BOX, "")).rejects.toThrow();
    const stranger = { ...me, companyID: randomUUID() };
    for (const call of [() => service.get(mj.id, stranger), () => service.save(mj.id, stranger, [], []), () => service.giveNumber(mj.id, stranger, rows[0]!.id, BOX, "")]) await expect(call()).rejects.toThrow("Master job not found");
    await expect(service.save(mj.id, me, [{ ...planned(), id: randomUUID() }], rows)).rejects.toThrow("changed meanwhile");
  });
});

describe("a container taken off one of its two shipments", () => {
  it("holds up Full Load until that is confirmed, naming the shipment, and then goes on", async () => {
    const { companyId, mj, a, b } = await setUp("Full Load", {});
    await db.update(masterJobTable).set({ loadType: "" }).where(eq(masterJobTable.id, mj.id));
    await masterJobService.setContainers(mj.id, companyId, [{ containerNumber: BOX, sealNumber: "", type: "40' HC", shipmentIds: [a.id, b.id] }], EVA);
    await shipmentService.update(b.id, companyId, { containers: [] }, EVA, "manager");
    const full = (options: object) => masterJobService.update(mj.id, companyId, { loadType: "Full Load" }, EVA, editor, options);
    await expect(full({})).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(`${BOX} is not on CZFCL00000002 any more`), details: { missingOnShipments: [{ containerNumber: BOX, jobNumber: "CZFCL00000002" }] } });
    expect((await masterJobService.get(mj.id, companyId)).masterJob.loadType).toBe("");
    expect((await full({ confirmMissingContainers: true })).loadType).toBe("Full Load");
  });
});
