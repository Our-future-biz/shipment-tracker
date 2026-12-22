import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";

// Which selling rows are on a tax document billing now, and which only on a credited one, read through
// drizzle against a stand-in for the driver that records the statement. What it does to real rows needs
// a database and is not checked here.
const fake = vi.hoisted(() => ({ statements: [] as { sql: string; params: unknown[] }[], rows: [] as unknown[][] }));
vi.mock("../../db/db", () => ({
  db: drizzle(async (sql, params) => {
    fake.statements.push({ sql, params });
    return { rows: fake.rows };
  }),
}));

import { invoiceRepository } from "../../repositories/invoice.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const JOB = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";

beforeEach(() => {
  fake.statements = [];
  fake.rows = [];
});

describe("invoiceRepository.documentedSellingRows", () => {
  it("tells a row billed now from one only on a credited invoice; one invoiced again is billed", async () => {
    fake.rows = [["billed", true], ["credited", false], ["again", false], ["again", true], [null, true]];
    await expect(invoiceRepository.documentedSellingRows([JOB], COMPANY)).resolves.toEqual({ billed: new Set(["billed", "again"]), credited: new Set(["credited"]) });
    const [read] = fake.statements;
    // The caller's company on the document and on its lines, and no invoice cancelled on its issue day.
    expect(read!.sql).toContain('"invoice"."company_id" = ');
    expect(read!.sql).toContain('"invoice_line"."company_id" = ');
    expect(read!.sql).toMatch(/"invoice"\."kind" = \$\d+ or "invoice"\."status" in \(\$\d+, \$\d+\)/);
    expect(read!.params).toEqual(expect.arrayContaining([COMPANY, JOB, "credit_note", "issued", "credited"]));
    expect(read!.params).not.toContain("cancelled");
  });

  it("reads nothing for no shipments", async () => {
    await expect(invoiceRepository.documentedSellingRows([], COMPANY)).resolves.toEqual({ billed: new Set(), credited: new Set() });
    expect(fake.statements).toEqual([]);
  });
});
