import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const basics = vi.hoisted(() => ({ shipments: vi.fn(), masters: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalShipmentBasics: basics.shipments, _internalMasterJobBasics: basics.masters } }));

import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { invoiceRepository } from "../../repositories/invoice.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { countedTwiceService } from "../../services/countedTwice.service";

// The list of shipments that may carry a master job's cost twice (Council Outlay 17, D5): its own company's live rows, for a
// manager only, and nothing is changed by reading it. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const [MASTER, S1, S2, S3, DELETED] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
const add = async (companyId: string, shipmentId: string, over: Partial<typeof c.$inferInsert>) =>
  (await db.insert(c).values({ companyId, shipmentId, category: "ocean_freight", vendor: "MSC", estCurrency: "EUR", realCurrency: "EUR", ...over }).returning())[0]!;
const part = (over: Partial<typeof c.$inferInsert> = {}) => ({ sourceMasterJobRef: `master:${MASTER}:${randomUUID()}`, estAmount: "600.00", ...over });
const read = { realAmount: "500.00", invoiceNumber: "MSC-1" };
const manager = (companyID: string, role = "manager") => ({ companyID, userID: randomUUID(), role }) as Parameters<typeof countedTwiceService.list>[0];

beforeEach(() => {
  vi.restoreAllMocks();
  basics.shipments.mockImplementation(async ({ ids }: { ids: string[] }) => ({ shipments: ids.filter((id) => id !== DELETED).map((id) => ({ id, jobNumber: id === S1 ? "CZ00000001" : "CZ00000002" })) }));
  basics.masters.mockImplementation(async ({ ids }: { ids: string[] }) => ({ masterJobs: ids.map((id) => ({ id, mczNumber: "MCZ00000042" })) }));
});

describe("the shipments that may carry a cost twice", () => {
  it("are those of the company's own live rows, with both amounts, and reading changes none", async () => {
    const company = randomUUID();
    await add(company, S1, part());
    await add(company, S1, read);
    // Not among them: Trucking's row, another charge, a deleted row, a shipment deleted since, another company's rows.
    await add(company, S2, part());
    await add(company, S2, { ...read, sourceTruckingRef: `trucking:trip:${randomUUID()}` });
    await add(company, S2, { ...read, category: "customs" });
    await add(company, S2, { ...read, deletedAt: new Date() });
    await add(company, S3, part({ deletedAt: new Date() }));
    await add(company, S3, read);
    await add(company, DELETED, part());
    await add(company, DELETED, read);
    const other = randomUUID();
    await add(other, S1, part());
    await add(other, S2, read);
    const before = await db.select().from(c).where(eq(c.companyId, company)).orderBy(c.id);
    vi.spyOn(invoiceRepository, "billedShipmentIds").mockResolvedValue(new Set([S1]));

    expect(await countedTwiceService.list(manager(company))).toEqual([
      {
        masterJobId: MASTER, mczNumber: "MCZ00000042", shipmentId: S1, jobNumber: "CZ00000001", category: "ocean_freight", billed: true,
        shares: [{ amount: "600.00", currency: "EUR", estimate: true, vendor: "MSC", invoiceNumber: "" }],
        own: [{ amount: "500.00", currency: "EUR", estimate: false, vendor: "MSC", invoiceNumber: "MSC-1" }],
      },
    ]);
    expect(await countedTwiceService.list(manager(other))).toEqual([]);
    expect(await db.select().from(c).where(eq(c.companyId, company)).orderBy(c.id)).toEqual(before);
  });

  it("are found where one of the two costs has its category as it was written before the catalogue", async () => {
    const company = randomUUID();
    await add(company, S1, part({ category: "rail_freight" }));
    await add(company, S1, { ...read, category: "Rail freight" });
    await add(company, S2, part({ category: "others" }));
    await add(company, S2, { ...read, category: "other" });
    // Another charge, in its older words.
    await add(company, S3, part({ category: "rail_freight" }));
    await add(company, S3, { ...read, category: "Road freight" });
    vi.spyOn(invoiceRepository, "billedShipmentIds").mockResolvedValue(new Set());
    expect((await countedTwiceService.list(manager(company))).map((i) => [i.shipmentId, i.category]).sort()).toEqual([[S1, "rail_freight"], [S2, "other"]].sort());
  });

  it("are gone once the master job's part has the real cost of another invoice, or the shipment's own is deleted", async () => {
    const company = randomUUID();
    const share = await add(company, S1, part());
    const own = await add(company, S1, read);
    expect(await countedTwiceService.list(manager(company))).toHaveLength(1);
    await db.update(c).set({ realAmount: "480.00", invoiceNumber: "MSC-2" }).where(eq(c.id, share.id));
    expect(await countedTwiceService.list(manager(company))).toHaveLength(0);
    // The same invoice on both counts twice as well.
    await db.update(c).set({ invoiceNumber: "MSC-1" }).where(eq(c.id, share.id));
    expect(await countedTwiceService.list(manager(company))).toHaveLength(1);
    await db.update(c).set({ deletedAt: new Date() }).where(eq(c.id, own.id));
    expect(await countedTwiceService.list(manager(company))).toHaveLength(0);
  });

  it("are shown to a manager only", async () => {
    for (const role of ["user", "warehouse", "agent"]) await expect(countedTwiceService.list(manager(randomUUID(), role))).rejects.toThrow("Only a manager");
    for (const role of ["superadmin", "admin", "manager"]) await expect(countedTwiceService.list(manager(randomUUID(), role))).resolves.toEqual([]);
  });
});
