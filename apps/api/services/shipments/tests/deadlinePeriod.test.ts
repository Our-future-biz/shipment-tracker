import { describe, expect, it } from "vitest";
import { deadlinePeriod } from "../lib/deadlinePeriod";

// A Wednesday.
const today = "2026-10-14";

describe("deadlinePeriod", () => {
  it("places ISO dates around the current week", () => {
    expect(deadlinePeriod("2026-10-13", today)).toBe("OVERDUE");
    expect(deadlinePeriod("2026-10-14", today)).toBe("TODAY");
    expect(deadlinePeriod("2026-10-18", today)).toBe("THIS_WEEK"); // Sunday
    expect(deadlinePeriod("2026-10-19", today)).toBe("NEXT_WEEK");
    expect(deadlinePeriod("2026-10-25", today)).toBe("NEXT_WEEK");
    expect(deadlinePeriod("2026-10-26", today)).toBe("LATER");
  });

  it("ends the week on Sunday", () => {
    expect(deadlinePeriod("2026-10-19", "2026-10-18")).toBe("NEXT_WEEK");
    expect(deadlinePeriod("2026-10-25", "2026-10-19")).toBe("THIS_WEEK");
  });

  it("counts calendar days over the change of the clocks", () => {
    expect(deadlinePeriod("2026-10-26", "2026-10-25")).toBe("NEXT_WEEK");
    expect(deadlinePeriod("2026-03-30", "2026-03-29")).toBe("NEXT_WEEK");
  });

  it("ignores values that are not dates", () => {
    expect(deadlinePeriod("TBA", today)).toBeNull();
    expect(deadlinePeriod("2026-xx-01", today)).toBeNull();
    expect(deadlinePeriod("2026-02-31", today)).toBeNull();
    expect(deadlinePeriod("10/14/26", today)).toBeNull();
  });
});
