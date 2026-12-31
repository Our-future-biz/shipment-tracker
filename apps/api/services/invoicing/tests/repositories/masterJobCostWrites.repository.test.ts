import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";

// The writes of a master job's cost lines, down to the statements Postgres gets (a real query builder over a stand-in
// connection that answers the lines read with the ones given, a line written with `written`, and an invoice decided
// with `decided`).
const fake = vi.hoisted(() => ({ sent: [] as { sql: string; params: unknown[] }[], lines: [] as unknown[][], written: [] as unknown[][], stored: [] as unknown[][], decided: [] as unknown[][] }));
vi.mock("../../db/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const connection = {
    query: async (query: string | { text: string }, params?: unknown[]) => {
      const sql = typeof query === "string" ? query : query.text;
      fake.sent.push({ sql, params: params ?? [] });
      const rows = sql.startsWith('select "id", "sort_order"')
        ? fake.lines
        : sql.startsWith("select coalesce(max(")
          ? [[fake.lines.length]]
          : sql.startsWith('select "id", "created_at"')
          ? fake.stored
          : /^(update|insert into) "master_job_cost".* returning /.test(sql)
          ? fake.written
          : sql.startsWith('update "supplier_invoice"')
            ? fake.decided
            : [];
      return { rows, rowCount: rows.length, fields: [] };
    },
  };
  return { db: drizzle({ client: connection as never }) };
});

vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: {} }));
vi.mock("../../repositories/billingCurrencyLock.repository", () => ({ billingCurrencyLock: {} }));
vi.mock("../../repositories/sellingAmountRequest.repository", () => ({ sellingAmountRequestRepository: {} }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesLock: {} }));

import { masterJobCostRepository as repo } from "../../repositories/masterJobCost.repository";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";
import { masterJobCostTable } from "../../schemas/masterJobCost.schema";
import { supplierInvoiceTable } from "../../schemas/supplierInvoice.schema";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MASTER = "3d55a500-d6f8-4def-8e95-82e77493cabb";
const INVOICE = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";
const statements = (verb: string) => fake.sent.filter((s) => s.sql.startsWith(verb));

/** A row as the driver gives it: the table's columns in order, from the values given (null for the rest). */
const rowOf = (table: Parameters<typeof getTableColumns>[0], values: Record<string, unknown>) => Object.keys(getTableColumns(table)).map((k) => values[k] ?? null);

/** What was sent, in order: a lock by what it locks, any other statement by its first words. */
const steps = () =>
  fake.sent.map((s) => (s.sql.includes("pg_advisory_xact_lock") ? `lock ${String(s.params[0]).split(":")[0]}` : s.sql.split(" ").slice(0, 2).join(" ")));

beforeEach(() => {
  fake.sent.length = 0;
  fake.lines = [["a", 0], ["b", 1], ["c", 2]];
  fake.written = [rowOf(masterJobCostTable, { id: "new", masterJobId: MASTER, companyId: COMPANY })];
  fake.stored = [rowOf(masterJobCostTable, { id: "a", masterJobId: MASTER, companyId: COMPANY, realAmount: "450.00" })];
  fake.decided = [rowOf(supplierInvoiceTable, { id: INVOICE, companyId: COMPANY, status: "booked", version: 4 })];
});

