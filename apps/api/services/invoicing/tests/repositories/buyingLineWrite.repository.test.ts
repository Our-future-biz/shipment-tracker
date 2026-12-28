import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";

// A job's buying lines written with the approval their supplier invoice loses by it (services/supplierInvoice
// beforeLineChange) - saved, added, brought back, read off an invoice - down to the statements Postgres gets: a real
// query builder over a stand-in connection that answers a line updated with `written`, one inserted with `inserted`, a
// later copy with `replaced`, the rows of the invoice number with `earlier` and the invoice sent back with `decided`. The
// approval is taken back in the write's own transaction, after its locks: a write that writes nothing rolls it back.
// What the statements do to real rows needs a database (tests/db/supplierInvoice.db.test).
const fake = vi.hoisted(() => ({
  sent: [] as { sql: string; params: unknown[] }[],
  written: [] as unknown[][],
  inserted: [] as unknown[][],
  replaced: [] as unknown[][],
  earlier: [] as unknown[][],
  decided: [] as unknown[][],
}));
vi.mock("../../db/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const connection = {
    query: async (query: string | { text: string }, params?: unknown[]) => {
      const sql = typeof query === "string" ? query : query.text;
      fake.sent.push({ sql, params: params ?? [] });
      const rows = sql.startsWith('update "invoice_cost"')
        ? fake.written
        : sql.startsWith('insert into "invoice_cost"') && sql.includes(" returning ")
          ? fake.inserted
          : sql.startsWith('select "id" from "invoice_cost"')
            ? fake.replaced
            : sql.startsWith('select "shipment_id", "category", "real_amount"')
              ? fake.earlier
              : sql.startsWith('update "supplier_invoice"')
                ? fake.decided
                : [];
      return { rows, rowCount: rows.length, fields: [] };
    },
  };
  return { db: drizzle({ client: connection as never }) };
});
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesLock: vi.fn() }));

import { invoiceCostRepository as repo } from "../../repositories/invoiceCost.repository";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";
import { invoiceCostTable } from "../../schemas/invoiceCost.schema";
import { supplierInvoiceTable } from "../../schemas/supplierInvoice.schema";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const LINE = "9a1c6f8e-2b7d-4c1e-8f3a-5d6b7c8e9f01";
const INVOICE = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";

/** A row as the driver gives it: the table's columns in order, from the values given (null for the rest). */
const rowOf = (table: Parameters<typeof getTableColumns>[0], values: Record<string, unknown>) => Object.keys(getTableColumns(table)).map((k) => values[k] ?? null);

/** What was sent, in order: a lock by what it locks, any other statement by its first words. */
const steps = () =>
  fake.sent.map((s) => (s.sql.includes("pg_advisory_xact_lock") ? `lock ${String(s.params[0]).split(":")[0]}` : s.sql.split(" ").slice(0, 2).join(" ")));

/** The approval sent back as beforeLineChange does it, in the transaction it is handed. */
const takeBack = (tx: Parameters<typeof supplierInvoiceRepository.decide>[5]) =>
  supplierInvoiceRepository.decide(COMPANY, { id: INVOICE, status: "approved", version: 3 }, { status: "booked" }, { action: "line_changed" }, undefined, tx).then(() => undefined);

beforeEach(() => {
  fake.sent.length = 0;
  fake.written = [rowOf(invoiceCostTable, { id: LINE, companyId: COMPANY, shipmentId: SHIPMENT, realAmount: "1150.00" })];
  fake.inserted = [rowOf(invoiceCostTable, { id: LINE, companyId: COMPANY, shipmentId: SHIPMENT })];
  fake.replaced = [];
  fake.earlier = [];
  fake.decided = [rowOf(supplierInvoiceTable, { id: INVOICE, companyId: COMPANY, status: "booked", version: 4 })];
});

/** The approval's own steps, as they come in the write's transaction. */
const TAKE_BACK = ["savepoint sp1", "lock supplier-invoice", 'update "supplier_invoice"', "insert into", "release savepoint"];

describe("a buying line saved with the approval its supplier invoice loses", () => {
  it("takes the approval back first in the line's transaction, under the company's supplier-invoice lock, and commits it with the line", async () => {
    await expect(repo.updateLineAfter(LINE, COMPANY, SHIPMENT, { realAmount: "1150" }, undefined, { realAmount: "1200.00" }, takeBack)).resolves.toMatchObject({ id: LINE });
    expect(steps()).toEqual(["begin", "savepoint sp1", "lock supplier-invoice", 'update "supplier_invoice"', "insert into", "release savepoint", 'update "invoice_cost"', "commit"]);
    // The line is written only while it still has what the change was judged on.
    const update = fake.sent.find((s) => s.sql.startsWith('update "invoice_cost"'))!;
    expect(update.sql).toContain('"invoice_cost"."real_amount" IS NOT DISTINCT FROM $');
  });

  it("rolls the approval back with a line changed meanwhile, and answers null", async () => {
    fake.written = [];
    await expect(repo.updateLineAfter(LINE, COMPANY, SHIPMENT, { realAmount: "1150" }, undefined, { realAmount: "1200.00" }, takeBack)).resolves.toBeNull();
    expect(steps().slice(-2)).toEqual(['update "invoice_cost"', "rollback"]);
    expect(steps()).not.toContain("commit");
  });

  it("rolls it back when anything after it in the write fails, and passes the failure on", async () => {
    const refused = Object.assign(new Error("violates check constraint"), { code: "23514", constraint: "invoice_cost_paid_check" });
    const failing = async (tx: Parameters<typeof takeBack>[0]) => {
      await takeBack(tx);
      throw refused;
    };
    await expect(repo.updateLineAfter(LINE, COMPANY, SHIPMENT, { paidOn: "2026-11-20" }, undefined, undefined, failing)).rejects.toBe(refused);
    expect(steps().at(-1)).toBe("rollback");
    expect(steps()).not.toContain('update "invoice_cost"');
  });
});

