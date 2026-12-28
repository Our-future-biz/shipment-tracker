import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { masterJobTabs } from "./MasterJobsView";

// Mock test S21-044: an air master job's tabs say MAWB, and show Container Details only with a container.
describe("a master job's tabs by its freight mode (mock test S21-044)", () => {
  const labels = (mode: string, containers: number) => masterJobTabs(mode, containers).map((t) => t.label);

  it("are as before on a sea master job, or one with no mode, containers or not", () => {
    const sea = ["MBL Details", "Container Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking"];
    expect(labels("Sea Freight", 0)).toEqual(sea);
    expect(labels("Sea Freight", 2)).toEqual(sea);
    expect(labels("", 0)).toEqual(sea);
  });

  it("name MAWB Details on an air master job and leave out Container Details while it has none", () => {
    expect(labels("Air Freight", 0)).toEqual(["MAWB Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking"]);
    // One entered before the mode changed can still be reached.
    expect(labels("Air Freight", 1)).toEqual(["MAWB Details", "Container Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking"]);
    expect(masterJobTabs("Air Freight", 0)[0]!.key).toBe("mbl");
  });
});

// No browser in these tests: what the screen does with a step is read from its source.
describe("the steps of the page", () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, ...path), "utf8");
  const view = read("MasterJobsView.tsx");

  it("ask before a tab with unsaved changes is left, and jump to a date only when the tab changed", () => {
    expect(view).toMatch(/if \(tab !== detailTab\) \{\s*if \(!confirmLeave\(\)\) return false;/);
    expect(view).toContain('if (shownTab === "mbl" || setDetailTab("mbl")) setPendingJump(target);');
  });

  // Review of system-30: Delete sent no `unchangedSince`, so a master job a colleague changed meanwhile was deleted all the same.
  it("delete the master job as it was shown when Delete was clicked", () => {
    expect(view).toContain("setDeleting({ id: mj.id, unchangedSince: mj.updatedAt })");
    expect(view).toContain("await deleteMasterJob.mutateAsync({ id, unchangedSince });");
  });

  it("create one master job for a double click", () => {
    expect(view).toMatch(/if \(creatingOne\.current\) return;\s*creatingOne\.current = true;/);
  });

  it("save a typed company on Enter, unless an arrow key went into the offered ones", () => {
    const field = read("..", "..", "shipments", "[jobNumber]", "_components", "CustomerLinkField.tsx");
    expect(field).toMatch(/onKeyDownCapture[\s\S]*e\.key === "Enter" && !\(arrowed\.current && options\.length > 0\)\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*commitFreeText\(\);/);
    expect(field).toContain("defaultActiveFirstOption={false}");
  });
});

// The browser's Back saves what is typed (KeepTyped) when another master job, or none, is already open.
it("saves a field of MBL Details to the master job it was typed in, not to the one open by then", () => {
  const view = readFileSync(join(__dirname, "MasterJobsView.tsx"), "utf8");
  expect(view).toMatch(/<MblDetailsTab key=\{mj\.id\} masterJob=\{mj\} onSave=\{\(data\) => updateMasterJob\.mutateAsync\(\{ id: mj\.id, data \}\)\} \/>/);
});
