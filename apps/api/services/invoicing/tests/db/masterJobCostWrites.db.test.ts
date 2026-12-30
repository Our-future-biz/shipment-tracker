import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { masterJobCostRepository as repo } from "../../repositories/masterJobCost.repository";
import { sellingAmountRequestRepository } from "../../repositories/sellingAmountRequest.repository";
import { invoiceCostTable } from "../../schemas/invoiceCost.schema";
import { invoiceSellingCostTable } from "../../schemas/invoiceSellingCost.schema";
import { masterJobCostTable } from "../../schemas/masterJobCost.schema";

// Two people on one line of a master job's Costs Breakdown, and a line sent twice (MJ31), against the invoicing database.
// Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const linesOf = async (companyId: string, masterJobId: string) => (await repo.list(companyId, masterJobId)).map((l) => [l.description, l.realAmount, l.sortOrder]);

describe("a line of a master job's costs", () => {
  it("is added once under one id, at the end and below another line, and never under another company's", async () => {
    const [companyId, mj, id, below] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const first = await repo.create(companyId, mj, { id, description: "first" });
    expect(first!.id).toBe(id);
    expect(await repo.create(companyId, mj, { id, description: "again" })).toBeNull();
    expect((await repo.createAfter(companyId, mj, { id: below, description: "below" }, id))!.id).toBe(below);
    expect(await repo.createAfter(companyId, mj, { id: below, description: "again" }, id)).toBeNull();
    expect(await linesOf(companyId, mj)).toEqual([["first", null, 0], ["below", null, 1]]);
    expect(await repo.create(randomUUID(), mj, { id, description: "theirs" })).toBeNull();
    expect((await repo.addedLine(id, companyId, mj))?.description).toBe("first");
    expect(await repo.addedLine(id, randomUUID(), mj)).toBeNull();
  });

  it("is copied as it is stored when the copy is written, not as the page showed it", async () => {
    const [companyId, mj] = [randomUUID(), randomUUID()];
    const line = await repo.create(companyId, mj, { description: "freight", realAmount: "100.00", realCurrency: "EUR" });
    await repo.create(companyId, mj, { description: "last" });
    await repo.update(line!.id, companyId, mj, { realAmount: "250.00" });
    await repo.createAfter(companyId, mj, (l) => ({ description: `${l.description} copy`, realAmount: l.realAmount, realCurrency: l.realCurrency }), line!.id);
    expect(await linesOf(companyId, mj)).toEqual([["freight", "250.00", 0], ["freight copy", "250.00", 1], ["last", null, 2]]);
  });

  it("comes from another master job only while this one has none, its own company's alone", async () => {
    const [companyId, mj] = [randomUUID(), randomUUID()];
    await repo.create(randomUUID(), mj, { description: "theirs" });
    const copy = () => repo.createFirst(companyId, mj, [{ description: "first" }, { description: "second" }]);
    // Sent twice at once: the lines are there once.
    expect((await Promise.all([copy(), copy()])).filter(Boolean)).toHaveLength(1);
    expect(await linesOf(companyId, mj)).toEqual([["first", null, 0], ["second", null, 1]]);
    expect(await repo.createFirst(companyId, randomUUID(), [])).toEqual([]);
  });

  it("is deleted only as it was shown, its excluded shipments too, and what goes with the delete stays when it is not", async () => {
    const [companyId, mj, out] = [randomUUID(), randomUUID(), randomUUID()];
    const line = await repo.create(companyId, mj, { description: "freight", realAmount: "100.00", excludedShipmentIds: [out] });
    const beside = await repo.create(companyId, mj, { description: "beside" });
    const alsoWritten = async (tx: Parameters<NonNullable<Parameters<typeof repo.softDelete>[4]>>[0]) => void (await tx.update(masterJobCostTable).set({ vendor: "written" }).where(eq(masterJobCostTable.id, beside!.id)));
    expect(await repo.softDelete(line!.id, companyId, mj, { realAmount: "90.00", excludedShipmentIds: [out] }, alsoWritten)).toBe(false);
    expect(await repo.softDelete(line!.id, companyId, mj, { realAmount: "100.00", excludedShipmentIds: [] }, alsoWritten)).toBe(false);
    expect((await repo.get(beside!.id, companyId, mj))!.vendor).toBe("");
    expect(await repo.softDelete(line!.id, companyId, mj, { realAmount: "100.00", excludedShipmentIds: [out], invoiceNumber: "" }, alsoWritten)).toBe(true);
    expect((await repo.get(beside!.id, companyId, mj))!.vendor).toBe("written");
    expect(await linesOf(companyId, mj)).toEqual([["beside", null, 1]]);
    expect((await repo.addedLine(line!.id, companyId, mj))?.deletedAt).toBeInstanceOf(Date);
  });
});

describe("a selling amount sold on at cost", () => {
  it("is not written over one a colleague changed since it was shown", async () => {
    const [companyId, shipmentId, ref] = [randomUUID(), randomUUID(), `master:${randomUUID()}:${randomUUID()}`];
    await db.insert(invoiceCostTable).values({ companyId, shipmentId, category: "container_demurrage", realAmount: "80.00", realCurrency: "EUR", sourceMasterJobRef: ref });
    const [row] = await db.insert(invoiceSellingCostTable).values({ companyId, shipmentId, category: "container_demurrage", amount: "120.00", currency: "EUR", sourceMasterJobRef: ref }).returning();
    const change = (amount: string, was: { amount: string; currency: string }) =>
      sellingAmountRequestRepository.change(companyId, shipmentId, row!.id, { amount, reason: "", userId: randomUUID(), userEmail: "eva@example.test", jobNumber: "CZLCL00000001", was });
    const amountNow = async () => (await db.select().from(invoiceSellingCostTable).where(eq(invoiceSellingCostTable.id, row!.id)))[0]!.amount;
    expect(await change("95.00", { amount: "80.00", currency: "EUR" })).toEqual({ outcome: "changed", amount: "120.00", currency: "EUR" });
    expect(await amountNow()).toBe("120.00");
    expect(await change("95.00", { amount: "120.00", currency: "EUR" })).toMatchObject({ outcome: "saved" });
    expect(await amountNow()).toBe("95.00");
  });
});
