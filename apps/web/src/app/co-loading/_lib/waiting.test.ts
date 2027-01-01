import { describe, expect, it } from "vitest";
import { waitingDays, waitingDaysWords, waitingTotalsWords } from "./waiting";

describe("the waiting list's words (Council Outlay 19, K7)", () => {
  it("counts whole days, never below 0", () => {
    expect(waitingDays("2027-01-01", "2027-01-01")).toBe(0);
    expect(waitingDays("2026-12-25", "2027-01-01")).toBe(7);
    expect(waitingDays("2027-01-05", "2027-01-01")).toBe(0);
    expect(waitingDays("", "2027-01-01")).toBe(0);
  });
  it("says the days", () => {
    expect(waitingDaysWords(0)).toBe("today");
    expect(waitingDaysWords(1)).toBe("1 day");
    expect(waitingDaysWords(12)).toBe("12 days");
  });
  it("adds up what waits and leaves out what nobody typed", () => {
    expect(waitingTotalsWords([{ weightKg: 1200, volumeCbm: 4.5 }, { weightKg: 2200, volumeCbm: 7.9 }])).toBe("12.40 cbm · 3,400 kg");
    expect(waitingTotalsWords([{ weightKg: 0, volumeCbm: 3 }])).toBe("3.00 cbm");
    expect(waitingTotalsWords([])).toBe("");
  });
});
