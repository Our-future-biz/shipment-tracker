import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { supplierInvoiceKeys } from "./supplierInvoiceKeys";
import { truckingKeys } from "./truckingKeys";
import { receivableKeys } from "./useReceivables";
import { receivableToolKeys } from "./useReceivableTools";
import {
  invalidateAfterHaulierChange,
  invalidateAfterHaulierInvoiceWrite,
  invalidateAfterHaulierVatCheck,
  invalidateAfterPohodaExport,
  invalidateAfterRetentionRun,
  invalidateAfterTruckingWrite,
  invalidateGoChecklist,
  invalidateTruckingApprovals,
  SCREENING_TRUCKING_KEYS,
} from "./truckingRefresh";

/** A query client holding something under each key, to see which a write marks stale. */
function holding(keys: readonly (readonly unknown[])[]) {
  const qc = new QueryClient();
  for (const key of keys) qc.setQueryData(key, { held: true });
  const stale = (key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated ?? false;
  return { qc, stale };
}

// Every screen a Trucking write can move, under the keys its hooks read.
const SCREENS = [
  truckingKeys.managersTeam(),
  truckingKeys.managersCockpit("FTL", "late", null, null),
  truckingKeys.consignment("c1"),
  truckingKeys.trip("t1"),
  truckingKeys.planningBoard("2026-11-29", "LTL_PICKUP"),
  truckingKeys.haulierInvoice("i1"),
  truckingKeys.haulierInvoiceList({}),
  truckingKeys.report("2026-11-01", "2026-11-30"),
  truckingKeys.bell(),
  truckingKeys.goChecklist(),
  truckingKeys.haulier("h1"),
  truckingKeys.haulierList(),
  truckingKeys.pohodaExports(),
  truckingKeys.pohodaNotExported(),
  truckingKeys.settings(),
  supplierInvoiceKeys.list,
  supplierInvoiceKeys.detail("ap1"),
  ["supplier-costs", "h1"],
  ["customer", "h1"],
  ["customers", "list"],
] as const;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a consignment or trip write", () => {
  it("reads again Trucking's lists, month-end, the bell and Accounts Payable", async () => {
    const { qc, stale } = holding(SCREENS);
    await invalidateAfterTruckingWrite(qc);
    for (const key of [
      truckingKeys.consignment("c1"),
      // Trucking → Managers follows every consignment and trip.
      truckingKeys.managersCockpit("FTL", "late", null, null),
      truckingKeys.managersTeam(),
      truckingKeys.trip("t1"),
      truckingKeys.planningBoard("2026-11-29", "LTL_PICKUP"),
      truckingKeys.haulierInvoiceList({}),
      truckingKeys.report("2026-11-01", "2026-11-30"),
      truckingKeys.bell(),
      supplierInvoiceKeys.list,
      supplierInvoiceKeys.detail("ap1"),
    ]) {
      expect(stale(key), JSON.stringify(key)).toBe(true);
    }
  });
});

describe("what waits for a manager", () => {
  /** Both reads mounted, as on the Approvals tab (the page) and on every other page (the bell): how often each was asked. */
  function mounted() {
    const qc = new QueryClient();
    const asked = { page: 0, bell: 0 };
    const page = new QueryObserver(qc, { queryKey: truckingKeys.managersApprovals(), queryFn: () => ++asked.page });
    const bell = new QueryObserver(qc, { queryKey: truckingKeys.managersApprovalsBell(), queryFn: () => ++asked.bell, staleTime: 300_000 });
    const off = [page.subscribe(() => {}), bell.subscribe(() => {})];
    const bellStale = () => qc.getQueryState(truckingKeys.managersApprovalsBell())?.isInvalidated ?? false;
    return { qc, asked, bellStale, unmount: () => off.forEach((un) => un()) };
  }

  it("a write reads the Approvals tab again at once, and only leaves the bell's figure stale", async () => {
    for (const write of [invalidateAfterTruckingWrite, invalidateAfterHaulierInvoiceWrite, invalidateAfterHaulierChange, invalidateTruckingApprovals, invalidateAfterPohodaExport]) {
      const { qc, asked, bellStale, unmount } = mounted();
      await vi.advanceTimersByTimeAsync(0);
      expect(asked, write.name).toEqual({ page: 1, bell: 1 });
      await write(qc);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked, write.name).toEqual({ page: 2, bell: 1 });
      expect(bellStale(), write.name).toBe(true);
      unmount();
    }
  });

  it("the bell's figure is under no other Trucking key", () => {
    const { qc, stale } = holding([truckingKeys.managersApprovalsBell()]);
    void qc.invalidateQueries({ queryKey: truckingKeys.all });
    expect(stale(truckingKeys.managersApprovalsBell())).toBe(false);
  });
});

