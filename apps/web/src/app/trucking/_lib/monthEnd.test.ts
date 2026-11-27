import { describe, expect, it } from "vitest";
import { monthOptions, percentText, weekLabel } from "./monthEnd";

// Trucking's month-end on screen (Owl Council 3, F1 · M6).
describe("month-end", () => {
  it("offers the last twelve months, newest first, across a year end", () => {
    const months = monthOptions("2026-02-10");
    expect(months).toHaveLength(12);
    expect(months.slice(0, 3)).toEqual([
      { value: "2026-02", label: "February 2026" },
      { value: "2026-01", label: "January 2026" },
      { value: "2025-12", label: "December 2025" },
    ]);
  });

  it("words the weeks and percentages", () => {
    expect(weekLabel("2026-11-23")).toBe("23.11.");
    expect(percentText(12.5)).toBe("12.5 %");
    expect(percentText(null)).toBe("—");
  });
});
