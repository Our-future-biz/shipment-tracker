import { describe, expect, it } from "vitest";
import { monthLabel, monthOf, shiftMonth } from "./waiverMonth";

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
