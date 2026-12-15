import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { storedSurveyFor } from "./surveyEvidence";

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
