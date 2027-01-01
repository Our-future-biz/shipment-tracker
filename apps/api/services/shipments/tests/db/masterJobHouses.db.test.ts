import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";

// What the other services answer: no cost split, nothing in the warehouse, and an open invoice only where a test says so.
const fake = vi.hoisted(() => ({ billed: [] as string[] }));
vi.mock("~encore/clients", () => ({
  auth: { userLookup: async () => ({ users: [{ id: "u", name: "Jana Malá" }] }), usersList: async () => ({ users: [] }) },
  // The screening card asked before Departed: no party aboard here.
  customers: { _internalScreeningOf: async () => ({ parties: [] }) },
  quotes: {},
  trucking: {},
  invoicing: {
    _internalOpenInvoiceShipments: async ({ shipmentIds }: { shipmentIds: string[] }) => ({ shipmentIds: shipmentIds.filter((id) => fake.billed.includes(id)) }),
    _internalInvoicedShipments: async () => ({ shipmentIds: [] }),
    openInvoiceCount: async () => ({ count: 0 }),
    _internalMasterJobShipmentLeft: async () => ({}),
    invoicingMasterJobCosts: async () => ({ lines: [], split: { written: 0, inSync: true, sellingOnInvoices: 0, billedKept: [], stillCarried: [], leftCarrying: [] } }),
  },
  warehouse: { _internalWarehouseStates: async () => ({ states: [] }) },
}));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { coLoadingSailingRepository as sailingRepo } from "../../repositories/coLoadingSailing.repository";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { cargoDimensionTable } from "../../schemas/cargoDimension.schema";
import { cargoItemTable } from "../../schemas/cargoItem.schema";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { containerTable } from "../../schemas/container.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import type { ContainerLine } from "../../interfaces/interfaces";
import { coLoadingDepartureService } from "../../services/coLoadingDeparture.service";
import { coLoadingRollService } from "../../services/coLoadingRoll.service";
import { masterJobService } from "../../services/masterJob.service";
import { shipmentService } from "../../services/shipment.service";

// What a shipment takes from its master job and keeps when it leaves, against the shipments database: its cargo over
// removals (decision 21), and the vessel and actual days of a Short-shipped one (decision 12). Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.

const USER = randomUUID();
const JANA = { id: USER, name: "Jana Malá" };

const newJob = (companyId: string, more: Record<string, unknown> = {}) =>
  masterJobRepository.createForCompany(companyId, { mczNumber: `MCZCONSOL${randomUUID().slice(0, 8)}`, loadType: "Consolidation", ...more });
const newShipment = async (companyId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) =>
  (await db.insert(shipmentTable).values({ companyId, jobNumber: `CZLCL${randomUUID().slice(0, 8)}`, loadType: "Consolidation", tradeDirection: "Import", ...more }).returning())[0]!;
const shipmentNow = async (companyId: string, id: string) => (await shipmentRepository.getByIdForCompany(id, companyId))!;

beforeEach(() => {
  fake.billed = [];
});

const boxesOf = (companyId: string, id: string) =>
  db.select().from(containerTable).where(and(eq(containerTable.companyId, companyId), eq(containerTable.shipmentId, id))).orderBy(asc(containerTable.position));

