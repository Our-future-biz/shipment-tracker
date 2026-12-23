import { beforeEach, describe, expect, it, vi } from "vitest";

// What we owe on master jobs, down to the statement Postgres gets (a real query builder over a stand-in connection).
const fake = vi.hoisted(() => ({ sent: [] as { sql: string; params: unknown[] }[] }));
vi.mock("../../db/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const connection = {
    query: async (query: string | { text: string }, params?: unknown[]) => {
      fake.sent.push({ sql: typeof query === "string" ? query : query.text, params: params ?? [] });
      return { rows: [], rowCount: 0, fields: [] };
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
const SUPPLIER = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const OPEN =
  '("master_job_cost"."company_id" = $1 and "master_job_cost"."deleted_at" is null and "supplier_invoice"."company_id" = $2 and "supplier_invoice"."deleted_at" is null and "supplier_invoice"."status" <> $3 and "supplier_invoice"."paid_on" is null)';

beforeEach(() => {
  fake.sent.length = 0;
});

describe("a supplier's master job lines not paid", () => {
  it("are the company's own, on the supplier's invoices neither refused nor paid", async () => {
    await repo.openOfSupplier(COMPANY, SUPPLIER);
    const { sql, params } = fake.sent[0]!;
    expect(sql).toContain(`where (${OPEN} and ("supplier_invoice"."supplier_customer_id" = $4 or "supplier_invoice"."haulier_id" = $5))`);
    expect(params).toEqual([COMPANY, COMPANY, "refused", SUPPLIER, SUPPLIER]);
  });

  it("are named by their typed vendor when the invoice is linked to no company", async () => {
    await repo.openTypedVendors(COMPANY);
    const { sql } = fake.sent[0]!;
    expect(sql).toContain(`where (${OPEN} and "supplier_invoice"."supplier_customer_id" is null and "supplier_invoice"."haulier_id" is null`);
  });
});
