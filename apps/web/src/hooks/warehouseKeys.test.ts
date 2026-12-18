import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { GATE_ROW_LISTS, STOCK_RECORD_KEYS, chargesToBillKeys, gateKeys, invalidateAfterGateEvent, invalidateGateRow, managersCockpitKey, sectionKeys, waiverKeys, warehouseDueInKey, warehouseRecordKeys, warehouseTaskKeys } from "./warehouseKeys";

vi.mock("@/lib/api", () => ({ api: {} }));
import { waiversKey } from "./useWarehouseWaivers";
import { chargesToBillKey } from "./useChargesToBill";

describe("invalidateAfterGateEvent", () => {
  it("reads again everything the server builds from gate events", async () => {
    const invalidateQueries = vi.fn(async () => undefined);
    await invalidateAfterGateEvent({ invalidateQueries } as unknown as QueryClient);
    const keys = invalidateQueries.mock.calls.map((c) => (c as unknown as [{ queryKey: readonly unknown[] }])[0].queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        gateKeys.all,
        ...STOCK_RECORD_KEYS.map((k) => warehouseRecordKeys.of(k)),
        warehouseRecordKeys.of("containers"),
        sectionKeys.all,
        sectionKeys.summary(),
        warehouseTaskKeys.all,
        // A position removed or imported changes what is due in (WHC-2552, WHC-2553).
        warehouseDueInKey,
      ]),
    );
  });

  it("keeps the KPI key under the report summary, so refreshing the summary refreshes KPIs", () => {
    expect(warehouseRecordKeys.kpis("2026-10-01", "2026-10-14").slice(0, 2)).toEqual(warehouseRecordKeys.reportSummary());
  });
});

// Review of system-26: a write to one gate record (a release line, an override, a refusal, an exception,
// a survey, a re-weigh) refreshed the live list and the archived one, but not every record's list -
// read by the Gate Log's "Show older", the positions list and a position's page.
describe("invalidateGateRow", () => {
  it("marks every list holding the record's row stale, each exactly, and the managers' cockpit", async () => {
    const invalidateQueries = vi.fn(async () => undefined);
    await invalidateGateRow({ invalidateQueries } as unknown as QueryClient);
    const calls = invalidateQueries.mock.calls.map((c) => (c as unknown as [{ queryKey: readonly unknown[]; exact?: boolean }])[0]);
    expect(calls).toEqual(
      expect.arrayContaining([
        { queryKey: gateKeys.list(), exact: true },
        { queryKey: gateKeys.archived(), exact: true },
        { queryKey: gateKeys.everything(), exact: true },
        { queryKey: managersCockpitKey },
      ]),
    );
    expect(GATE_ROW_LISTS).toEqual([gateKeys.list(), gateKeys.archived(), gateKeys.everything()]);
  });

  it("keeps each month's waiver list under the key a waiver refreshes, and both job lists under a gate event's", () => {
    expect(waiversKey("2026-11").slice(0, waiverKeys.all.length)).toEqual(waiverKeys.all);
    expect(waiverKeys.all.slice(0, warehouseTaskKeys.all.length)).toEqual(warehouseTaskKeys.all);
    expect(chargesToBillKey("s1").slice(0, chargesToBillKeys.all.length)).toEqual(chargesToBillKeys.all);
  });
});
