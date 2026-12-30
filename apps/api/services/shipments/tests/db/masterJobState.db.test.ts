import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { masterJobStateRepository } from "../../repositories/masterJobState.repository";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { containerTable } from "../../schemas/container.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { masterJobContainerTable } from "../../schemas/masterJobContainer.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// What a master job's state and marks are read from, against the shipments database: the company's own live records only,
// and the same whether the master jobs are named or the whole company is read.
describe("the reads of a master job's state", () => {
  it("answer with the live records of the company, by master job", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [a, b, foreign] = await db
      .insert(masterJobTable)
      .values([{ companyId, mczNumber: "MCZ00000001" }, { companyId, mczNumber: "MCZ00000002" }, { companyId: other, mczNumber: "MCZ00000001" }])
      .returning();
    const [one, , , theirs] = await db
      .insert(shipmentTable)
      .values([
        { companyId, masterJobId: a!.id, jobNumber: "CZ00000301", warehouseReceivedDate: "2026-12-22" },
        { companyId, masterJobId: a!.id, jobNumber: "CZ00000302", deletedAt: new Date() },
        { companyId, masterJobId: null, jobNumber: "CZ00000303" },
        { companyId: other, masterJobId: foreign!.id, jobNumber: "CZ00000304" },
        { companyId, masterJobId: b!.id, jobNumber: "CZ00000305" },
      ])
      .returning();
    await db.insert(containerTable).values([
      { companyId, shipmentId: one!.id, containerNumber: "TESU2061527" },
      { companyId, shipmentId: one!.id, containerNumber: "TESU0000001", deletedAt: new Date() },
      { companyId: other, shipmentId: theirs!.id, containerNumber: "TESU0000002" },
    ]);
    await db.insert(masterJobContainerTable).values([
      { companyId, masterJobId: a!.id, containerNumber: "TESU2061527" },
      { companyId, masterJobId: a!.id, containerNumber: "", position: 1 },
      { companyId: other, masterJobId: foreign!.id, containerNumber: "TESU0000002" },
    ]);
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", origin: "Shanghai", destination: "Hamburg", containerType: "40' HC", direction: "import", mode: "sea_lcl" } as never).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "MSC Anna", voyage: "", pol: "Shanghai", pod: "Hamburg", hub: "Prague", containerType: "40' HC", masterJobId: a!.id } as never).returning();

    for (const ids of [undefined, [a!.id, b!.id]]) {
      const houses = await masterJobStateRepository.houses(companyId, ids);
      expect(houses.map((h) => [h.masterJobId, h.jobNumber, h.warehouseReceivedDate])).toEqual([[a!.id, "CZ00000301", "2026-12-22"], [b!.id, "CZ00000305", null]]);
      expect((await masterJobStateRepository.ownContainers(companyId, ids)).map((c) => c.containerNumber)).toEqual(["TESU2061527", ""]);
      expect(await masterJobStateRepository.houseContainers(companyId, ids)).toEqual([{ masterJobId: a!.id, shipmentId: one!.id, containerNumber: "TESU2061527" }]);
      expect(await masterJobStateRepository.sailings(companyId, ids)).toEqual([{ masterJobId: a!.id, id: sailing!.id, serviceId: service!.id, name: "MSC Anna" }]);
    }
    expect((await masterJobStateRepository.houses(companyId, [b!.id])).map((h) => h.jobNumber)).toEqual(["CZ00000305"]);
    // Another company's master job named by its id gives nothing.
    expect(await masterJobStateRepository.houses(companyId, [foreign!.id])).toEqual([]);
    expect(await masterJobStateRepository.houses(companyId, [])).toEqual([]);
  });
});
