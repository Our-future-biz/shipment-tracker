import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { masterJobTabs } from "./MasterJobsView";

// Mock test S21-044: an air master job's tabs say MAWB, and show Container Details only with a container.
describe("a master job's tabs by its freight mode (mock test S21-044)", () => {
  const tabs = (freightMode: string, containers: number, tradeDirection = "Import") => masterJobTabs({ freightMode, tradeDirection }, containers);
  const labels = (...args: Parameters<typeof tabs>) => tabs(...args).map((t) => t.label);

  it("are as before on a sea master job, or one with no mode, containers or not", () => {
    const sea = ["MBL Details", "Container Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking", "History"];
    expect(labels("Sea Freight", 0)).toEqual(sea);
    expect(labels("Sea Freight", 2)).toEqual(sea);
    expect(labels("", 0)).toEqual(sea);
  });

  it("name MAWB Details on an air master job and leave out Container Details while it has none", () => {
    expect(labels("Air Freight", 0)).toEqual(["MAWB Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking", "History"]);
    // One entered before the mode changed can still be reached.
    expect(labels("Air Freight", 1)).toEqual(["MAWB Details", "Container Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking", "History"]);
    expect(tabs("Air Freight", 0)[0]!.key).toBe("mbl");
  });

  it("name MBL Details on a Domestic air master job, as its shipments do, with the same tabs (MJ31 fault 22)", () => {
    expect(labels("Air Freight", 0, "Domestic")).toEqual(["MBL Details", "Linked Shipments", "Costs Breakdown", "Documents", "Tracking", "History"]);
  });
});

// No browser in these tests: what the screen does with a step is read from its source.
describe("the steps of the page", () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, ...path), "utf8");
  const view = read("MasterJobsView.tsx");

  it("ask before a tab with unsaved changes is left, and jump to a date only when the tab changed", () => {
    expect(view).toMatch(/if \(tab !== detailTab\) \{\s*if \(!confirmLeave\(\)\) return false;/);
    expect(view).toContain('if (shownTab === "mbl" || setDetailTab("mbl")) setPendingJump({ on: openId, target });');
  });

  // The jump waited for the choice of rows, also once the list or another master job was open, and then said a row was hidden (MJ31-0565).
  it("drop a date's jump once another master job, or the list, is open", () => {
    // One clicked in the list waits for its master job alone: left before it was read, it is dropped as well.
    expect(view).toMatch(
      /if \(!openId && pendingJump\.arriving\) return;[\s\S]{0,200}?if \(pendingJump\.on !== openId\) return setPendingJump\(null\);[\s\S]{0,200}?if \(pendingJump\.arriving\) return setPendingJump\(\{ \.\.\.pendingJump, arriving: false \}\);\s*if \(!hasTabs \|\| shownTab !== "mbl"/,
    );
  });

  // Written over the guard's marker, or for the tab already open, the address left a step too many in the history (MJ31-2737, 2738, 0476).
  it("write the address of another tab, or of the list after a delete, past the guard's marker", () => {
    expect(view).toMatch(/if \(tab !== detailTab\) \{[\s\S]*?pastMarker\(\(\) => replaceSearchParams\(pathname, \{ tab: tab === "mbl" \? null : tab \}\)\);\s*\}\s*return true;/);
    expect(view).toContain("if (stillOn(id)) pastMarker(() => replaceQuery(pathname, listParamsOf(window.location.search)));");
  });

  // Checked on 30 Dec 2026: offered to everybody, and refused by the server only after the window was filled in.
  it("give New schedule the reason it is closed to one who may not change every shipment that sails", () => {
    expect(view).toContain('detail.shipments.filter((s) => !canChangeShipmentDetails(user, s))');
    expect(view).toContain('lock={syncedLock("vessel", notTheirs)} rolledLock={rolledLock(notTheirs)}');
  });

  it("say that a deleted master job's history could not be read, with Retry, not that there was none", () => {
    expect(read("MasterJobHistoryTab.tsx")).toMatch(/if \(!mczNumber && history\.isError && !history\.notFound\)[\s\S]*?Retry[\s\S]*?if \(!deleted\) return .*Master job not found\./);
  });

  it("say how each of two filings marked at once went", () => {
    const card = read("CarrierFilingsCard.tsx");
    expect(card).toContain("await mark.mutateAsync({ filing: f.filing, markId });");
    expect(card).not.toMatch(/mark\.mutate\(|mark\.variables/);
  });

  it("print neither the way back, Delete nor the tabs (MJ31-3807)", () => {
    expect(view).toContain("flex-wrap min-h-8 print:hidden");
    expect(view).toMatch(/aria-label="Master job sections" className="[^"]*print:hidden"/);
  });

  // Review of system-30: Delete sent no `unchangedSince`, so a master job a colleague changed meanwhile was deleted all the same.
  it("delete the master job as it was shown when Delete was clicked", () => {
    expect(view).toContain("setDeleting({ id: mj.id, unchangedSince: mj.updatedAt })");
    expect(view).toContain("await deleteMasterJob.mutateAsync({ id, unchangedSince });");
  });

  it("create one master job for a double click", () => {
    expect(read("NewMasterJobDialog.tsx")).toMatch(/if \(sending\.current\) return;\s*sending\.current = true;/);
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

// The costs' drawer of offers and the ticks of the link picker went over to the master job Back opened, and were saved there.
it("keys every tab of a master job by it, so what is typed in one never goes over to another", () => {
  const view = readFileSync(join(__dirname, "MasterJobsView.tsx"), "utf8");
  for (const tab of ["ContainerPlanCard", "MasterJobShipments", "MasterJobCostsTab", "MasterJobDocumentsTab", "MasterJobTrackingTab", "MasterJobHistoryTab", "MblDetailsTab"]) {
    expect(view, tab).toMatch(new RegExp(`<${tab}\\s+key=\\{mj\\.id\\}`));
  }
});

// A refusal read as "not certain", and a lost answer as "not added".
it("tells a refused copy or adding of estimates from one whose answer was lost", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");
  expect(read("CopyEstimates.tsx")).toMatch(/answerLost\(err\)\s*\? `It is not known whether [^`]*`\s*: `The estimated costs could not be copied/);
  expect(read("NewMasterJobDialog.tsx")).toMatch(/answerLost\(err\)\s*\? `[^`]*it is not known whether the estimated costs [^`]*`\s*: `[^`]*the estimated costs could not be copied/);
  expect(read("TariffEstimates.tsx")).toMatch(/answerLost\(err\)\s*\? `It is not known whether [^`]*`\s*: `The estimates could not be added/);
});

describe("Container Details", () => {
  const card = readFileSync(join(__dirname, "MasterJobContainers.tsx"), "utf8");

  it("asks nothing about the rows being saved, only about those changed since, and closing the page asks all the same (MJ31-1274)", () => {
    expect(card).toContain('useUnsavedGuard(dirty && draft !== sending, "master-job-containers");');
    expect(card).toContain('useAskWhileWriting(saving, "master-job-containers");');
  });

  it("names a Full Load as its freight mode does, and several containers as several (MJ31-1342, 1343)", () => {
    expect(card).toContain('delete ${unassigned.length === 1 ? "it" : "them"}');
    expect(card).toContain("`A ${fullLoadName} master job keeps its containers");
    expect(card).toContain("`On a ${fullLoadName} every container needs a shipment`");
    expect(readFileSync(join(__dirname, "MasterJobsView.tsx"), "utf8")).toContain("fullLoadName={mj.loadType === FULL_LOAD ? loadTypeLabel(FULL_LOAD, masterJobModeOf(mj)) : undefined}");
  });
});
