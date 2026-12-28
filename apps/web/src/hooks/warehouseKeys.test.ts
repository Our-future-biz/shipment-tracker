import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { GATE_ROW_LISTS, STOCK_RECORD_KEYS, afterSealToMasterJob, chargesToBillKeys, gateKeys, invalidateAfterGateEvent, invalidateGateRow, managersCockpitKey, sectionKeys, waiverKeys, warehouseDueInKey, warehouseRecordKeys, warehouseTaskKeys } from "./warehouseKeys";

vi.mock("@/lib/api", () => ({ api: {} }));
import { waiversKey } from "./useWarehouseWaivers";
import { chargesToBillKey } from "./useChargesToBill";
import { sailingKey } from "./useCoLoadingServices";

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

// Review of system-30: a seal the warehouse wrote onto a master job (a closed box's seal changed, the seal sent back)
// left the master job as it was read before, with the old seal on its container line - and its houses too, which the
// server writes the seal onto through the master job: a house's Container Details save was then refused as changed
// meanwhile.
describe("after the warehouse writes a seal onto a master job", () => {
  it("marks the master jobs, the shipments, where the houses stand and the sailings old without reading them at once", async () => {
    const qc = new QueryClient();
    const read = vi.fn(async () => ({ id: "m1" }));
    const marked = [["master-jobs", "one", "m1"], ["master-jobs"], ["shipments"], ["shipments", "one", "h1"], ["master-job-tracking", "m1"], sailingKey("s1", "master-job")];
    for (const key of marked) qc.setQueryData(key, { held: true });
    qc.setQueryData(["customers"], { data: [] });
    // Those on a screen: still not read now.
    const offs = [["master-jobs", "one", "m1"], ["shipments", "one", "h1"]].map((queryKey) => new QueryObserver(qc, { queryKey, queryFn: read, staleTime: Infinity }).subscribe(() => undefined));

    await afterSealToMasterJob(qc);

    for (const key of marked) expect(qc.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    expect(qc.getQueryState(["customers"])?.isInvalidated).toBe(false);
    expect(read).not.toHaveBeenCalled();
    for (const off of offs) off();
  });
});
