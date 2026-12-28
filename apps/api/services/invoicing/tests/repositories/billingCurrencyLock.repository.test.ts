import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

// The billing-currency lock (repositories/billingCurrencyLock): a currency following a new customer looks and moves
// in one transaction holding it alone, and every write that puts something on a shipment's billing takes it shared,
// in its own transaction, before it writes. Run against a stand-in for the database that records, in order, the
// locks taken (as Postgres gets them) and the tables written; every read finds nothing. That the lock makes them
// wait for each other needs a database (tests/db/billingCurrencyLock.db.test).
const fake = vi.hoisted(() => {
  const state = { steps: [] as ({ lock: unknown; inTx: boolean } | { write: string; table: unknown } | { did: string })[] };
  // Any chain of a query being built: each call answers the chain, and awaited it answers `rows`.
  const chain = (rows: () => unknown[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, prop) => (prop === "then" ? (done: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(rows()).then(done, fail) : () => chain(rows)),
      apply: () => chain(rows),
    });
  const on = (inTx: boolean) => ({
    execute: async (lock: unknown) => {
      state.steps.push({ lock, inTx });
      return { rows: [] };
    },
    select: () => chain(() => []),
    selectDistinct: () => chain(() => []),
    insert: (table: unknown) => {
      state.steps.push({ write: "insert", table });
      return chain(() => [{ id: "new", shipmentId: "s1" }]);
    },
    update: (table: unknown) => {
      state.steps.push({ write: "update", table });
      return chain(() => []);
    },
  });
  const tx = on(true);
  const db = {
    ...on(false),
    transaction: async (work: (t: typeof tx) => Promise<unknown>) => {
      state.steps.push({ did: "begin" });
      try {
        const done = await work(tx);
        state.steps.push({ did: "commit" });
        return done;
      } catch (err) {
        state.steps.push({ did: "rollback" });
        throw err;
      }
    },
  };
  return { state, db, tx };
});

vi.mock("../../db/db", () => ({ db: fake.db }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));

import { additionalChargeRepository } from "../../repositories/additionalCharge.repository";
import { billingCurrencyLock } from "../../repositories/billingCurrencyLock.repository";
import { billingSettingsRepository } from "../../repositories/billingSettings.repository";
import { customsInvoiceLineRepository } from "../../repositories/customsInvoice.repository";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { masterJobCostRepository } from "../../repositories/masterJobCost.repository";
import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { truckingLinesRepository } from "../../repositories/truckingLines.repository";

const C = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const S = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const S2 = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";

const dialect = new PgDialect();
const SHARED = "select pg_advisory_xact_lock_shared(hashtext($1))";
const EXCLUSIVE = "select pg_advisory_xact_lock(hashtext($1))";
const shared = (shipmentId = S) => `shared billing-currency:${C}:${shipmentId}`;

/** What was done, in order: "begin", "shared billing-currency:…", "lock trucking-lines:…", "insert invoice_cost", "commit"… */
const steps = () =>
  fake.state.steps.map((step) => {
    if ("did" in step) return step.did;
    if ("write" in step) return `${step.write} ${getTableName(step.table as Table)}`;
    const { sql, params } = dialect.sqlToQuery(step.lock as SQL);
    const what = sql === SHARED ? "shared" : sql === EXCLUSIVE ? "lock" : sql;
    return `${step.inTx ? "" : "outside the transaction: "}${what} ${String(params[0])}`;
  });

beforeEach(() => {
  fake.state.steps = [];
});

describe("the lock", () => {
  it("is one per company and shipment, shared or exclusive, to the end of the transaction", async () => {
    await billingCurrencyLock(fake.tx as never, C, S, "shared");
    await billingCurrencyLock(fake.tx as never, C, S, "exclusive");
    expect(steps()).toEqual([shared(), `lock billing-currency:${C}:${S}`]);
  });

  it("is held alone for the move: taken first in its transaction, and the work runs in that same transaction", async () => {
    const work = vi.fn(async (tx: unknown) => {
      fake.state.steps.push({ did: tx === fake.tx ? "look and move in the transaction" : "look and move outside it" });
      return "moved";
    });
    await expect(billingSettingsRepository.withCurrencyLocked(C, S, work)).resolves.toBe("moved");
    expect(steps()).toEqual(["begin", `lock billing-currency:${C}:${S}`, "look and move in the transaction", "commit"]);
  });
});

