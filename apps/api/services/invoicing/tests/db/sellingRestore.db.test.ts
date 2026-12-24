import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// Undo of a deleted selling line, a line sent twice, and a save over someone else's, on real rows. Each test works in
// a company and shipment of its own. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { db } from "../../db/db";
import { additionalChargeRepository } from "../../repositories/additionalCharge.repository";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { quoteCostImportRepository } from "../../repositories/quoteCostImport.repository";
import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { invoiceSellingCostTable as s } from "../../schemas/invoiceSellingCost.schema";

const job = () => ({ companyId: randomUUID(), shipmentId: randomUUID() });
const row = async (companyId: string, shipmentId: string, over: Partial<typeof s.$inferInsert> = {}) =>
  (await db.insert(s).values({ companyId, shipmentId, category: "storage", description: "Storage", qty: "1.00", amount: "1540.00", ...over }).returning())[0]!;
const live = async (shipmentId: string) => (await db.select().from(s).where(eq(s.shipmentId, shipmentId))).filter((r) => !r.deletedAt);

describe("restoreLine (faults 96-98)", () => {
  it("brings the line back with its VAT code, its warehouse charge and the time it was added", async () => {
    const { companyId, shipmentId } = job();
    const createdAt = new Date("2026-11-01T08:00:00Z");
    const line = await row(companyId, shipmentId, { vatCode: "S21", sourceWarehouseRef: `warehouse:${randomUUID()}:storage`, createdAt });
    await sellingCostRepository.writeUnlessInvoiced(line.id, companyId, shipmentId, { delete: true });
    const after = vi.fn(async () => undefined);
    await expect(sellingCostRepository.restoreLine(line.id, companyId, shipmentId, 4, after)).resolves.toMatchObject({ id: line.id, vatCode: "S21", sourceWarehouseRef: line.sourceWarehouseRef, createdAt, sortOrder: 4 });
    expect(after).toHaveBeenCalledTimes(1);
    // A live line, another shipment's and another company's are not found.
    await expect(sellingCostRepository.restoreLine(line.id, companyId, shipmentId, undefined)).resolves.toBeNull();
    await sellingCostRepository.writeUnlessInvoiced(line.id, companyId, shipmentId, { delete: true });
    await expect(sellingCostRepository.restoreLine(line.id, companyId, randomUUID(), undefined)).resolves.toBeNull();
    await expect(sellingCostRepository.restoreLine(line.id, randomUUID(), shipmentId, undefined)).resolves.toBeNull();
  });

  it("is refused once its warehouse charge was added again, or another quote's lines took its place", async () => {
    const { companyId, shipmentId } = job();
    const ref = `warehouse:${randomUUID()}:storage`;
    const gone = await row(companyId, shipmentId, { sourceWarehouseRef: ref, deletedAt: new Date() });
    await row(companyId, shipmentId, { sourceWarehouseRef: ref });
    await expect(sellingCostRepository.restoreLine(gone.id, companyId, shipmentId, undefined)).resolves.toBe("replaced");
  });

  it("is refused for the lines a second quote copy replaced, buying and selling, and not for one of the copy there is", async () => {
    const { companyId, shipmentId } = job();
    const buying = (description: string) => [{ category: "ocean_freight", description, vendor: "", estQty: "1", estAmount: "80.00", estCurrency: "EUR", supplierCustomerId: null, sourceQuoteTrucking: false }] as never;
    const selling = (description: string) => ["a", "b"].map((n) => ({ category: "ocean_freight", description: `${description} ${n}`, customer: "", qty: "1", amount: "100.00", currency: "EUR", invoice: true, sourceQuoteTrucking: false }));
    await quoteCostImportRepository.copy(companyId, shipmentId, "QCZ1", { buying: buying("first"), selling: selling("first") }, false);
    // Deleted by hand and undone while its copy is the only one: it comes back, beside its own copy's other line.
    const mine = (await live(shipmentId))[0]!;
    await sellingCostRepository.writeUnlessInvoiced(mine.id, companyId, shipmentId, { delete: true });
    await expect(sellingCostRepository.restoreLine(mine.id, companyId, shipmentId, undefined)).resolves.toMatchObject({ id: mine.id });

    const firstSelling = await live(shipmentId);
    const [firstBuying] = await invoiceCostRepository.listByShipmentId(shipmentId, companyId);
    await quoteCostImportRepository.copy(companyId, shipmentId, "QCZ2", { buying: buying("second"), selling: selling("second") }, false);
    for (const line of firstSelling) await expect(sellingCostRepository.restoreLine(line.id, companyId, shipmentId, undefined)).resolves.toBe("replaced");
    await expect(invoiceCostRepository.restoreLine(firstBuying!.id, companyId, shipmentId)).resolves.toBe("replaced");
    expect((await live(shipmentId)).map((r) => r.description).sort()).toEqual(["second a", "second b"]);
    expect((await invoiceCostRepository.listByShipmentId(shipmentId, companyId)).map((r) => r.description)).toEqual(["second"]);
  });
});

