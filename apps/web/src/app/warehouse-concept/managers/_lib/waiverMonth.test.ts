import { describe, expect, it } from "vitest";
import { monthLabel, monthOf, shiftMonth, waiverCountText } from "./waiverMonth";

describe("the month of the waiver list", () => {
  it("steps over the year's end", () => {
    expect(shiftMonth("2026-11", 1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("is named in words and read from a day", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(monthOf("2026-11-26")).toBe("2026-11");
  });
});

// Test Council S4-04: a waiver taken back stays listed, outside the count and the total.
describe("the waiver list's count", () => {
  it("counts the waivers still standing and names those taken back", () => {
    expect(waiverCountText(3, 3)).toBe("3");
    expect(waiverCountText(1, 2)).toBe("1 · 1 taken back");
    expect(waiverCountText(0, 2)).toBe("0 · 2 taken back");
  });
});
