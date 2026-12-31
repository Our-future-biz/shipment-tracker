import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { interfaces } from "@/lib/api/client";
import { afterInvoicesIn, afterMark, invalidateCoLoadingScreening, afterSailingLogWrite, afterSailingNotices, afterSailingRemoved, afterShipmentSailingWrite, afterStageRefused, CO_LOADING_KEY, invalidateAfterSailingLinks, refreshFailed, rereadPortal, sailingKey, shipmentSailingKind } from "./useCoLoadingServices";
import { afterCustomerNotice } from "./useShipmentTracking";
import { invalidateAfterMasterJobLink } from "./useShipments";

/** A query client holding something under each key, to see which a write marks stale. */
function holding(keys: readonly (readonly unknown[])[]) {
  const qc = new QueryClient();
  for (const key of keys) qc.setQueryData(key, { held: true });
  const stale = (key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated ?? false;
  return { qc, stale };
}

// Every view of sailing s1 the sailing's page and tabs read.
const VIEWS = ["utilization", "earnings", "removed", "shipment-facts", "box-cost-changes", "log", "notices", "master-job"] as const;

describe("a refresh that failed", () => {
  it("is said only with something read before still shown, and not while it is read again", () => {
    expect(refreshFailed({ isRefetchError: true, isFetching: false })).toBe(true);
    expect(refreshFailed({ isRefetchError: true, isFetching: true })).toBe(false);
    expect(refreshFailed({ isRefetchError: false, isFetching: false })).toBe(false);
  });
});

describe("what is read of a sailing (Council Outlay 14)", () => {
  it("is all under the sailing's own key, so reading the sailing again reads every view of it", () => {
    for (const view of VIEWS) expect(sailingKey("s1", view).slice(0, 3)).toEqual(sailingKey("s1"));
    expect(sailingKey("s1")).toEqual([...CO_LOADING_KEY, "sailing", "s1"]);
  });

  it("linking or taking off shipments reads again the Master Job card, the history and the customers to tell - not only the fill", () => {
    const { qc, stale } = holding([...VIEWS.map((v) => sailingKey("s1", v)), sailingKey("s2", "master-job"), [...CO_LOADING_KEY, "sailings", "svc"], ["shipments", "list"], ["master-jobs", "list"], ["master-job-tracking", "m1"]]);
    void invalidateAfterSailingLinks(qc, "s1");
    for (const view of VIEWS) expect(stale(sailingKey("s1", view)), view).toBe(true);
    expect(stale([...CO_LOADING_KEY, "sailings", "svc"])).toBe(true);
    expect(stale(["shipments", "list"])).toBe(true);
    expect(stale(["master-jobs", "list"])).toBe(true);
    expect(stale(["master-job-tracking", "m1"])).toBe(true);
    // Another sailing's views are not this sailing's.
    expect(stale(sailingKey("s2", "master-job"))).toBe(false);
  });

  it("a sailing removed is dropped with every view of it, and the lists are read again (LP30-2622)", () => {
    const { qc, stale } = holding([sailingKey("s1"), sailingKey("s1", "utilization"), sailingKey("s2"), [...CO_LOADING_KEY, "board"]]);
    void afterSailingRemoved(qc, "s1");
    expect(qc.getQueryData(sailingKey("s1"))).toBeUndefined();
    expect(qc.getQueryData(sailingKey("s1", "utilization"))).toBeUndefined();
    expect(qc.getQueryData(sailingKey("s2"))).toBeDefined();
    expect(stale([...CO_LOADING_KEY, "board"])).toBe(true);
  });

  it("a tick or a note keeps the log as saved, and reads again the Earnings record of changes that words them", () => {
    const { qc, stale } = holding([sailingKey("s1", "box-cost-changes"), sailingKey("s1", "earnings")]);
    const log = { checklist: [], note: "Seal checked" } as unknown as interfaces.SailingLog;
    void afterSailingLogWrite(qc, "s1", log);
    expect(qc.getQueryData(sailingKey("s1", "log"))).toBe(log);
    expect(stale(sailingKey("s1", "box-cost-changes"))).toBe(true);
    expect(stale(sailingKey("s1", "earnings"))).toBe(false);
  });

  it("a sailed or rolled notice told from a shipment's page reads again every sailing's customers to tell, and their count on each sailing's header and the board", () => {
    const board = [...CO_LOADING_KEY, "board"];
    const keys = [sailingKey("s1", "notices"), sailingKey("s2", "notices"), sailingKey("s1"), sailingKey("s2"), sailingKey("s1", "log"), board, [...board, "profits"], ["customer-notes", "c1"]];
    for (const kind of ["sailed", "rolled"]) {
      const { qc, stale } = holding(keys);
      afterCustomerNotice(qc, kind);
      expect(stale(sailingKey("s1", "notices"))).toBe(true);
      expect(stale(sailingKey("s2", "notices"))).toBe(true);
      expect(stale(sailingKey("s1"))).toBe(true);
      expect(stale(sailingKey("s2"))).toBe(true);
      expect(stale(board)).toBe(true);
      expect(stale(sailingKey("s1", "log"))).toBe(false);
      expect(stale([...board, "profits"])).toBe(false);
      expect(stale(["customer-notes", "c1"])).toBe(true);
    }
    const { qc, stale } = holding(keys);
    afterCustomerNotice(qc, "eta_change");
    expect(stale(sailingKey("s1", "notices"))).toBe(false);
    expect(stale(sailingKey("s1"))).toBe(false);
    expect(stale(board)).toBe(false);
    expect(stale(["customer-notes", "c1"])).toBe(true);
  });

  it("a shipment linked to a master job or off one reads again the sailings' Master Job cards", () => {
    const { qc, stale } = holding([sailingKey("s1", "master-job"), [...CO_LOADING_KEY, "board"]]);
    void invalidateAfterMasterJobLink(qc);
    expect(stale(sailingKey("s1", "master-job"))).toBe(true);
    expect(stale([...CO_LOADING_KEY, "board"])).toBe(false);
  });

  it("a stage change refused reads again the box, its marks and Departed's preview, so the next try sees the count as it is (Review R1-m3)", () => {
    const preview = [...sailingKey("s1", "departure"), { actualDeparture: "2026-11-25" }];
    const { qc, stale } = holding([sailingKey("s1", "utilization"), sailingKey("s1", "departure"), preview, sailingKey("s2", "utilization")]);
    void afterStageRefused(qc, "s1");
    expect(stale(sailingKey("s1", "utilization"))).toBe(true);
    expect(stale(sailingKey("s1", "departure"))).toBe(true);
    expect(stale(preview)).toBe(true);
    expect(stale(sailingKey("s2", "utilization"))).toBe(false);
  });

  it("a mark reads again the sailing, and the shipments and the Master Jobs it may write onto - Booked too: it may take Short-shipped back", () => {
    const keys = [sailingKey("s1", "utilization"), sailingKey("s1", "notices"), ["shipments", "list"], ["master-jobs", "list"], ["master-job-tracking", "m1"]];
    const { qc, stale } = holding(keys);
    void afterMark(qc);
    for (const key of keys) expect(stale(key), key.join("/")).toBe(true);
  });

  it("a link, a move or a removal from a shipment's page reads again Co-Loading, the shipments and the Master Jobs it may take the shipment off", () => {
    const keys = [sailingKey("s1", "utilization"), sailingKey("s2", "master-job"), [...CO_LOADING_KEY, "board"], ["shipments", "list"], ["master-jobs", "list"], ["master-job-tracking", "m1"]];
    const { qc, stale } = holding(keys);
    void afterShipmentSailingWrite(qc);
    for (const key of keys) expect(stale(key), key.join("/")).toBe(true);
  });

  it("customer notices recorded on a sailing keep its list as saved, and read again the shipments' Tracking, the customers' Communication log, and the count of customers not told on the sailing's header and the board", () => {
    const board = [...CO_LOADING_KEY, "board"];
    const { qc, stale } = holding([["shipment-tracking", "x1"], ["customer-notes", "c1"], sailingKey("s1"), sailingKey("s2"), sailingKey("s2", "notices"), board, sailingKey("s1", "log"), sailingKey("s2", "log")]);
    const notices = { sailed: [], rolled: [] } as unknown as interfaces.SailingCustomerNotices;
    void afterSailingNotices(qc, "s1", notices);
    expect(qc.getQueryData(sailingKey("s1", "notices"))).toBe(notices);
    expect(stale(["shipment-tracking", "x1"])).toBe(true);
    expect(stale(["customer-notes", "c1"])).toBe(true);
    expect(stale(sailingKey("s1"))).toBe(true);
    expect(stale(board)).toBe(true);
    // A shipment rolled twice is on two sailings' lists: told on one, it is told on both (system-31 no. 199).
    expect(stale(sailingKey("s2"))).toBe(true);
    expect(stale(sailingKey("s2", "notices"))).toBe(true);
    expect(stale(sailingKey("s1", "notices"))).toBe(false);
    expect(stale(sailingKey("s1", "log"))).toBe(false);
    expect(stale(sailingKey("s2", "log"))).toBe(false);
  });

  it("\"All invoices are in\" reads again every month's accrual list and every view of the sailing, not another sailing's", () => {
    const { qc, stale } = holding([[...CO_LOADING_KEY, "accruals", "2026-10"], [...CO_LOADING_KEY, "accruals", "2026-11"], sailingKey("s1", "earnings"), sailingKey("s2", "earnings")]);
    void afterInvoicesIn(qc, "s1");
    expect(stale([...CO_LOADING_KEY, "accruals", "2026-10"])).toBe(true);
    expect(stale([...CO_LOADING_KEY, "accruals", "2026-11"])).toBe(true);
    expect(stale(sailingKey("s1", "earnings"))).toBe(true);
    expect(stale(sailingKey("s2", "earnings"))).toBe(false);
  });

  it("a screening recorded reads again Co-Loading's marks and the shipments Link shipments offers, whose rows carry it (Test Council S2-Q2)", () => {
    const picker = ["shipments", "sailing-picker", "ISHA", ""];
    const { qc, stale } = holding([[...CO_LOADING_KEY, "board"], [...CO_LOADING_KEY, "of-shipment", "x1", "ISHA||"], sailingKey("s1", "screening"), picker, ["shipments", "list"]]);
    void invalidateCoLoadingScreening(qc);
    expect(stale([...CO_LOADING_KEY, "board"])).toBe(true);
    expect(stale([...CO_LOADING_KEY, "of-shipment", "x1", "ISHA||"])).toBe(true);
    expect(stale(sailingKey("s1", "screening"))).toBe(true);
    expect(stale(picker)).toBe(true);
    expect(stale(["shipments", "list"])).toBe(false);
  });

  it("knows a shipment's kind for its sailing's read the same on the header and in a dialog of the page", () => {
    expect(shipmentSailingKind({ serviceName: " ISHA ", freightMode: "Sea Freight", loadType: null })).toBe("ISHA|Sea Freight|");
    expect(shipmentSailingKind({})).toBe("||");
  });
});

describe("rereadPortal", () => {
  it("reads again only the parts of the portal an act changed", async () => {
    const qc = new QueryClient();
    const key = (...rest: string[]) => [...CO_LOADING_KEY, "agent", "own", ...rest];
    const all = [key(), key("queue"), key("sailing-1"), key("news"), key("changes"), key("money"), key("files"), [...CO_LOADING_KEY, "sailing", "s1"]];
    const stale = () => all.filter((k) => qc.getQueryState(k)?.isInvalidated);
    const after = async (...parts: Parameters<typeof rereadPortal> extends [unknown, ...infer P] ? P : never) => {
      for (const k of all) qc.setQueryData(k, {});
      await rereadPortal(qc, ...parts);
      return stale();
    };
    expect(await after("boxes")).toEqual([key(), key("queue"), key("sailing-1")]);
    expect(await after("files")).toEqual([key("files")]);
    expect(await after("changes", "money")).toEqual([key("changes"), key("money")]);
  });
});
