import { beforeEach, describe, expect, it, vi } from "vitest";

// The writes of a master job's cost lines, down to the statements Postgres gets (a real query builder over a stand-in
// connection that answers the lines read with the ones given).
const fake = vi.hoisted(() => ({ sent: [] as { sql: string; params: unknown[] }[], lines: [] as unknown[][] }));
vi.mock("../../db/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const connection = {
    query: async (query: string | { text: string }, params?: unknown[]) => {
      const sql = typeof query === "string" ? query : query.text;
      fake.sent.push({ sql, params: params ?? [] });
      return { rows: sql.startsWith('select "id", "sort_order"') ? fake.lines : [], rowCount: 0, fields: [] };
    },
  };
  return { db: drizzle({ client: connection as never }) };
});

vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: {} }));
vi.mock("../../repositories/billingCurrencyLock.repository", () => ({ billingCurrencyLock: {} }));
vi.mock("../../repositories/sellingAmountRequest.repository", () => ({ sellingAmountRequestRepository: {} }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesLock: {} }));

import { masterJobCostRepository as repo } from "../../repositories/masterJobCost.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MASTER = "3d55a500-d6f8-4def-8e95-82e77493cabb";
const statements = (verb: string) => fake.sent.filter((s) => s.sql.startsWith(verb));

beforeEach(() => {
  fake.sent.length = 0;
  fake.lines = [["a", 0], ["b", 1], ["c", 2]];
});

describe("a line saved from a screen (decision 1)", () => {
  it("is written only while it still has what the change was judged on", async () => {
    await repo.update("a", COMPANY, MASTER, { realAmount: "1150" }, { realAmount: "1200.00", realQty: null, excludedShipmentIds: ["s1", "s3"] });
    const { sql, params } = fake.sent[0]!;
    expect(sql).toMatch(/"company_id" = \$\d+/);
    expect(sql).toMatch(/"real_amount" = \$\d+ and "master_job_cost"\."real_qty" is null and "master_job_cost"\."excluded_shipment_ids" = \$\d+\)/);
    expect(params).toEqual(expect.arrayContaining(["1150", "1200.00", '{"s1","s3"}', COMPANY, MASTER]));
  });
});

describe("a copy of a line (fault 121)", () => {
  it("goes below its line in one transaction, only the lines under it moving", async () => {
    await repo.createAfter(COMPANY, MASTER, { category: "ocean_freight" }, "a");
    expect(fake.sent[0]!.sql).toBe("begin");
    expect(fake.sent.at(-1)!.sql).toBe("commit");
    expect(statements("update").map((s) => [s.params[0], s.params.includes("b") ? "b" : "c"])).toEqual([[2, "b"], [3, "c"]]);
    expect(statements("insert")[0]!.params).toEqual(expect.arrayContaining(["ocean_freight", 1, COMPANY, MASTER]));
  });

  it("is not written, and nothing moves, when its line was deleted meanwhile", async () => {
    await expect(repo.createAfter(COMPANY, MASTER, { category: "ocean_freight" }, "gone")).resolves.toBeNull();
    expect(statements("update")).toEqual([]);
    expect(statements("insert")).toEqual([]);
  });
});

describe("the master jobs a shipment carries a share of (decision 9)", () => {
  it("are read from its live buying and selling rows, in its company", async () => {
    await expect(repo.masterJobsCarriedBy(COMPANY, "s1")).resolves.toEqual([]);
    expect(fake.sent.map((s) => s.params)).toEqual([[COMPANY, "s1"], [COMPANY, "s1"]]);
    expect(fake.sent.every((s) => s.sql.includes('"deleted_at" is null'))).toBe(true);
  });
});
