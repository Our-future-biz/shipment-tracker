import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";

const query = vi.hoisted(() => ({ text: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/master-jobs", useSearchParams: () => new URLSearchParams(query.text) }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
const states = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/hooks/useMasterJobMoney", () => ({ useMasterJobCostStates: () => ({ data: states }) }));
vi.mock("@/hooks/usePeopleNames", () => ({ usePeopleNames: () => new Map() }));

import { MasterJobsList } from "./MasterJobsList";

const STANDING = { state: { stage: "booked", reached: 0, of: 1 }, marks: [], containerNumbers: [], houseNumbers: [] };
const one = new Proxy({}, { get: (_, key) => ({ id: "m1", mczNumber: "MCZ00000001", estimatedDeparture: "2026-12-28", shipmentCount: 1, ...STANDING })[String(key)] ?? "" }) as MasterJobItem;
const shown = (over: { masterJobs?: MasterJobItem[]; isLoading?: boolean; isError?: boolean; staleSince?: number | null }, address = "") => {
  query.text = address;
  const html = renderToStaticMarkup(
    createElement(MasterJobsList, {
      masterJobs: [],
      isLoading: false,
      isError: false,
      loadError: over.isError ? "the server could not be reached" : null,
      staleSince: null,
      isFetching: false,
      onReload: () => {},
      onCreate: () => {},
      onOpenMark: () => {},
      gridView: { current: null },
      ...over,
    }),
  );
  const exportButton = /<button[^>]*title="(?:Export the filtered|Nothing to export)[^>]*>/.exec(html)?.[0] ?? "";
  return { html, canExport: exportButton !== "" && !/ disabled=/.test(exportButton) };
};

describe("the list of master jobs that could not be read (MJ31 faults 13, 14)", () => {
  it("says why and offers another try, and exports no empty file", () => {
    const { html, canExport } = shown({ isError: true });
    expect(html).toContain("Could not load the master jobs - the server could not be reached.");
    expect(html).toContain("Retry");
    expect(canExport).toBe(false);
  });

  it("exports nothing while it is read for the first time, and an empty list once it is", () => {
    expect(shown({ isLoading: true }).canExport).toBe(false);
    expect(shown({}).canExport).toBe(true);
  });

  it("says that the rows are older once a later read failed, and keeps them and their export", () => {
    const { html, canExport } = shown({ masterJobs: [one], isError: true, staleSince: Date.parse("2026-12-30T10:00:00.000Z") });
    expect(html).toContain("could not be refreshed");
    expect(html).toContain("MCZ00000001");
    expect(canExport).toBe(true);
    expect(shown({ masterJobs: [one] }).html).not.toContain("could not be refreshed");
  });

  it("says that the filters hide them, not that they could not be read", () => {
    const { html } = shown({ masterJobs: [one], isError: true, staleSince: 1 }, "etd=2030-01-01,2030-01-02");
    expect(html).toContain("No Active master jobs match these filters.");
    expect(shown({ masterJobs: [one] }, "state=all&etd=2030-01-01,2030-01-02").html).toContain("No master jobs match these filters.");
    expect(html).not.toContain("Could not load");
  });
});

describe("the state of the costs on the list (Council Outlay 17, M1)", () => {
  it("shows what is missing and how many shipments are billed", () => {
    states.set("m1", { masterJobId: "m1", costs: 3, invoicesMissing: 2, split: "not_processed", shipments: 6, billed: 3 });
    const { html } = shown({ masterJobs: [one] });
    states.clear();
    for (const text of ["Invoices missing 2 of 3", "Split not processed", "3 of 6 billed"]) expect(html).toContain(text);
    expect(shown({ masterJobs: [one] }).html).not.toContain("billed");
  });
});

describe("which master jobs the list opens on (D8)", () => {
  const named = (mczNumber: string, over: object) => new Proxy({}, { get: (_, key) => ({ id: mczNumber, mczNumber, ...STANDING, ...over })[String(key)] ?? "" }) as MasterJobItem;
  const done = named("MCZ00000002", { state: { stage: "done", reached: 0, of: 1 } });
  const sailed = named("MCZ00000003", { state: { stage: "sailed", reached: 0, of: 1 }, estimatedArrival: "2027-01-02" });
  const listed = (address: string) => ["MCZ00000001", "MCZ00000002", "MCZ00000003"].filter((n) => shown({ masterJobs: [one, done, sailed] }, address).html.includes(n));

  it("shows the Active ones, the Done ones or all", () => {
    expect(listed("")).toEqual(["MCZ00000001", "MCZ00000003"]);
    expect(listed("state=done")).toEqual(["MCZ00000002"]);
    expect(listed("state=all")).toEqual(["MCZ00000001", "MCZ00000002", "MCZ00000003"]);
  });

  it("narrows them to an ETA range or to those on the water", () => {
    expect(listed("eta=2026-12-28,2027-01-03")).toEqual(["MCZ00000003"]);
    expect(listed("eta=2027-01-03,")).toEqual([]);
    expect(listed("water=1")).toEqual(["MCZ00000003"]);
    expect(listed("mine=1")).toEqual([]);
  });
});