describe("a container replaced on the master job (MJ31 fault 32)", () => {
  const box = (containerNumber: string, shipmentIds: string[]) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds });
  const dim = (containerId: string) => ({ containerId, pieces: "4", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250", packageType: "Pallets", stackable: "" });
  const FIGURES = { packages: "4", packageType: "Pallets", grossWeight: "1000", volume: "3.84" };

  it.each([["the only one", []], ["one of two", ["TGHU7654329"]]])("gives its figures and its cargo lines to the new one: %s", async (_what, others) => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const { id } = await newShipment(companyId);
    await masterJobService.linkShipments(job.id, companyId, [id], USER);
    await masterJobService.setContainers(job.id, companyId, ["MSKU1234565", ...others].map((n) => box(n, [id])), USER);
    const before = (await boxesOf(companyId, id)).map(({ id: rowId, containerNumber, sealNumber, type, teu, packages, packageType, grossWeight, volume }) => ({ id: rowId, containerNumber, sealNumber, type, teu, packages, packageType, grossWeight, volume }));
    const old = before.find((l) => l.containerNumber === "MSKU1234565")!;
    await shipmentService.update(
      id,
      companyId,
      {
        containers: before.map((l) => (l === old ? { ...l, ...FIGURES } : l)),
        cargoDimensions: [dim(old.id)],
        cargoItems: [{ containerId: old.id, cargoDescription: "Shoes", hsCode: "640399", pieces: "4", packageType: "Pallets", grossWeight: "1000", commercialInvoiceValue: "", currency: "EUR" }],
      },
      USER,
    );
    await masterJobService.setContainers(job.id, companyId, ["CMAU2222220", ...others].map((n) => box(n, [id])), USER);
    const now = await boxesOf(companyId, id);
    expect(now.map((c) => c.containerNumber).sort()).toEqual(["CMAU2222220", ...others].sort());
    const fresh = now.find((c) => c.containerNumber === "CMAU2222220")!;
    expect(fresh).toMatchObject(FIGURES);
    expect(fresh.id).not.toBe(old.id);
    const lines = await Promise.all([cargoDimensionTable, cargoItemTable].map((t) => db.select({ containerId: t.containerId, pieces: t.pieces }).from(t).where(and(eq(t.companyId, companyId), eq(t.shipmentId, id)))));
    expect(lines).toEqual([[{ containerId: fresh.id, pieces: "4" }], [{ containerId: fresh.id, pieces: "4" }]]);
  });
});

describe("the seal of a warehouse close and of its void (MJ31 fault 72)", () => {
  it.each(["Consolidation", "Full Load"])("goes over the office's seals, and the void puts them back: %s", async (loadType) => {
    const companyId = randomUUID();
    const job = await newJob(companyId, { loadType });
    const [a, b] = [await newShipment(companyId, { loadType }), await newShipment(companyId, { loadType })];
    const number = "MSKU1234565";
    const line = (sealNumber: string) => ({ containerNumber: number, sealNumber, type: "40' HC", teu: "", packages: "", packageType: "", grossWeight: "", volume: "" });
    await masterJobService.linkShipments(job.id, companyId, [a.id, b.id], USER);
    if (loadType === "Consolidation") await masterJobService.setContainers(job.id, companyId, [{ containerNumber: number, sealNumber: "OFFICE", type: "40' HC", shipmentIds: [a.id, b.id] }], USER);
    // The second shipment has a seal of its own.
    for (const [s, seal] of [[a, "OFFICE"], [b, "OWN"]] as const) await shipmentService.update(s.id, companyId, { containers: [{ ...line(seal), id: (await boxesOf(companyId, s.id))[0]?.id ?? randomUUID() }] }, USER);
    const seals = async () => [(await masterJobService.get(job.id, companyId)).containers[0]!.sealNumber, (await boxesOf(companyId, a.id))[0]!.sealNumber, (await boxesOf(companyId, b.id))[0]!.sealNumber];
    const before = await seals();
    expect(before.slice(1)).toEqual(["OFFICE", "OWN"]);
    const found = (await masterJobService.setContainerSeal(job.id, companyId, number, "WH1", USER))!;
    expect(await seals()).toEqual(["WH1", "WH1", "WH1"]);
    const back = { seal: found.previous, onShipments: found.onShipments };
    expect((await masterJobService.clearContainerSeal(job.id, companyId, number, "WH1", USER, back)).previous).toBe("WH1");
    expect(await seals()).toEqual(before);
    // Asked again it finds the office's, and leaves it.
    expect((await masterJobService.clearContainerSeal(job.id, companyId, number, "WH1", USER, back)).previous).toBe(before[0]);
    expect(await seals()).toEqual(before);
  });
});

