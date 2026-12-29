import { describe, expect, it } from "vitest";
import { DEFAULT_PLANNING_VOLUME_PCT, inlandWeightProblem, planningPctProblem, waitingFromProblem } from "../lib/coLoadingSettings";

describe("Co-Loading settings", () => {
  it("start at 85 percent of a box's inside volume", () => {
    expect(DEFAULT_PLANNING_VOLUME_PCT).toBe(85);
  });

  it("take a planning share of 50 to 100 whole percent", () => {
    expect([50, 85, 100].map(planningPctProblem)).toEqual([null, null, null]);
    for (const wrong of [49, 101, 85.5, Number.NaN]) expect(planningPctProblem(wrong), String(wrong)).toContain("50 to 100 percent");
  });

  it("take an inland weight of 1,000 to 50,000 whole kg, or none", () => {
    expect([null, 1000, 24000, 50000].map(inlandWeightProblem)).toEqual([null, null, null, null]);
    for (const wrong of [0, 999, 50001, 24000.5, Number.NaN]) expect(inlandWeightProblem(wrong), String(wrong)).toContain("1,000 to 50,000");
  });

  it("count the waiting lists from today or an earlier day, never from one to come or from the year 0026", () => {
    const today = "2026-12-29";
    expect(["2026-12-29", "2026-12-01", "2000-01-01"].map((day) => waitingFromProblem(day, today))).toEqual([null, null, null]);
    expect(waitingFromProblem("2026-12-30", today)).toContain("can't be in the future");
    for (const short of ["0026-12-28", "1999-12-31"]) expect(waitingFromProblem(short, today), short).toContain("Check the year");
  });
});