describe("restoreLine beside another quote's lines", () => {
  it("brings back a line deleted by hand on a job that holds two quotes' lines from before a copy replaced them", async () => {
    const { companyId, shipmentId } = job();
    const first = { sourceQuoteNumber: "QCZ1", createdAt: new Date("2026-11-01T08:00:00Z") };
    const [a, b] = [await row(companyId, shipmentId, first), await row(companyId, shipmentId, first)];
    await row(companyId, shipmentId, { sourceQuoteNumber: "QCZ2", createdAt: new Date("2026-11-02T08:00:00Z") });
    // The last line of its copy just as well.
    for (const line of [a, b]) await sellingCostRepository.writeUnlessInvoiced(line.id, companyId, shipmentId, { delete: true });
    for (const line of [a, b]) await expect(sellingCostRepository.restoreLine(line.id, companyId, shipmentId, undefined)).resolves.toMatchObject({ id: line.id });
    // One deleted before the second copy came would stand beside what took its place.
    const gone = await row(companyId, shipmentId, { ...first, deletedAt: new Date("2026-11-01T09:00:00Z") });
    await expect(sellingCostRepository.restoreLine(gone.id, companyId, shipmentId, undefined)).resolves.toBe("replaced");
  });
});

describe("a line sent twice (fault 293)", () => {
  it("is added once, buying and selling, and never on another shipment's id", async () => {
    const { companyId, shipmentId } = job();
    const id = randomUUID();
    await sellingCostRepository.createLine(companyId, { id, shipmentId, amount: "10" });
    await expect(sellingCostRepository.createLine(companyId, { id, shipmentId, amount: "10" })).resolves.toMatchObject({ id });
    expect(await live(shipmentId)).toHaveLength(1);
    await expect(sellingCostRepository.createLine(companyId, { id, shipmentId: randomUUID(), amount: "10" })).resolves.toBeNull();
    const cost = randomUUID();
    await invoiceCostRepository.addLine(companyId, { id: cost, shipmentId });
    await expect(invoiceCostRepository.addLine(companyId, { id: cost, shipmentId })).resolves.toMatchObject({ id: cost });
    await expect(invoiceCostRepository.addLine(randomUUID(), { id: cost, shipmentId })).resolves.toBeNull();
  });
});

describe("a save over someone else's (fault 292)", () => {
  it("writes nothing to a line that is no longer as it was read", async () => {
    const { companyId, shipmentId } = job();
    const line = await row(companyId, shipmentId);
    await expect(sellingCostRepository.writeUnlessInvoiced(line.id, companyId, shipmentId, { data: { amount: "9" } }, { asRead: (r) => r.amount === "1.00" })).resolves.toBe("changed");
    expect((await live(shipmentId))[0]!.amount).toBe("1540.00");
    const cost = (await invoiceCostRepository.addLine(companyId, { shipmentId, estAmount: "100.00", description: "THC" }))!;
    await expect(invoiceCostRepository.updateLine(cost.id, companyId, shipmentId, { estAmount: "110" }, undefined, { estAmount: "90.00" })).resolves.toBeNull();
    await expect(invoiceCostRepository.updateLine(cost.id, companyId, shipmentId, { estAmount: "110" }, undefined, { estAmount: "100", description: "THC" })).resolves.toMatchObject({ estAmount: "110.00" });
  });
});

describe("a second copy of a quote (owner's decision of 23 Dec 2026)", () => {
  it("replaces the first quote's selling lines and leaves the ones typed by hand", async () => {
    const { companyId, shipmentId } = job();
    const selling = (description: string) => [{ category: "ocean_freight", description, customer: "", qty: "1", amount: "100.00", currency: "EUR", invoice: true, sourceQuoteTrucking: false }];
    await quoteCostImportRepository.copy(companyId, shipmentId, "QCZ1", { selling: selling("first") }, false);
    await row(companyId, shipmentId, { description: "by hand" });
    await expect(quoteCostImportRepository.copy(companyId, shipmentId, "QCZ2", { selling: selling("second") }, false, undefined, false)).resolves.toMatchObject({ refused: "replaces", replaces: { quoteNumbers: ["QCZ1"], selling: 1 } });
    expect(await live(shipmentId)).toHaveLength(2);
    await quoteCostImportRepository.copy(companyId, shipmentId, "QCZ2", { selling: selling("second") }, false);
    expect((await live(shipmentId)).map((r) => r.description).sort()).toEqual(["by hand", "second"]);
  });
});

describe("an additional charge (fault 90)", () => {
  it("is not written through another shipment", async () => {
    const { companyId, shipmentId } = job();
    const charge = await additionalChargeRepository.addCharge(companyId, { shipmentId, realAmount: "100.00" });
    await expect(additionalChargeRepository.updateCharge(charge.id, companyId, randomUUID(), { realAmount: "999" })).resolves.toBeNull();
    expect((await additionalChargeRepository.listByShipmentId(shipmentId, companyId))[0]!.realAmount).toBe("100.00");
  });
});