describe("a buying line added by hand with the approval of the invoice it comes to", () => {
  it("takes it back after the shipment's billing-currency lock, before the line, and commits it with the line", async () => {
    await expect(repo.addLine(COMPANY, { shipmentId: SHIPMENT, category: "ocean_freight", invoiceNumber: "FV-1" }, takeBack)).resolves.toMatchObject({ id: LINE });
    expect(steps()).toEqual(["begin", "lock billing-currency", ...TAKE_BACK, 'insert into', "commit"]);
  });

  it("rolls it back when the line is not added: sent again for a line deleted since", async () => {
    fake.inserted = [];
    await expect(repo.addLine(COMPANY, { id: LINE, shipmentId: SHIPMENT, category: "ocean_freight" }, takeBack)).resolves.toBeNull();
    expect(steps().at(-1)).toBe("rollback");
    expect(steps()).not.toContain("commit");
  });
});

describe("a deleted buying line brought back with the approval of the invoice it comes back to", () => {
  it("takes it back after the shipment's locks, before the line, and commits it with the line", async () => {
    await expect(repo.restoreLine(LINE, COMPANY, SHIPMENT, undefined, takeBack)).resolves.toMatchObject({ id: LINE });
    const done = steps();
    expect(done.slice(0, 3)).toEqual(["begin", "lock billing-currency", "lock import-quote"]);
    expect(done.slice(3, 8)).toEqual(TAKE_BACK);
    expect(done.slice(-2)).toEqual(['update "invoice_cost"', "commit"]);
  });

  it("rolls it back when the line was replaced by a later copy, or is no longer deleted", async () => {
    fake.replaced = [[randomUUID()]];
    await expect(repo.restoreLine(LINE, COMPANY, SHIPMENT, undefined, takeBack)).resolves.toBe("replaced");
    expect(steps().at(-1)).toBe("rollback");
    expect(steps()).not.toContain('update "invoice_cost"');

    fake.sent.length = 0;
    fake.replaced = [];
    fake.written = [];
    await expect(repo.restoreLine(LINE, COMPANY, SHIPMENT, undefined, takeBack)).resolves.toBeNull();
    expect(steps().slice(-2)).toEqual(['update "invoice_cost"', "rollback"]);
  });
});

describe("an invoice's rows read line by line with the approval of the invoice they come to", () => {
  const rows = [{ shipmentId: SHIPMENT, category: "ocean_freight", description: "OCEAN FREIGHT", realAmount: "100.00", realCurrency: "EUR" }];
  const opts = (over: Partial<Parameters<typeof repo.addInvoiceRows>[3]> = {}) => ({ vendor: "MSC", fillEstimates: false, allowRepeat: false, check: async () => undefined, before: takeBack, ...over });

  it("takes it back once the locks are held, before what is checked again there and the first row, and commits it with the rows", async () => {
    const order: string[] = [];
    const check = async () => void order.push(`check after ${steps().filter((s) => s === "release savepoint").length} take-back`);
    await expect(repo.addInvoiceRows(COMPANY, "FV-1", rows, opts({ check }))).resolves.toEqual({ ontoEstimate: [false] });
    const done = steps();
    expect(done.slice(0, 3)).toEqual(["begin", "lock supplier-invoice-number", "lock billing-currency"]);
    expect(done.slice(3, 8)).toEqual(TAKE_BACK);
    expect(order).toEqual(["check after 1 take-back"]);
    expect(done.at(-1)).toBe("commit");
  });

  it("rolls it back with a repeat seen under the locks, and with a check refused there", async () => {
    fake.earlier = [[SHIPMENT, "ocean_freight", "100.00", "OCEAN FREIGHT", false]];
    await expect(repo.addInvoiceRows(COMPANY, "FV-1", rows, opts())).resolves.toBe("repeated");
    expect(steps().at(-1)).toBe("rollback");

    fake.sent.length = 0;
    fake.earlier = [];
    const refused = new Error("booked already on another job");
    await expect(repo.addInvoiceRows(COMPANY, "FV-1", rows, opts({ check: async () => Promise.reject(refused) }))).rejects.toBe(refused);
    expect(steps().at(-1)).toBe("rollback");
    expect(fake.sent.some((s) => s.sql.startsWith('insert into "invoice_cost"'))).toBe(false);
  });
});