describe("the void's put-back where the shipments differ (check before the commit)", () => {
  it("on a Full Load takes the seal off the shipments that hold it, whatever is typed on the first, and leaves one that had none without", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId, { loadType: "Full Load" });
    const [a, b, c] = [await newShipment(companyId, { loadType: "Full Load" }), await newShipment(companyId, { loadType: "Full Load" }), await newShipment(companyId, { loadType: "Full Load" })];
    const number = "MSKU1234565";
    await masterJobService.linkShipments(job.id, companyId, [a.id, b.id, c.id], USER);
    const type = async (id: string, sealNumber: string) =>
      shipmentService.update(id, companyId, { containers: [{ id: (await boxesOf(companyId, id))[0]?.id ?? randomUUID(), containerNumber: number, sealNumber, type: "40' HC", teu: "", packages: "", packageType: "", grossWeight: "", volume: "" }] }, USER);
    for (const [s, seal] of [[a, "OFFICE"], [b, "OWN"], [c, ""]] as const) await type(s.id, seal);
    const seals = async () => Promise.all([a, b, c].map(async (s) => (await boxesOf(companyId, s.id))[0]!.sealNumber));
    const found = (await masterJobService.setContainerSeal(job.id, companyId, number, "WH1", USER))!;
    expect(await seals()).toEqual(["WH1", "WH1", "WH1"]);
    // Every shipment the master job reads its line from first gets another one typed.
    const first = (await shipmentRepository.findByMasterJobId(job.id, companyId))[0]!;
    await type(first.id, "TYPED");
    const back = { seal: found.previous, onShipments: found.onShipments };
    expect((await masterJobService.clearContainerSeal(job.id, companyId, number, "WH1", USER, back)).previous).toBe("WH1");
    const before = new Map([[a.id, "OFFICE"], [b.id, "OWN"], [c.id, ""]]);
    expect(await seals()).toEqual([a, b, c].map((s) => (s.id === first.id ? "TYPED" : before.get(s.id))));
  });
});

