import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ quotes: {}, customers: { customerGet: vi.fn(async () => ({ customer: { roles: ["carrier"] } })) }, auth: { userLookup: vi.fn(async () => ({ users: [] })) }, shipments: {}, trucking: {} }));
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: vi.fn(async () => ({ jobNumber: "CZ00000001" })) }));

import { db } from "../../db/db";
import { invoicingService } from "../../services/invoicing.service";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";
import { truckingLinesRepository } from "../../repositories/truckingLines.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { supplierInvoiceTable as si } from "../../schemas/supplierInvoice.schema";

// A supplier's invoice posted onto shipments, against the invoicing database (Document Reading, DR30 fault 13): one
// invoice is not booked twice by two posts at one moment. A master job's own: masterJobInvoice.db.test.ts.
// Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const cost = async (companyId: string, shipmentId: string, over: Partial<typeof c.$inferInsert> = {}) =>
  (await db.insert(c).values({ companyId, shipmentId, category: "ocean_freight", vendor: "MSC", realCurrency: "EUR", ...over }).returning())[0]!;
const costsOf = async (companyId: string, shipmentId: string) =>
  (await db.select().from(c).where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt))).orderBy(asc(c.sortOrder), asc(c.createdAt))).map((r) => [r.realAmount, r.invoiceNumber]);

describe("one invoice posted by two people at the same moment to different shipments", () => {
  it("is booked once: the second is told it is booked already", async () => {
    for (let i = 0; i < 5; i++) {
      const [a, one, two] = [randomUUID(), randomUUID(), randomUUID()];
      const post = (shipmentId: string) =>
        invoicingService.postInvoiceLines(a, { invoiceNumber: "MSC-2", vendor: "MSC", lines: [{ shipmentId, category: "ocean_freight", amount: "150.00", currency: "EUR" }] });
      const done = await Promise.allSettled([post(one), post(two)]);
      expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect([...(await costsOf(a, one)), ...(await costsOf(a, two))]).toHaveLength(1);
    }
  });
});

// The approval of the supplier invoice a post comes to is taken back in the post's own transaction, after its locks: a
// post that fails or is refused there keeps it, and one that is written sends the invoice back to be approved.
describe("an approved invoice a post comes to", () => {
  /** MSC-2 booked on another job and approved by a manager. */
  const approved = async (a: string) => {
    const job = randomUUID();
    await cost(a, job, { realAmount: "10.00", invoiceNumber: "MSC-2" });
    await supplierInvoiceRepository.sync(a, { shipmentIds: [job] }, { source: "typed" });
    const [h] = await db.select().from(si).where(and(eq(si.companyId, a), isNull(si.deletedAt)));
    await db.update(si).set({ status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() }).where(eq(si.id, h!.id));
    return h!.id;
  };
  const statusOf = async (id: string) => (await db.select().from(si).where(eq(si.id, id)))[0]!.status;

  it("posted by its charge code: kept when the write fails, sent back once it is written", async () => {
    const a = randomUUID();
    const id = await approved(a);
    const job = randomUUID();
    const post = () => invoicingService.upsertCost(job, a, "ocean_freight", { realAmount: "50.00", realCurrency: "EUR", invoiceNumber: "MSC-2", vendor: "MSC" });
    const spy = vi.spyOn(invoiceCostRepository, "createForCompany").mockRejectedValueOnce(new Error("connection lost"));
    await expect(post()).rejects.toThrow("connection lost");
    spy.mockRestore();
    expect(await statusOf(id)).toBe("approved");
    expect(await costsOf(a, job)).toEqual([]);
    await post();
    expect(await statusOf(id)).toBe("booked");
  });

  it("read line by line: kept when Trucking's cost lands under the locks, sent back once the rows are written", async () => {
    const a = randomUUID();
    const id = await approved(a);
    const job = randomUUID();
    const post = () => invoicingService.postInvoiceLines(a, { invoiceNumber: "MSC-2", vendor: "MSC", allowRepeat: true, lines: [{ shipmentId: job, category: "ocean_freight", amount: "150.00", currency: "EUR" }] });
    // Not Trucking's when first looked at, Trucking's once the locks are held.
    const spy = vi.spyOn(truckingLinesRepository, "hasBuyingOfCategories").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(post()).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("from Trucking") });
    spy.mockRestore();
    expect(await statusOf(id)).toBe("approved");
    expect(await costsOf(a, job)).toEqual([]);
    await post();
    expect(await statusOf(id)).toBe("booked");
  });
});
