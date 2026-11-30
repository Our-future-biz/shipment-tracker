import { describe, expect, it } from "vitest";
import { isSlimScope, readmeDockParts, readmeReportParts, SLIM_HIDDEN_DOCK_SUBS, SLIM_HIDDEN_REPORT_SUBS, slimSub, slimTabs } from "./slimScope";

// Owl Council 2, M7: what a switched company's people do not see of Warehouse Concept.
describe("the slim scope", () => {
  it("is for everybody but a superadmin", () => {
    expect(isSlimScope({ role: "superadmin" })).toBe(false);
    for (const role of ["admin", "manager", "user", "warehouse"]) expect(isSlimScope({ role }), role).toBe(true);
    expect(isSlimScope(null)).toBe(true);
  });

  it("leaves out the roster, the lane verdicts and the saved reports, and keeps the rest in order", () => {
    const dock = [{ key: "schedule" }, { key: "yard" }, { key: "resources" }];
    expect(slimTabs(dock, SLIM_HIDDEN_DOCK_SUBS, true).map((t) => t.key)).toEqual(["schedule", "yard"]);
    expect(slimTabs(dock, SLIM_HIDDEN_DOCK_SUBS, false)).toEqual(dock);
    const reports = [{ key: "kpis" }, { key: "throughput" }, { key: "utilisation" }, { key: "quality" }, { key: "library" }];
    expect(slimTabs(reports, SLIM_HIDDEN_REPORT_SUBS, true).map((t) => t.key)).toEqual(["kpis", "throughput", "quality"]);
  });

  it("leaves the hidden pages out of the Read me too", () => {
    expect(readmeDockParts(true)).not.toMatch(/labour|equipment/);
    expect(readmeDockParts(false)).toMatch(/labour and equipment/);
    for (const hidden of [/utilisation/, /claims/, /library/]) expect(readmeReportParts(true)).not.toMatch(hidden);
    expect(readmeReportParts(false)).toBe("throughput, consol utilisation, quality and claims, report library");
  });

  it("shows the first page left when an old link names a hidden one", () => {
    const left = [{ key: "schedule" as const }, { key: "yard" as const }];
    expect(slimSub("yard", left)).toBe("yard");
    expect(slimSub("resources" as "schedule", left)).toBe("schedule");
  });
});