describe("the cargo of a shipment taken off a master job (decision 21)", () => {
  const rowsOf = (companyId: string, id: string) =>
    db.select().from(containerTable).where(and(eq(containerTable.companyId, companyId), eq(containerTable.shipmentId, id))).orderBy(asc(containerTable.position));
  const linesOf = async (companyId: string, id: string): Promise<ContainerLine[]> =>
    (await rowsOf(companyId, id)).map((c) => ({ id: c.id, containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, teu: c.teu, packages: c.packages, packageType: c.packageType, grossWeight: c.grossWeight, volume: c.volume }));

  /** Puts the shipment on a new master job with this container, and types these figures on that container of the shipment. */
  const onNewJob = async (companyId: string, id: string, containerNumber: string, figures: Partial<ContainerLine>) => {
    const job = await newJob(companyId);
    await masterJobService.linkShipments(job.id, companyId, [id], USER);
    await masterJobService.setContainers(job.id, companyId, [{ containerNumber, sealNumber: "", type: "40' HC", shipmentIds: [id] }], USER);
    const lines = await linesOf(companyId, id);
    expect(lines.map((l) => l.containerNumber)).toContain(containerNumber);
    await shipmentService.update(id, companyId, { containers: lines.map((l) => (l.containerNumber === containerNumber ? { ...l, ...figures } : l)) }, USER);
    return job;
  };
  const figuresOf = async (companyId: string, id: string) => {
    const s = await shipmentNow(companyId, id);
    return [s.pcs, s.typeOfPackages, Number(s.totalWeightTons), Number(s.totalVolumeCbm)];
  };

  it("is what it showed last, off and on twice", async () => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId);
    await onNewJob(companyId, id, "MSKU1234565", { packages: "10", packageType: "Pallets", grossWeight: "2500", volume: "4.125" });
    await masterJobService.detachShipment(id, companyId, USER);
    expect(await rowsOf(companyId, id)).toEqual([]);
    expect(await figuresOf(companyId, id)).toEqual(["10", "Pallets", 2.5, 4.125]);

    await onNewJob(companyId, id, "TGHU7654329", { packages: "15", packageType: "Pallets", grossWeight: "3000", volume: "6" });
    await masterJobService.detachShipment(id, companyId, USER);
    expect(await rowsOf(companyId, id)).toEqual([]);
    expect(await figuresOf(companyId, id)).toEqual(["15", "Pallets", 3, 6]);
  });

  it("replaces older figures of its own that the container already stood in front of", async () => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId, { pcs: "5", totalWeightTons: "0.5", totalVolumeCbm: "1" });
    await onNewJob(companyId, id, "MSKU1234565", { packages: "8", packageType: "Pallets", grossWeight: "800", volume: "2" });
    await masterJobService.detachShipment(id, companyId, USER);
    expect(await figuresOf(companyId, id)).toEqual(["8", "Pallets", 0.8, 2]);
  });

  it("stays beside the shipment's own container, on a line with no container", async () => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId);
    const own: ContainerLine = { id: randomUUID(), containerNumber: "CMAU2222220", sealNumber: "", type: "40' HC", teu: "2", packages: "3", packageType: "Pallets", grossWeight: "300", volume: "" };
    await shipmentService.update(id, companyId, { containers: [own] }, USER);
    await onNewJob(companyId, id, "MSKU1234565", { packages: "8", packageType: "Pallets", grossWeight: "800", volume: "" });
    await masterJobService.detachShipment(id, companyId, USER);
    expect((await rowsOf(companyId, id)).map((c) => [c.containerNumber, c.packages, c.grossWeight])).toEqual([["CMAU2222220", "3", "300"], ["", "8", "800"]]);
  });

  it("a move to another master job keeps the container a colleague saves on the shipment while it is worked out", async () => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId);
    await onNewJob(companyId, id, "MSKU1234565", {});
    const next = await newJob(companyId);
    const theirs: ContainerLine = { id: randomUUID(), containerNumber: "CMAU2222220", sealNumber: "", type: "40' HC", teu: "2", packages: "7", packageType: "Pallets", grossWeight: "700", volume: "" };
    const lines = await linesOf(companyId, id);
    const real = shipmentService.prepareUpdate.bind(shipmentService);
    // Between the working out of the link's update and its write.
    const prepare = vi.spyOn(shipmentService, "prepareUpdate").mockImplementationOnce(async (...args) => {
      const update = await real(...args);
      await shipmentService.update(id, companyId, { containers: [...lines, theirs] }, USER);
      return update;
    });
    try {
      await masterJobService.linkShipments(next.id, companyId, [id], USER);
    } finally {
      prepare.mockRestore();
    }
    expect((await shipmentNow(companyId, id)).masterJobId).toBe(next.id);
    expect((await rowsOf(companyId, id)).map((c) => [c.containerNumber, c.packages, c.grossWeight])).toEqual([["CMAU2222220", "7", "700"]]);
  });

  it.each([
    ["taken off", (_job: { id: string }, companyId: string, id: string) => masterJobService.detachShipment(id, companyId, USER)],
    ["given its container no more", (job: { id: string }, companyId: string) => masterJobService.setContainers(job.id, companyId, [{ containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [] }], USER)],
  ])("%s, it keeps its cargo also when a dimension line alone is saved while that is worked out", async (_how, loses) => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId);
    const job = await onNewJob(companyId, id, "MSKU1234565", { packages: "10", packageType: "Pallets", grossWeight: "1000" });
    const [box] = await rowsOf(companyId, id);
    const before = (await shipmentNow(companyId, id)).updatedAt;
    const real = shipmentService.prepareUpdate.bind(shipmentService);
    const prepare = vi.spyOn(shipmentService, "prepareUpdate").mockImplementationOnce(async (...args) => {
      const update = await real(...args);
      // It leaves the shipment's own row as it was: only the lines tell.
      await db.insert(cargoDimensionTable).values({ companyId, shipmentId: id, containerId: box!.id, position: 0, pieces: "8", weightPerPcKg: "50" });
      expect((await shipmentNow(companyId, id)).updatedAt).toEqual(before);
      return update;
    });
    try {
      await loses(job, companyId, id);
      expect(prepare).toHaveBeenCalledTimes(2);
    } finally {
      prepare.mockRestore();
    }
    // 10 colli and 1,000 kg, not the 8 and 400 of the line.
    expect((await rowsOf(companyId, id)).map((c) => [c.containerNumber, c.packages, c.grossWeight])).toEqual([["", "10", "1000"]]);
  });

  it("leaves figures its dimension lines give as they are", async () => {
    const companyId = randomUUID();
    const { id } = await newShipment(companyId);
    await onNewJob(companyId, id, "MSKU1234565", {});
    await db.insert(cargoDimensionTable).values({ companyId, shipmentId: id, position: 0, pieces: "4", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250" });
    await masterJobService.detachShipment(id, companyId, USER);
    expect(await db.select().from(cargoDimensionTable).where(eq(cargoDimensionTable.shipmentId, id))).toMatchObject([{ pieces: "4", weightPerPcKg: "250", containerId: null }]);
    expect(await shipmentNow(companyId, id)).toMatchObject({ pcs: "", totalWeightTons: null });
  });
});

