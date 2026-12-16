import { describe, expect, it } from "vitest";
import { evidenceLocked, evidenceLockRefusal, positionSurveyOf } from "./evidenceLock";

// WHC-0984: export cargo surveyed at receipt at position level, then stuffed and gone - a non-manager saved a
// fresh receipt survey of the container (Damaged 0) with no lock, since no survey of that container existed.
describe("the position-level survey of a pass is the earlier one for each container", () => {
  const receipt = { container: "", phase: "Receipt (příjem)", damaged: 4 };
  const release = { container: "", phase: "Release (výdej)", damaged: 0 };
  const ofContainer = { container: "TGHU2205539", phase: "Receipt (příjem)", damaged: 1 };

  it("finds the survey made with no container, of that pass only", () => {
    expect(positionSurveyOf([ofContainer, receipt, release], "receipt")).toBe(receipt);
    expect(positionSurveyOf([ofContainer, receipt, release], "release")).toBe(release);
    expect(positionSurveyOf([ofContainer], "receipt")).toBeUndefined();
  });

  it("so saving a container's survey of a gone cargo is a manager's act with a reason", () => {
    const m = { impRelease: null, leftAt: "2026-12-15T05:00:00.000Z" };
    const earlier = positionSurveyOf([receipt], "receipt");
    const locked = !!earlier && evidenceLocked(m);
    expect(evidenceLockRefusal("The survey (receipt, TGHU2205539)", { locked, isManager: false, reason: "" })).toEqual({
      denied: "The survey (receipt, TGHU2205539) is evidence of cargo that has left — only a manager changes it now, with a reason",
    });
    expect(evidenceLockRefusal("The survey", { locked, isManager: true, reason: "recount at the quay" })).toBeNull();
  });
});
