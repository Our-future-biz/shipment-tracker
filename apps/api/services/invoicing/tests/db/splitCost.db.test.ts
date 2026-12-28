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

// A supplier's invoice split over shipments, against the invoicing database (Document Reading, DR30 fault 13): what
// each shipment has already under the charge is said, and one invoice is not booked twice by two posts at one moment.
// Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const cost = async (companyId: string, shipmentId: string, over: Partial<typeof c.$inferInsert> = {}) =>
  (await db.insert(c).values({ companyId, shipmentId, category: "ocean_freight", vendor: "MSC", realCurrency: "EUR", ...over }).returning())[0]!;
const costsOf = async (companyId: string, shipmentId: string) =>
  (await db.select().from(c).where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt))).orderBy(asc(c.sortOrder), asc(c.createdAt))).map((r) => [r.realAmount, r.invoiceNumber]);
const split = (companyId: string, shipmentIds: string[], over: Partial<Parameters<typeof invoicingService.splitCost>[1]> = {}) =>
  invoicingService.splitCost(companyId, { category: "ocean_freight", total: "150.00", currency: "EUR", invoiceNumber: "MSC-2", vendor: "MSC", lines: shipmentIds.map((shipmentId) => ({ shipmentId, weight: 1 })), ...over });

describe("what a shipment has already under the charge", () => {
  it("is said wherever it came from: read line by line, a master job's share, a second line", async () => {
    const [a, read, share, second] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await cost(a, read, { realAmount: "260.00", invoiceNumber: "MSC-1", postedFromLines: true });
    await cost(a, share, { realAmount: "70.00", sourceMasterJobRef: `mj:${randomUUID()}` });
    await cost(a, second, { estAmount: "90.00", sortOrder: 0 });
    await cost(a, second, { realAmount: "95.00", invoiceNumber: "MSC-0", sortOrder: 1 });
    const lines = await split(a, [read, share, second], { dryRun: true });
    expect(lines.map((l) => l.existing)).toEqual([null, null, null]);
    expect(lines.map((l) => l.others.map((o) => [Number(o.realAmount), o.invoiceNumber]))).toEqual([[[260, "MSC-1"]], [[70, ""]], [[95, "MSC-0"]]]);
  });

  it("is the line this invoice is on already, so its cost is never changed without Replace", async () => {
    const [a, job] = [randomUUID(), randomUUID()];
    await cost(a, job, { estAmount: "90.00", sortOrder: 0 });
    await cost(a, job, { realAmount: "95.00", invoiceNumber: "MSC-2", sortOrder: 1 });
    const [line] = await split(a, [job]);
    expect(line).toMatchObject({ existing: { invoiceNumber: "MSC-2" }, written: false, others: [] });
    expect((await costsOf(a, job)).map(([amount]) => Number(amount ?? 0))).toEqual([0, 95]);
    await split(a, [job], { overwriteShipmentIds: [job] });
    expect((await costsOf(a, job)).map(([amount]) => Number(amount ?? 0))).toEqual([0, 150]);
  });
});

