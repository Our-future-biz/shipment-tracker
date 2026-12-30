import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MasterJobTrackedBox, MasterJobTrackedBoxes } from "@/hooks/useMasterJobBoxes";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { MasterJobTrackingTab } from "./MasterJobTrackingTab";

const box = (over: Partial<MasterJobTrackedBox> = {}): MasterJobTrackedBox => ({
  containerNumber: "MSKU1234565",
  type: "40' HC",
  shipments: [{ id: "a", jobNumber: "CZLCL00000001" }, { id: "b", jobNumber: "CZLCL00000002" }],
  mayRecord: true,
  milestones: [
    { kind: "discharged", label: "Discharged", day: "2026-12-10", by: "Eva", differs: [{ jobNumber: "CZLCL00000002", day: "" }] },
    { kind: "empty_returned", label: "Empty returned", day: "", by: "", differs: [] },
  ],
  freeTime: { freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "" },
  freeTimeDiffers: [],
  clock: { state: "chargeable", lastFreeDay: "2026-12-17", daysLeft: null, chargeableDays: 13 },
  warehouse: null,
  ...over,
});

/** The tab as drawn from what the server answered, and the costs when they were read. */
function tab(over: Partial<MasterJobTrackedBoxes> = {}, lines?: { category: string; description: string }[], hasContainerTab = true) {
  const client = new QueryClient();
  client.setQueryData(["master-jobs", "boxes", "m1"], { import: true, refusal: "", boxes: [box()], otherWarehouseBoxes: [], warehouseRead: true, ...over });
  if (lines) client.setQueryData(["master-jobs", "m1", "costs"], { lines });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MasterJobTrackingTab, { masterJob: { id: "m1" } as MasterJobItem, onOpen: () => {}, hasContainerTab })));
}

describe("a master job's Tracking tab", () => {
  it("shows a container's days, who differs, and its clock", () => {
    const html = tab();
    expect(html).toContain("10.12.2026");
    expect(html).toContain("CZLCL00000002: none");
    expect(html).toContain("7 d from discharge");
    expect(html).toContain("13 days over");
    expect(html).toContain('aria-label="MSKU1234565: Empty returned not recorded"');
  });

  it("offers the detention once: its line on the costs already is only shown", () => {
    expect(tab({}, [])).toContain("Add a cost line");
    const there = tab({}, [{ category: "container_detention", description: "Detention MSKU1234565: 13 days" }]);
    expect(there).toContain("On Costs");
    expect(there).not.toContain("Add a cost line");
  });

  it("gives nothing to press to who may not record, or for a container without a shipment, and says why", () => {
    const refused = tab({ refusal: "Only the user in Handled By", boxes: [box({ mayRecord: false }), box({ containerNumber: "TCLU1234568" })] }, []);
    expect(refused).not.toContain("MSKU1234565: Discharged");
    expect(refused).toContain("TCLU1234568: Discharged");
    expect(refused).toContain("Handled By");
    expect(tab({ boxes: [box({ shipments: [], mayRecord: false })] }, [])).not.toContain("Correct it or take it back");
  });

  it("keeps the warehouse's part for an export, and says when it could not be asked", () => {
    const html = tab({ import: false, boxes: [box({ milestones: [], clock: { state: "unknown", lastFreeDay: "", daysLeft: null, chargeableDays: 0 } })], warehouseRead: false });
    expect(html).not.toContain("Free time</th>");
    expect(html).toContain("The Warehouse could not be asked");
    expect(tab({ boxes: [] })).toContain("Open Container Details");
    // An air master job has no Container Details to open.
    expect(tab({ boxes: [] }, undefined, false)).toContain("No containers: air cargo travels in none.");
    expect(tab({ boxes: [] }, undefined, false)).not.toContain("Open Container Details");
  });
});
