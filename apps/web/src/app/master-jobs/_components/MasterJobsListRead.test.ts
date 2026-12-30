import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";

const query = vi.hoisted(() => ({ text: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/master-jobs", useSearchParams: () => new URLSearchParams(query.text) }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/hooks/usePeopleNames", () => ({ usePeopleNames: () => new Map() }));

import { MasterJobsList } from "./MasterJobsList";

const one = new Proxy({}, { get: (_, key) => ({ id: "m1", mczNumber: "MCZ00000001", estimatedDeparture: "2026-12-28", shipmentCount: 1 })[String(key)] ?? "" }) as MasterJobItem;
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
      creating: false,
      onCreate: () => {},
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
    expect(html).toContain("No master jobs match these filters.");
    expect(html).not.toContain("Could not load");
  });
});