describe("a closing time saved before its day", () => {
  it("reaches the shipment with the day", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const { id } = await newShipment(companyId, { masterJobId: job.id });
    await masterJobService.update(job.id, companyId, { closingTime: "14:00" }, USER);
    expect((await shipmentNow(companyId, id)).closingTime).toBe("");
    await masterJobService.update(job.id, companyId, { closingDate: "2026-12-30" }, USER);
    expect(await shipmentNow(companyId, id)).toMatchObject({ closingDate: "2026-12-30", closingTime: "14:00" });
  });

  it("on the shipment alone, is not put on the master job's day", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const { id } = await newShipment(companyId, { masterJobId: job.id, closingTime: "10:00" });
    await masterJobService.update(job.id, companyId, { closingDate: "2026-12-30" }, USER);
    expect(await shipmentNow(companyId, id)).toMatchObject({ closingDate: "2026-12-30", closingTime: "" });
  });
});

describe("a Short-shipped shipment that stays on its master job (decision 12)", () => {
  const MANAGER = (companyID: string) => ({ userID: USER, companyID, role: "manager" as const });
  const OWN = { vessel: "RT Own", voyage: "1E", actualDeparture: null, actualArrival: null };
  const BOX = { vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10", actualArrival: "2026-12-05" };
  const facts = async (companyId: string, id: string) => {
    const { vessel, voyage, actualDeparture, actualArrival } = await shipmentNow(companyId, id);
    return { vessel, voyage, actualDeparture, actualArrival };
  };

  // The box's number and seal are on record: without them only a manager's reason lets it leave (Council Outlay 19, C3), which is tested on its own.
  const SEALED_BOX = { masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers: [{ containerNumber: "MSKU6119029", sealNumber: "CZ1", tareKg: null, vgmKg: null }] };
  const newSailing = async (companyId: string, serviceId: string, masterJobId: string | null) =>
    (await db.insert(coLoadingSailingTable).values({ companyId, serviceId, vessel: "WEEK 51", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", masterJobId, agentBox: SEALED_BOX }).returning())[0]!;
  /** A sailing with its master job, and a shipment left behind of it that is still on that master job. */
  const leftBehind = async () => {
    const companyId = randomUUID();
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const job = await newJob(companyId, BOX);
    const sailing = await newSailing(companyId, service!.id, job.id);
    const { id } = await newShipment(companyId, { masterJobId: job.id, freightMode: "Sea Freight", ...OWN });
    await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId: sailing.id, shipmentId: id, loadState: "short_shipped" });
    return { companyId, serviceId: service!.id, job, sailing, id };
  };
  const behind = async (masterJobId: string, companyId: string) => [...(await sailingRepo.leftBehindOf(masterJobId, companyId))];
  const saveBox = (companyId: string, jobId: string) => masterJobService.update(jobId, companyId, { vessel: "MSC BELLA", actualDeparture: "2026-11-11", pod: "Hamburg (DEHAM)" }, USER);

  it("keeps its own values after the master job is taken off the sailing, and takes the rest", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    await sailingRepo.clearMasterJob(sailing.id, companyId, job.mczNumber, JANA);
    expect(await behind(job.id, companyId)).toEqual([id]);
    expect(await behind(job.id, randomUUID())).toEqual([]);
    await saveBox(companyId, job.id);
    expect(await facts(companyId, id)).toEqual(OWN);
    expect((await shipmentNow(companyId, id)).pod).toBe("Hamburg (DEHAM)");
  });

  it("keeps them after it is removed from the sailing, and after the master job leaves the sailing then", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    expect(await sailingRepo.unlinkMany(sailing.id, [id], companyId, JANA)).toBe(true);
    await sailingRepo.clearMasterJob(sailing.id, companyId, job.mczNumber, JANA);
    expect(await behind(job.id, companyId)).toEqual([id]);
    await saveBox(companyId, job.id);
    expect(await facts(companyId, id)).toEqual(OWN);
  });

  it("keeps them after it is rolled while it stays on the master job, and takes the new box's once on that one's", async () => {
    const { companyId, serviceId, job, sailing, id } = await leftBehind();
    const next = await newJob(companyId, { vessel: "EVER NEXT", voyage: "2E" });
    const later = await newSailing(companyId, serviceId, next.id);
    expect(await sailingRepo.moveMany(sailing.id, later.id, [id], companyId, JANA, "Left behind", () => "")).toBe("moved");
    expect(await behind(job.id, companyId)).toEqual([id]);
    await saveBox(companyId, job.id);
    expect(await facts(companyId, id)).toEqual(OWN);

    await masterJobService.linkShipments(next.id, companyId, [id], USER);
    expect(await behind(next.id, companyId)).toEqual([]);
    expect(await facts(companyId, id)).toMatchObject({ vessel: "EVER NEXT", voyage: "2E" });
  });

  it("takes the box's values at once when it is moved back to the sailing whose master job it stayed on", async () => {
    const { companyId, serviceId, job, sailing, id } = await leftBehind();
    const later = await newSailing(companyId, serviceId, null);
    expect(await sailingRepo.moveMany(sailing.id, later.id, [id], companyId, JANA, "Left behind", () => "")).toBe("moved");
    expect(await behind(job.id, companyId)).toEqual([id]);
    await coLoadingRollService.move(later.id, [id], sailing.id, "Back in the box", { copyFacts: false, leaveMasterJob: false }, MANAGER(companyId));
    expect(await behind(job.id, companyId)).toEqual([]);
    expect(await facts(companyId, id)).toEqual(BOX);
  });

  it("is no longer so once it leaves the master job", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    await sailingRepo.clearMasterJob(sailing.id, companyId, job.mczNumber, JANA);
    await masterJobService.detachShipment(id, companyId, USER);
    expect(await behind(job.id, companyId)).toEqual([]);
    await masterJobService.linkShipments(job.id, companyId, [id], USER);
    expect(await facts(companyId, id)).toEqual(BOX);
  });

  it("takes the vessel, voyage, ATD and ATA at once, with History, when the mark is taken back", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    expect(await coLoadingRollService.mark(sailing.id, [id], "loaded", false, MANAGER(companyId))).toMatchObject({ marked: 1, notes: [] });
    expect(await facts(companyId, id)).toEqual(BOX);
    expect(await behind(job.id, companyId)).toEqual([]);
    const history = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.companyId, companyId), eq(shipmentAuditTable.shipmentId, id)));
    expect(history.map((h) => h.field)).toEqual(expect.arrayContaining(["vessel", "voyage", "actualDeparture", "actualArrival"]));
    // From then on it follows the master job again.
    await saveBox(companyId, job.id);
    expect(await facts(companyId, id)).toMatchObject({ vessel: "MSC BELLA", actualDeparture: "2026-11-11" });
  });

  it("does so after the master job was taken off the sailing too", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    await sailingRepo.clearMasterJob(sailing.id, companyId, job.mczNumber, JANA);
    await coLoadingRollService.mark(sailing.id, [id], "booked", false, MANAGER(companyId));
    expect(await facts(companyId, id)).toEqual(BOX);
    expect(await behind(job.id, companyId)).toEqual([]);
  });

  it("takes none of them when it is invoiced and its tax date would change, and says so; the mark stands", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    fake.billed = [id];
    const { marked, notes } = await coLoadingRollService.mark(sailing.id, [id], "loaded", false, MANAGER(companyId));
    expect(marked).toBe(1);
    expect(notes).toEqual([expect.stringContaining("credit the invoice first")]);
    expect(await facts(companyId, id)).toEqual(OWN);
    expect(await behind(job.id, companyId)).toEqual([]);
  });

  it("keeps the day on a set-back of its sailing, is not counted as cleared, and is named", async () => {
    const { companyId, job, sailing, id } = await leftBehind();
    const day = BOX.actualDeparture;
    await db.update(coLoadingSailingTable).set({ stage: "departed", departureDate: day }).where(eq(coLoadingSailingTable.id, sailing.id));
    // Marked after the departure wrote its day onto both.
    await db.update(shipmentTable).set({ actualDeparture: day }).where(eq(shipmentTable.id, id));
    const { id: sailed } = await newShipment(companyId, { masterJobId: job.id, freightMode: "Sea Freight", ...BOX });
    await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId: sailing.id, shipmentId: sailed, loadState: "loaded" });
    const { atd } = await coLoadingDepartureService.setStage(sailing.id, "closed", { markLoaded: false, clearAtd: true }, MANAGER(companyId));
    expect(atd).toMatchObject({ cleared: 1, notes: [expect.stringContaining("is Short-shipped and keeps its own dates on the Master Job")] });
    expect((await shipmentNow(companyId, sailed)).actualDeparture).toBeNull();
    expect((await shipmentNow(companyId, id)).actualDeparture).toBe(day);
  });

  it("is not counted by Departed when it was taken off the sailing and is said to have sailed in the box, and that is said", async () => {
    const { companyId, sailing, id } = await leftBehind();
    await sailingRepo.unlinkMany(sailing.id, [id], companyId, JANA);
    const { atd } = await coLoadingDepartureService.setStage(sailing.id, "departed", { markLoaded: false, actualDeparture: BOX.actualDeparture, sailedInBoxIds: [id] }, MANAGER(companyId));
    expect(atd).toMatchObject({ written: 0, notes: [expect.stringContaining("so it keeps its own dates on the Master Job")] });
    expect(await facts(companyId, id)).toEqual(OWN);
  });
});

