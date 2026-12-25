import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHouseKindsRepository } from "../../repositories/masterJobHouseKinds.repository";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// The master jobs list against the shipments database (MJ30-0283). Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.
describe("the master jobs list", () => {
  it("reads every live master job of the company, past the first thousand, the newest first", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const start = Date.parse("2026-01-01T00:00:00Z");
    await db.insert(masterJobTable).values(
      Array.from({ length: 1003 }, (_, i) => ({ companyId, mczNumber: `MCZ${String(i + 1).padStart(8, "0")}`, createdAt: new Date(start + i * 1000) })),
    );
    await db.insert(masterJobTable).values([
      { companyId, mczNumber: "MCZ00002000", deletedAt: new Date() },
      { companyId: other, mczNumber: "MCZ00002001" },
    ]);
    const rows = await masterJobRepository.listAll(companyId);
    expect(rows).toHaveLength(1003);
    expect(rows[0]!.mczNumber).toBe("MCZ00001003");
    expect(rows.at(-1)!.mczNumber).toBe("MCZ00000001");
  });

  it("counts the live shipments of each master job by their kind, the company's own only", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [mj] = await db.insert(masterJobTable).values({ companyId, mczNumber: "MCZ00000001" }).returning();
    const house = { companyId, masterJobId: mj!.id, loadType: "Consolidation", freightMode: "Sea Freight", status: "Booked" };
    await db.insert(shipmentTable).values([
      { ...house, jobNumber: "CZ00000301" },
      { ...house, jobNumber: "CZ00000302" },
      { ...house, jobNumber: "CZ00000303", status: "Arrived" },
      { ...house, jobNumber: "CZ00000304", deletedAt: new Date() },
      { ...house, jobNumber: "CZ00000305", companyId: other },
      { ...house, jobNumber: "CZ00000306", masterJobId: null },
    ]);
    const kinds = (await masterJobHouseKindsRepository.ofCompany(companyId)).get(mj!.id)!;
    expect(kinds.map((k) => [k.status, k.shipments]).sort()).toEqual([["Arrived", 1], ["Booked", 2]]);
  });
});
