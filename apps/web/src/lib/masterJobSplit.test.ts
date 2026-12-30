import { describe, expect, it } from "vitest";
import { carriesShare, splitStandingWarning } from "./masterJobSplit";

describe("splitStandingWarning (MJ30-1974, MJ30-2050)", () => {
  it("warns while the costs are not split, and when they changed since", () => {
    expect(splitStandingWarning("MCZ00000188", "not_processed")).toMatch(/^The costs of master job MCZ00000188 are not split to its shipments yet: a job billed before that gets no share/);
    expect(splitStandingWarning("MCZ00000188", "out_of_date")).toMatch(/^The costs or shipments of master job MCZ00000188 changed after its split/);
    expect(splitStandingWarning(null, "not_processed")).toContain("The costs of the master job are not split");
  });
  it("says a job linked after the split carries no share, instead of keeping the one it has (fault 54)", () => {
    const none = splitStandingWarning("MCZ00000188", "out_of_date", false);
    expect(none).toMatch(/this job carries no share of them: billed now it gets none/);
    expect(none).not.toMatch(/keeps the share it has/);
    for (const known of [true, undefined]) expect(splitStandingWarning("MCZ00000188", "out_of_date", known)).toMatch(/a job billed now keeps the share it has/);
  });
  it("counts only this master job's shares, not the shipment's own costs or another one's", () => {
    const M = "3D55A500-d6f8-4def-8e95-82e77493cabb";
    const cost = (sourceMasterJobRef: string | null) => ({ sourceMasterJobRef });
    expect(carriesShare([cost(null), cost(`master:${M.toLowerCase()}:line-1`)], M)).toBe(true);
    expect(carriesShare([cost(null), cost("master:other:line-1")], M)).toBe(false);
    expect(carriesShare([], M)).toBe(false);
    expect(carriesShare([cost("master:x:1")], null)).toBe(false);
  });
  it("says nothing of a master job with no costs, one split and up to date, or while it is not known", () => {
    expect(splitStandingWarning("MCZ1", "none")).toBeNull();
    expect(splitStandingWarning("MCZ1", "processed")).toBeNull();
    expect(splitStandingWarning("MCZ1", undefined)).toBeNull();
  });
});