describe("a shipment marked Loaded while a colleague sets its sailing to Departed", () => {
  it("takes the day the sailing left, though it was read before that", async () => {
    const companyId = randomUUID();
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "WEEK 51", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", departureDate: "2026-11-09" }).returning();
    const { id } = await newShipment(companyId, { freightMode: "Sea Freight" });
    await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId: sailing!.id, shipmentId: id });
    // Departed gets the sailing's lock first: the mark is saved after it.
    const mark = sailingRepo.setLoadStates.bind(sailingRepo);
    const spy = vi.spyOn(sailingRepo, "setLoadStates").mockImplementationOnce(async (...args) => {
      await db.update(coLoadingSailingTable).set({ stage: "departed", departureDate: "2026-11-10" }).where(eq(coLoadingSailingTable.id, sailing!.id));
      return mark(...args);
    });
    expect(await coLoadingRollService.mark(sailing!.id, [id.toUpperCase()], "loaded", false, { userID: USER, companyID: companyId, role: "manager" })).toEqual({ marked: 1, leftMasterJob: 0, notes: [] });
    spy.mockRestore();
    expect((await shipmentNow(companyId, id)).actualDeparture).toBe("2026-11-10");
  });
});

describe("many master jobs as their costs are looked at together (Council Outlay 17, M1)", () => {
  it("have each its own shipments, as one asked alone; a deleted one or another company's is left out", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [one, two, gone, theirs] = [await newJob(companyId), await newJob(companyId), await newJob(companyId), await newJob(other)];
    const a = await newShipment(companyId, { masterJobId: one!.id, totalWeightTons: "2" });
    const b = await newShipment(companyId, { masterJobId: two!.id, totalWeightTons: "5" });
    await newShipment(other, { masterJobId: theirs!.id });
    await db.insert(containerTable).values({ companyId, shipmentId: b.id, containerNumber: "MSKU1234565", position: 0 });
    await db.update(masterJobTable).set({ deletedAt: new Date() }).where(eq(masterJobTable.id, gone!.id));
    const found = await masterJobService.forCosts([one!.id, two!.id, gone!.id, theirs!.id], companyId);
    expect(new Map(found.map((m) => [m.id, m.houses.map((h) => [h.shipmentId, h.freightTon, h.containers])]))).toEqual(
      new Map([[one!.id, [[a.id, 2, []]]], [two!.id, [[b.id, 5, [{ containerNumber: "MSKU1234565", freightTon: 5 }]]]]]),
    );
    for (const m of found) expect((await masterJobService.splitHouses(m.id, companyId)).houses).toMatchObject(m.houses);
  });

  it("say which shipment was Short-shipped of the box, one asked alone or many together", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const [sailed, behind] = [await newShipment(companyId, { masterJobId: job!.id }), await newShipment(companyId, { masterJobId: job!.id })];
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "WEEK 51", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", masterJobId: job!.id }).returning();
    await db.insert(coLoadingSailingShipmentTable).values([
      { companyId, sailingId: sailing!.id, shipmentId: sailed.id, loadState: "loaded" },
      { companyId, sailingId: sailing!.id, shipmentId: behind.id, loadState: "short_shipped" },
    ]);
    const alone = (await masterJobService.splitHouses(job!.id, companyId)).houses;
    const [together] = await masterJobService.forCosts([job!.id], companyId);
    for (const houses of [alone, together!.houses]) expect(new Map(houses.map((h) => [h.shipmentId, h.leftBehind]))).toEqual(new Map([[sailed.id, undefined], [behind.id, true]]));
  });
});
