import { describe, expect, it } from "vitest";
import { changesBetween, changeText, removedSailingWords, SERVICE_KINDS } from "../lib/coLoadingChange";

// The history of Co-Loading's services and settings (owner's decision, 29 Dec 2026).
const text = (kind: string, oldValue = "", newValue = "") => changeText({ kind, oldValue, newValue });

describe("changesBetween", () => {
  const now = { name: "A", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl", origin: "", destination: "", note: "" };
  it("keeps the fields that changed, and none that stay or are not written", () => {
    expect(changesBetween(now, { ...now, name: "B" }, SERVICE_KINDS)).toEqual([{ kind: "name", oldValue: "A", newValue: "B" }]);
    expect(changesBetween(now, now, SERVICE_KINDS)).toEqual([]);
    expect(changesBetween(now, { note: "x" }, SERVICE_KINDS)).toEqual([{ kind: "note", oldValue: "", newValue: "x" }]);
  });
  it("tells none from 0, and one list of steps from another", () => {
    expect(changesBetween<{ d: number | null }>({ d: null }, { d: 0 }, { d: "transit_days" })).toEqual([{ kind: "transit_days", oldValue: "", newValue: "0" }]);
    expect(changesBetween({ s: ["A", "B"] }, { s: ["B", "A"] }, { s: "checklist_import" })).toHaveLength(1);
    expect(changesBetween({ s: ["A"] }, { s: ["A"] }, { s: "checklist_import" })).toEqual([]);
  });
});

describe("changeText", () => {
  it("says each change in words", () => {
    expect(text("closed")).toBe("Service closed");
    expect(text("reopened")).toBe("Service reopened");
    expect(text("mode", "sea_lcl", "rail")).toBe("Mode: Sea LCL → Rail");
    expect(text("inland_weight", "", "18000")).toBe("Inland weight: none → 18,000 kg");
    expect(text("transit_days", "1", "0")).toBe("Days at sea: 1 day → 0 days");
    expect(text("handling_agent", "", "Shanghai Agency")).toBe("Handling agent: none → Shanghai Agency");
    expect(text("planning_pct", "85", "90")).toBe("Planning share: 85% → 90%");
    expect(text("waiting_from", "", "2026-12-01")).toBe("Waiting lists count from: every shipment → 01.12.2026");
    expect(text("note", "a", "")).toBe("Note cleared");
    expect(text("money")).toBe("Money settings changed");
    expect(text("sailing_removed", "WEEK 53")).toBe("Sailing removed: WEEK 53");
  });
  it("names the steps added and taken off a checklist, or that the order changed", () => {
    expect(text("checklist_import", "A\nB", "B\nC")).toBe("Checklist for import sailings: added C; took off A");
    expect(text("checklist_export", "A\nB", "B\nA")).toBe("Checklist for export sailings: the order changed");
  });
});

it("names a removed sailing by its vessel, its day and a stage past Open", () => {
  expect(removedSailingWords({ vessel: "WEEK 53", voyage: "", departureDate: "2027-01-01", stage: "open" }, "Open")).toBe("WEEK 53, departure 01.01.2027");
  expect(removedSailingWords({ vessel: "MSC ANNA", voyage: "12W", departureDate: null, stage: "departed" }, "Departed")).toBe("MSC ANNA 12W, Departed");
});