// Every write that puts a line, a charge or an invoice on a shipment's billing (services/billingStart billingInUse).
// An invoice's issue and the copy of a quote's costs are checked in their own tests (invoiceIssueReplay, quoteCostImport).
describe("a write onto the billing takes it shared, in its own transaction, before it writes", () => {
  it("a buying line added by hand, and one brought back", async () => {
    await invoiceCostRepository.addLine(C, { shipmentId: S, category: "ocean_freight" });
    // The stand-in finds no deleted line to bring back: nothing is, and its transaction is rolled back.
    await invoiceCostRepository.restoreLine("row", C, S);
    expect(steps()).toEqual(["begin", shared(), "insert invoice_cost", "commit", "begin", shared(), `lock import-quote:${S}`, "update invoice_cost", "rollback"]);
  });

  it("another shipment's estimates copied, before the shipment's trucking-lines lock", async () => {
    await invoiceCostRepository.addCopiedEstimates(C, S, [{ category: "ocean_freight" } as never]);
    expect(steps()).toEqual(["begin", shared(), `lock trucking-lines:${S}`, "insert invoice_cost", "commit"]);
  });

  it("a supplier's invoice read line by line, on each of its shipments", async () => {
    const row = (shipmentId: string) => ({ shipmentId, category: "ocean_freight", description: "", realAmount: "10.00", realCurrency: "EUR" });
    await invoiceCostRepository.addInvoiceRows(C, "AS1", [row(S2), row(S)], { vendor: "MSC", fillEstimates: false, allowRepeat: true, check: async () => undefined });
    expect(steps()).toEqual(["begin", `lock supplier-invoice-number:${C}:AS1`, shared(S), shared(S2), `lock trucking-lines:${S}`, `lock trucking-lines:${S2}`, "insert invoice_cost", "commit"]);
  });

  it("a selling line, and a warehouse charge accepted onto Selling", async () => {
    await sellingCostRepository.createLine(C, { shipmentId: S, category: "road_freight" });
    await sellingCostRepository.createWarehouseLine(C, { shipmentId: S, category: "storage", sourceWarehouseRef: "w1" });
    const line = ["begin", shared(), `lock trucking-lines:${S}`, "insert invoice_selling_cost", "commit"];
    expect(steps()).toEqual([...line, ...line]);
  });

  it("an additional charge and a customs line", async () => {
    await additionalChargeRepository.addCharge(C, { shipmentId: S });
    await customsInvoiceLineRepository.addLine(C, { shipmentId: S });
    expect(steps()).toEqual(["begin", shared(), "insert invoice_additional_charge", "commit", "begin", shared(), "insert customs_invoice_line", "commit"]);
  });

  it("a cost posted by its charge code: held around the work, whose own insert then asks for none", async () => {
    await truckingLinesRepository.withShipmentLock(C, S, async () => {
      fake.state.steps.push({ did: "work" });
    });
    expect(steps()).toEqual(["begin", shared(), `lock trucking-lines:${S}`, "work", "commit"]);
  });

  it("a split over shipments: every shipment's, in one order, before the work", async () => {
    await truckingLinesRepository.withShipmentLock(C, [S2, S, S2], async () => {
      fake.state.steps.push({ did: "work" });
    });
    const [first, second] = [S, S2].sort() as [string, string];
    expect(steps()).toEqual(["begin", shared(first), shared(second), `lock trucking-lines:${first}`, `lock trucking-lines:${second}`, "work", "commit"]);
  });

  it("a Trucking push, before the trucking-lines lock", async () => {
    await truckingLinesRepository.replace(C, S, "trucking:trip:t1", [{ category: "road_freight", estAmount: "100.00" } as never], []);
    expect(steps().slice(0, 3)).toEqual(["begin", shared(), `lock trucking-lines:${S}`]);
    expect(steps()).toContain("insert invoice_cost");
    expect(steps().indexOf("insert invoice_cost")).toBeGreaterThan(2);
  });

  it("a master job's split, on every shipment it writes to, before anything is written", async () => {
    const share = (shipmentId: string) => ({ shipmentId, sourceMasterJobRef: `master:m1:${shipmentId}`, category: "ocean_freight", realAmount: "50.00", realCurrency: "EUR", lineSort: 0 });
    await masterJobCostRepository.replaceSplitRows(C, "m1", async () => ({ shipmentIds: [S2, S], rows: async () => [share(S2), share(S)] as never }));
    const taken = steps();
    const firstWrite = taken.findIndex((step) => step.startsWith("insert") || step.startsWith("update"));
    expect(taken.slice(0, firstWrite)).toEqual(["begin", "lock master-job-costs:m1", shared(S), shared(S2), `lock trucking-lines:${S}`, `lock trucking-lines:${S2}`, `lock supplier-invoice:${C}`]);
    // No lock is asked for once a row is written (the one lock order).
    expect(taken.slice(firstWrite).filter((step) => / /.test(step) && step.includes("lock"))).toEqual([]);
    expect(taken).toContain("insert invoice_cost");
  });
});