describe("a haulier invoice or credit note write", () => {
  it("also reads What we owe again", async () => {
    const { qc, stale } = holding(SCREENS);
    await invalidateAfterHaulierInvoiceWrite(qc);
    expect(stale(truckingKeys.haulierInvoice("i1"))).toBe(true);
    expect(stale(truckingKeys.report("2026-11-01", "2026-11-30"))).toBe(true);
    expect(stale(truckingKeys.bell())).toBe(true);
    expect(stale(supplierInvoiceKeys.list)).toBe(true);
    expect(stale(["supplier-costs", "h1"])).toBe(true);
  });

  // Review of system-29: a payment taken back (or an approval) on the invoice, then Back to the statement.
  it("leaves the bank statements stale: their money out says what Trucking has as paid", async () => {
    const { qc, stale } = holding([...SCREENS, receivableToolKeys.bankStatements, receivableToolKeys.bankStatement("s1"), receivableKeys.list("90d")]);
    await invalidateAfterHaulierInvoiceWrite(qc);
    expect(stale(receivableToolKeys.bankStatement("s1"))).toBe(true);
    expect(stale(receivableToolKeys.bankStatements)).toBe(true);
    // Nothing of the customers' receivables moved.
    expect(stale(receivableKeys.list("90d"))).toBe(false);
  });

  it("does not read an open statement again at once: it asks Trucking for every entry", async () => {
    const qc = new QueryClient();
    let reads = 0;
    const statement = new QueryObserver(qc, { queryKey: receivableToolKeys.bankStatement("s1"), queryFn: () => ++reads });
    const off = statement.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    await invalidateAfterHaulierInvoiceWrite(qc);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(1);
    expect(qc.getQueryState(receivableToolKeys.bankStatement("s1"))?.isInvalidated).toBe(true);
    off();
  });

  it("an export to Pohoda marks every Trucking list and Accounts Payable", async () => {
    const { qc, stale } = holding(SCREENS);
    await invalidateAfterPohodaExport(qc);
    expect(stale(truckingKeys.pohodaExports())).toBe(true);
    expect(stale(truckingKeys.pohodaNotExported())).toBe(true);
    expect(stale(truckingKeys.report("2026-11-01", "2026-11-30"))).toBe(true);
    expect(stale(supplierInvoiceKeys.list)).toBe(true);
  });
});

describe("the setup checklist", () => {
  it("is read again after a settings or fuel-index save, Clear now, and a haulier change", async () => {
    for (const write of [invalidateGoChecklist, invalidateAfterRetentionRun, invalidateAfterHaulierChange]) {
      const { qc, stale } = holding(SCREENS);
      await write(qc);
      expect(stale(truckingKeys.goChecklist()), write.name).toBe(true);
    }
  });

  it("a haulier change reads Managers → Hauliers and prices again, whatever its tile", async () => {
    const { qc, stale } = holding([truckingKeys.managersHauliers("papers"), truckingKeys.managersMoney("overdue")]);
    await invalidateAfterHaulierChange(qc);
    expect([stale(truckingKeys.managersHauliers("papers")), stale(truckingKeys.managersMoney("overdue"))]).toEqual([true, false]);
  });

  it("Clear now reads the bookings and trips again", async () => {
    const cleared = holding(SCREENS);
    await invalidateAfterRetentionRun(cleared.qc);
    expect(cleared.stale(truckingKeys.consignment("c1"))).toBe(true);
    expect(cleared.stale(truckingKeys.trip("t1"))).toBe(true);
  });
});

describe("the haulier's VAT register check", () => {
  it("reads again the company, the customer lists, What we owe and the haulier's invoices", async () => {
    const { qc, stale } = holding(SCREENS);
    await invalidateAfterHaulierVatCheck(qc, "h1");
    for (const key of [["customer", "h1"], ["customers", "list"], ["supplier-costs", "h1"], truckingKeys.haulierInvoice("i1"), truckingKeys.haulierList(), supplierInvoiceKeys.list]) {
      expect(stale(key), JSON.stringify(key)).toBe(true);
    }
  });
});

describe("a screening recorded", () => {
  it("reaches Trucking's hauliers, bookings, trips and haulier invoices", () => {
    const { qc, stale } = holding(SCREENS);
    for (const queryKey of SCREENING_TRUCKING_KEYS) void qc.invalidateQueries({ queryKey });
    for (const key of [truckingKeys.haulier("h1"), truckingKeys.consignment("c1"), truckingKeys.trip("t1"), truckingKeys.haulierInvoice("i1"), supplierInvoiceKeys.list]) {
      expect(stale(key), JSON.stringify(key)).toBe(true);
    }
  });
});