describe("a second, different invoice for the charge", () => {
  it("comes as a new line beside the first, takes nothing from the estimate, and is not added again", async () => {
    const [a, job, free] = [randomUUID(), randomUUID(), randomUUID()];
    await cost(a, job, { estAmount: "90.00", estQty: "1", estCurrency: "EUR", realAmount: "95.00", invoiceNumber: "MSC-1" });
    const lines = await split(a, [job, free]);
    expect(lines.map((l) => [l.written, l.beside])).toEqual([[true, true], [true, false]]);
    const rows = await db.select().from(c).where(eq(c.shipmentId, job)).orderBy(asc(c.sortOrder), asc(c.createdAt));
    expect(rows.map((r) => [Number(r.estAmount ?? 0), Number(r.realAmount), r.invoiceNumber])).toEqual([[90, 95, "MSC-1"], [0, 75, "MSC-2"]]);
    // Posted again, it finds its own line and keeps it.
    expect((await split(a, [job, free])).map((l) => [l.written, l.beside, l.existing?.invoiceNumber])).toEqual([[false, false, "MSC-2"], [false, false, "MSC-2"]]);
    expect(await costsOf(a, job)).toHaveLength(2);
  });

  it("of another supplier with the same number is another invoice, and Replace is only where asked", async () => {
    const [a, job, free, msc, maersk] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await cost(a, job, { realAmount: "95.00", invoiceNumber: "MSC-2", supplierCustomerId: msc });
    const lines = await split(a, [job, free], { supplierCustomerId: maersk, vendor: "Maersk" });
    expect(lines.map((l) => [l.written, l.beside])).toEqual([[true, true], [true, false]]);
    expect((await costsOf(a, job)).map(([amount]) => Number(amount))).toEqual([95, 75]);
    // Posted again, each finds the line of its own supplier.
    expect((await split(a, [job, free], { supplierCustomerId: maersk, vendor: "Maersk", dryRun: true })).map((l) => [l.beside, Number(l.existing?.realAmount)])).toEqual([[false, 75], [false, 75]]);
  });

  it("split again over one job more is refused while its own parts stay, unless allowed or they are replaced", async () => {
    const [a, one, two, three] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await split(a, [one, two]);
    await expect(split(a, [one, two, three])).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("booked already on one of these jobs") });
    expect(await costsOf(a, three)).toEqual([]);
    await split(a, [one, two, three], { overwriteShipmentIds: [one, two] });
    for (const job of [one, two, three]) expect((await costsOf(a, job)).map(([amount]) => Number(amount))).toEqual([50]);
  });

  it("is said with what the job bears, not the price of one unit", async () => {
    const [a, job] = [randomUUID(), randomUUID()];
    await cost(a, job, { realAmount: "100.00", realQty: "3", invoiceNumber: "MSC-1" });
    expect((await split(a, [job], { dryRun: true }))[0]!.existing!.realAmount).toBe("300.00");
  });

  it("replaces the first when that is asked", async () => {
    const [a, job] = [randomUUID(), randomUUID()];
    await cost(a, job, { realAmount: "95.00", invoiceNumber: "MSC-1" });
    await split(a, [job], { overwriteShipmentIds: [job] });
    expect((await costsOf(a, job)).map(([amount, number]) => [Number(amount), number])).toEqual([[150, "MSC-2"]]);
  });
});

describe("one invoice posted by two people at the same moment to different shipments", () => {
  it("is booked once, split or read line by line: the second is told it is booked already", async () => {
    for (let i = 0; i < 5; i++) {
      const [a, one, two] = [randomUUID(), randomUUID(), randomUUID()];
      const post = (shipmentId: string) =>
        i % 2 ? split(a, [shipmentId]) : invoicingService.postInvoiceLines(a, { invoiceNumber: "MSC-2", vendor: "MSC", lines: [{ shipmentId, category: "ocean_freight", amount: "150.00", currency: "EUR" }] });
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
  /** The next write of a line fails once, after the one before it went through. */
  const failingSecondWrite = () => {
    const create = invoiceCostRepository.createForCompany.bind(invoiceCostRepository);
    return vi.spyOn(invoiceCostRepository, "createForCompany").mockImplementationOnce(create).mockRejectedValueOnce(new Error("connection lost"));
  };

  it("split over two jobs: kept when the second part fails, sent back once both are written", async () => {
    const a = randomUUID();
    const id = await approved(a);
    const [one, two] = [randomUUID(), randomUUID()];
    const spy = failingSecondWrite();
    await expect(split(a, [one, two], { allowRepeat: true })).rejects.toThrow("connection lost");
    spy.mockRestore();
    expect(await statusOf(id)).toBe("approved");
    expect([...(await costsOf(a, one)), ...(await costsOf(a, two))]).toEqual([]);
    await split(a, [one, two], { allowRepeat: true });
    expect(await statusOf(id)).toBe("booked");
  });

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
