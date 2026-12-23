import { describe, expect, it } from "vitest";
import { settingsChangedElsewhere } from "./usePlannerSettings";

describe("the planner's settings read again while a plan is open (LP30-0279)", () => {
  const [first, second] = ["2026-12-23T08:00:00.000Z", "2026-12-23T09:00:00.000Z"];

  it("are news when somebody else changed them", () => {
    expect(settingsChangedElsewhere(first, second, null)).toBe(true);
    // The company had none before.
    expect(settingsChangedElsewhere(null, second, null)).toBe(true);
  });

  it("are no news when first read, unchanged, or saved in this tab", () => {
    expect(settingsChangedElsewhere(undefined, first, null)).toBe(false);
    expect(settingsChangedElsewhere(first, first, null)).toBe(false);
    expect(settingsChangedElsewhere(first, second, second)).toBe(false);
  });
});
