import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {} }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { masterJobService } from "../../services/masterJob.service";
import { shipmentService } from "../../services/shipment.service";

// A master job's containers and shipments against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.

const newJob = async (companyId: string) => masterJobRepository.createForCompany(companyId, { mczNumber: `MCZ${randomUUID().slice(0, 8)}` });
const newShipment = async (companyId: string, jobNumber: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) =>
  (await db.insert(shipmentTable).values({ companyId, jobNumber, ...more }).returning())[0]!;

describe("a master job's containers", () => {
  it("keep their ids over a save, and lose one shipment alone", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const [a, b] = [randomUUID(), randomUUID()];
    const box = { containerNumber: "MSKU1234565", sealNumber: " S1 ", type: "40' HC", shipmentIds: [a, b] };
    await db.transaction((tx) => masterJobContainerRepository.replaceInTurn(tx, job.id, companyId, [box]));
    const [first] = await masterJobContainerRepository.listByMasterJobId(job.id, companyId);
    await db.transaction((tx) => masterJobContainerRepository.replaceInTurn(tx, job.id, companyId, [{ ...box, id: first!.id, sealNumber: "S2" }, { ...box, id: randomUUID(), containerNumber: "TGHU7654329" }]));
    await masterJobContainerRepository.unassignShipment(job.id, companyId, a);
    const now = await masterJobContainerRepository.listByMasterJobId(job.id, companyId);
    expect(now).toMatchObject([{ id: first!.id, sealNumber: "S2", shipmentIds: [b] }, { containerNumber: "TGHU7654329", shipmentIds: [b] }]);
  });
});

describe("a container that is not the same on the shipment", () => {
  it("is told with the master job, also when its number was corrected on the shipment", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const s = await newShipment(companyId, "CZLCL00000001", { masterJobId: job.id });
    const row = { id: randomUUID(), containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", teu: "", packages: "", packageType: "", grossWeight: "", volume: "" };
    const put = (containers: (typeof row)[]) => shipmentService.update(s.id, companyId, { containers }, randomUUID());
    await db.transaction((tx) => masterJobContainerRepository.replaceInTurn(tx, job.id, companyId, [{ containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", shipmentIds: [s.id] }]));
    const differences = async () => (await masterJobService.get(job.id, companyId)).containerDifferences;
    await put([row]);
    expect(await differences()).toEqual([]);
    await put([{ ...row, containerNumber: "TGHU7654329", sealNumber: "S2" }]);
    expect(await differences()).toMatchObject([
      { containerNumber: "MSKU1234565", jobNumber: "CZLCL00000001", removed: false, changes: [{ field: "containerNumber", onShipment: "TGHU7654329" }, { field: "sealNumber", onMasterJob: "S1", onShipment: "S2" }] },
    ]);
    await put([]);
    expect(await differences()).toMatchObject([{ removed: true, changes: [] }]);
  });
});

describe("the shipments of a master job", () => {
  it("left behind are the Short-shipped ones of its own sailing", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "EVER TEST", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", masterJobId: job.id }).returning();
    const [loaded, short] = [await newShipment(companyId, "CZLCL00000001"), await newShipment(companyId, "CZLCL00000002")];
    await db.insert(coLoadingSailingShipmentTable).values([
      { companyId, sailingId: sailing!.id, shipmentId: loaded.id, loadState: "loaded" },
      { companyId, sailingId: sailing!.id, shipmentId: short.id, loadState: "short_shipped" },
    ]);
    expect(await coLoadingSailingRepository.leftBehindOf(job.id, companyId)).toEqual(new Set([short.id]));
    expect(await coLoadingSailingRepository.leftBehindOf(job.id, randomUUID())).toEqual(new Set());
  });

  it("are counted without the cancelled, and left out of a list of those not on it", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    await newShipment(companyId, "CZLCL00000001", { masterJobId: job.id });
    await newShipment(companyId, "CZLCL00000002", { masterJobId: job.id, status: "Cancelled Shipment" });
    const free = await newShipment(companyId, "CZLCL00000003");
    expect(await masterJobRepository.shipmentCounts([job.id], companyId)).toEqual(new Map([[job.id, 1]]));
    const list = await shipmentRepository.listFiltered(companyId, { limit: 50, offset: 0, sortDirection: "desc", notOnMasterJob: job.id });
    expect({ ids: list.data.map((s) => s.id), total: list.total }).toEqual({ ids: [free.id], total: 1 });
  });

  it("are listed with the closest match first", async () => {
    const companyId = randomUUID();
    const exact = await newShipment(companyId, "CZLCL00000001", { customerReference: "Hromada 001", createdAt: new Date("2026-01-01") });
    await newShipment(companyId, "CZLCL00010002", { customerReference: "Hromada 077" });
    await db.update(shipmentTable).set({ personalReference: "001" }).where(eq(shipmentTable.jobNumber, "CZLCL00010002"));
    const list = await shipmentRepository.listFiltered(companyId, { limit: 50, offset: 0, sortDirection: "desc", search: "hromada 001" });
    expect(list.total).toBe(2);
    expect(list.data[0]!.id).toBe(exact.id);
  });
});