describe("a line saved from a screen (decision 1)", () => {
  it("is written only while it still has what the change was judged on", async () => {
    await repo.update("a", COMPANY, MASTER, { realAmount: "1150" }, { realAmount: "1200.00", realQty: null, excludedShipmentIds: ["s1", "s3"] });
    const { sql, params } = statements("update")[0]!;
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

  it("is worked out from the line as it is stored, read after the master job's lock (fault 44)", async () => {
    await repo.createAfter(COMPANY, MASTER, (line) => ({ category: "ocean_freight", realAmount: line.realAmount }), "a");
    expect(steps().slice(0, 4)).toEqual(["begin", "lock master-job-costs", 'select "id",', 'select "id",']);
    expect(statements("insert")[0]!.params).toEqual(expect.arrayContaining(["ocean_freight", "450.00", 1]));
  });

  it("is rolled back with the lines it moved when its id is there already (fault 45)", async () => {
    fake.written = [];
    await expect(repo.createAfter(COMPANY, MASTER, { id: "copy" }, "a")).resolves.toBeNull();
    expect(statements("insert")[0]!.sql).toContain('on conflict ("id") do nothing');
    expect(steps().at(-1)).toBe("rollback");
    await expect(repo.create(COMPANY, MASTER, { id: "copy" })).resolves.toBeNull();
    expect(steps().at(-1)).toBe("rollback");
  });
});

describe("a line deleted from a screen (fault 5)", () => {
  it("goes only while it still has what the screen showed, with what comes before it in the same transaction", async () => {
    const before = vi.fn(async () => undefined);
    await expect(repo.softDelete("a", COMPANY, MASTER, { realAmount: "1200.00" }, before)).resolves.toBe(true);
    expect(before).toHaveBeenCalledTimes(1);
    expect(statements("update")[0]!.sql).toMatch(/"deleted_at" = \$\d+ where .*"company_id" = \$\d+.*"real_amount" = \$\d+/);
    fake.written = [];
    await expect(repo.softDelete("a", COMPANY, MASTER, { realAmount: "1200.00" }, before)).resolves.toBe(false);
    expect(steps().at(-1)).toBe("rollback");
  });
});

// The approval of the supplier invoice a line is on, or comes to, is taken back (services/supplierInvoice
// beforeLineChange) in the line's own write: a write that is refused, or fails, keeps it.
describe("the approval a line's write takes back", () => {
  const takeBack = (tx: Parameters<typeof supplierInvoiceRepository.decide>[5]) =>
    supplierInvoiceRepository.decide(COMPANY, { id: INVOICE, status: "approved", version: 3 }, { status: "booked" }, { action: "line_changed" }, undefined, tx).then(() => undefined);

  it("is taken back in the line's transaction before the line, under the master job's costs lock and the company's supplier-invoice lock, and commits with the line", async () => {
    await expect(repo.update("a", COMPANY, MASTER, { realAmount: "1150" }, { realAmount: "1200.00" }, takeBack)).resolves.toMatchObject({ id: "new" });
    expect(steps()).toEqual(["begin", "lock master-job-costs", "savepoint sp1", "lock supplier-invoice", 'update "supplier_invoice"', 'insert into', "release savepoint", 'update "master_job_cost"', "commit"]);
  });

  it("is rolled back with a line changed meanwhile: nothing written, and the save answered as refused", async () => {
    fake.written = [];
    await expect(repo.update("a", COMPANY, MASTER, { realAmount: "1150" }, { realAmount: "1200.00" }, takeBack)).resolves.toBeNull();
    expect(steps().at(-2)).toBe('update "master_job_cost"');
    expect(steps().at(-1)).toBe("rollback");
    expect(steps()).not.toContain("commit");
  });

  it("is rolled back when anything after it in the write fails", async () => {
    const failing = async () => {
      throw new Error("connection lost");
    };
    await expect(repo.update("a", COMPANY, MASTER, { realAmount: "1150" }, {}, async (tx) => {
      await takeBack(tx);
      await failing();
    })).rejects.toThrow("connection lost");
    expect(steps().at(-1)).toBe("rollback");
    expect(statements('update "master_job_cost"')).toEqual([]);
  });

  it("for a copy, comes after the master job's lock and the read of its lines, before its first row; never for a copy of a line gone", async () => {
    await repo.createAfter(COMPANY, MASTER, { category: "ocean_freight" }, "a", takeBack);
    const done = steps();
    expect(done.slice(0, 4)).toEqual(["begin", "lock master-job-costs", 'select "id",', "savepoint sp1"]);
    expect(done.indexOf("lock supplier-invoice")).toBeLessThan(done.indexOf('update "master_job_cost"'));
    expect(done.at(-1)).toBe("commit");

    fake.sent.length = 0;
    await expect(repo.createAfter(COMPANY, MASTER, { category: "ocean_freight" }, "gone", takeBack)).resolves.toBeNull();
    expect(steps()).not.toContain("lock supplier-invoice");
    expect(steps().at(-1)).toBe("rollback");
  });

  it("for a new line, comes first in the transaction the line is added in", async () => {
    await repo.create(COMPANY, MASTER, { category: "ocean_freight" }, takeBack);
    const done = steps();
    expect(done.slice(0, 3)).toEqual(["begin", "savepoint sp1", "lock supplier-invoice"]);
    expect(done.slice(-2)).toEqual(['insert into', "commit"]);
  });
});

describe("the master jobs a shipment carries a share of (decision 9)", () => {
  it("are read from its live buying and selling rows, in its company", async () => {
    await expect(repo.masterJobsCarriedBy(COMPANY, "s1")).resolves.toEqual([]);
    expect(fake.sent.map((s) => s.params)).toEqual([[COMPANY, "s1"], [COMPANY, "s1"]]);
    expect(fake.sent.every((s) => s.sql.includes('"deleted_at" is null'))).toBe(true);
  });
});
