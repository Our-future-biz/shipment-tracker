import { describe, expect, it } from "vitest";
import { chaseNotConfirmed, isWorkingDay, roadDay } from "../roadWork";

// The road worklist's day rules. Test Council S8-06: on a day off the next working day's pick-up is
// chased all day - but only where the caller says what kind of day it is (Trucking does); a caller
// that does not, Shipments → Managers' own rule for jobs without Trucking, keeps the 14:00 on any day.
describe("the not-confirmed chase on a day off", () => {
  // Sat 17 Oct 2026, 09:00 Prague; the next working day is Mon 19 Oct.
  const saturday = roadDay(new Date("2026-10-17T07:00:00Z"));

  it("knows a working day from a weekend, a statutory holiday and the company's own day off", () => {
    expect(isWorkingDay("2026-10-16")).toBe(true);
    expect(isWorkingDay("2026-10-17")).toBe(false);
    expect(isWorkingDay("2026-10-28")).toBe(false);
    expect(isWorkingDay("2026-10-16", ["2026-10-16"])).toBe(false);
  });

  it("chases all day once the day is said to be off; says nothing new when it is not said", () => {
    expect(saturday.nextWorkingDay).toBe("2026-10-19");
    expect(chaseNotConfirmed("2026-10-19", saturday)).toBeNull();
    expect(chaseNotConfirmed("2026-10-19", { ...saturday, workingDay: false })).toBe("attention");
    expect(chaseNotConfirmed("2026-10-19", { ...saturday, workingDay: true })).toBeNull();
    expect(chaseNotConfirmed("2026-10-20", { ...saturday, workingDay: false })).toBeNull();
    expect(chaseNotConfirmed("2026-10-17", { ...saturday, workingDay: false })).toBe("urgent");
  });
});
