import { describe, expect, it } from "vitest";
import { splitStandingWarning } from "./masterJobSplit";

describe("splitStandingWarning (MJ30-1974, MJ30-2050)", () => {
  it("warns while the costs are not split, and when they changed since", () => {
    expect(splitStandingWarning("MCZ00000188", "not_processed")).toMatch(/^The costs of master job MCZ00000188 are not split to its shipments yet: a job billed before that gets no share/);
    expect(splitStandingWarning("MCZ00000188", "out_of_date")).toMatch(/^The costs or shipments of master job MCZ00000188 changed after its split/);
    expect(splitStandingWarning(null, "not_processed")).toContain("The costs of the master job are not split");
  });
  it("says nothing of a master job with no costs, one split and up to date, or while it is not known", () => {
    expect(splitStandingWarning("MCZ1", "none")).toBeNull();
    expect(splitStandingWarning("MCZ1", "processed")).toBeNull();
    expect(splitStandingWarning("MCZ1", undefined)).toBeNull();
  });
});
