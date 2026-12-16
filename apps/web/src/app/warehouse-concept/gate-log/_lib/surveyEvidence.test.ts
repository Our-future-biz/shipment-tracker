import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { storedSurveyFor, unsurveyedTargets } from "./surveyEvidence";

const survey = (container: string, phase: string, damaged = 0): interfaces.GateSurvey =>
  ({ container, phase, damaged, lost: 0, lines: [], driverNote: "", warehouseNote: "", surveyedAt: "2026-12-15T05:00:00.000Z", surveyedBy: "Eva" }) as interfaces.GateSurvey;

// WHC-0984: export cargo surveyed at receipt at position level, then stuffed into a container that left.
describe("storedSurveyFor", () => {
  const positionReceipt = survey("", "Receipt (příjem)", 4);
  const left = { impRelease: null, leftAt: "2026-12-15T09:00:00.000Z" };

  it("shows the position-level survey of the pass for a container with none, once the cargo has left", () => {
    expect(storedSurveyFor({ ...left, surveys: [positionReceipt] }, "TGHU2205539", "receipt")).toBe(positionReceipt);
    expect(storedSurveyFor({ ...left, surveys: [positionReceipt] }, "TGHU2205539", "release")).toBeUndefined();
  });

  it("keeps the container's own survey first", () => {
    const own = survey("TGHU2205539", "Receipt (příjem)", 1);
    expect(storedSurveyFor({ ...left, surveys: [positionReceipt, own] }, "TGHU2205539", "receipt")).toBe(own);
  });

  it("while the cargo is still here, a container's pass is its own", () => {
    expect(storedSurveyFor({ impRelease: null, leftAt: null, surveys: [positionReceipt] }, "TGHU2205539", "receipt")).toBeUndefined();
    expect(storedSurveyFor({ impRelease: null, leftAt: null, surveys: [positionReceipt] }, "", "receipt")).toBe(positionReceipt);
  });
});

// The job's Survey tab marker and floor mode's "Receipt pass — missing" counted a container's own survey only: red,
// and an empty form on the floor, while the tab showed the pass surveyed (1/1) and locked.
describe("unsurveyedTargets", () => {
  const positionReceipt = survey("", "Receipt (příjem)", 4);
  const stuffed = { containers: [{ number: "TGHU2205539" }] } as Pick<interfaces.GateMovementItem, "containers">;

  it("counts the position-level survey of the pass for a container of cargo that has left", () => {
    expect(unsurveyedTargets({ ...stuffed, impRelease: null, leftAt: "2026-12-15T09:00:00.000Z", surveys: [positionReceipt] }, "receipt")).toEqual([]);
    expect(unsurveyedTargets({ ...stuffed, impRelease: null, leftAt: "2026-12-15T09:00:00.000Z", surveys: [positionReceipt] }, "release")).toEqual(["TGHU2205539"]);
  });

  it("while the cargo is still here, a container still needs its own survey", () => {
    expect(unsurveyedTargets({ ...stuffed, impRelease: null, leftAt: null, surveys: [positionReceipt] }, "receipt")).toEqual(["TGHU2205539"]);
    expect(unsurveyedTargets({ ...stuffed, impRelease: null, leftAt: null, surveys: [survey("TGHU2205539", "Receipt (příjem)")] }, "receipt")).toEqual([]);
  });

  it("with no container, the position is the one to survey", () => {
    expect(unsurveyedTargets({ containers: [], impRelease: null, leftAt: null, surveys: [] }, "receipt")).toEqual([""]);
    expect(unsurveyedTargets({ containers: [], impRelease: null, leftAt: null, surveys: [positionReceipt] }, "receipt")).toEqual([]);
  });
});
