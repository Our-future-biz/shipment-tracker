import { describe, expect, it } from "vitest";
import { clockText, isWorkingDay, noShowFrom, pickupPresses, roadDay } from "../roadWork";

// The road worklist's day rules. Test Council S8-06: on a day off the next working day's pick-up is
// pressing all day - but only where the caller says what kind of day it is (Trucking does); a caller
// that does not, Shipments → Managers' own rule for jobs without Trucking, keeps the 14:00 on any day.
describe("a pick-up that presses, on a day off", () => {
  // Sat 17 Oct 2026, 09:00 Prague; the next working day is Mon 19 Oct.
  const saturday = roadDay(new Date("2026-10-17T07:00:00Z"));

  it("knows a working day from a weekend, a statutory holiday and the company's own day off", () => {
    expect(isWorkingDay("2026-10-16")).toBe(true);
    expect(isWorkingDay("2026-10-17")).toBe(false);
    expect(isWorkingDay("2026-10-28")).toBe(false);
    expect(isWorkingDay("2026-10-16", ["2026-10-16"])).toBe(false);
  });

  it("presses all day once the day is said to be off; nothing new when it is not said", () => {
    expect(saturday.nextWorkingDay).toBe("2026-10-19");
    expect(pickupPresses("2026-10-19", saturday)).toBe(false);
    expect(pickupPresses("2026-10-19", { ...saturday, workingDay: false })).toBe(true);
    expect(pickupPresses("2026-10-19", { ...saturday, workingDay: true })).toBe(false);
    expect(pickupPresses("2026-10-20", { ...saturday, workingDay: false })).toBe(false);
    expect(pickupPresses("2026-10-17", saturday)).toBe(true);
    expect(pickupPresses("2026-10-16", saturday)).toBe(true);
  });
});

// A loading window to midnight (14:00 - 24:00 Prague on 1 Dec 2026, stored as 13:00Z - 23:00Z): its end is
// 00:00 of the next day on the clock. Read as the clock time alone it gave 0, and Needs attention and Shipments →
// Managers said "No pick-up stamped by 00:00 today" from the first minute of the pick-up day.
describe("the no-show minute of a window that ends at midnight or on a later day", () => {
  it("counts a window to midnight as ending with the pick-up day: from 23:59, not from 00:00", () => {
    expect(noShowFrom("2026-12-01T23:00:00.000Z", null)).toBe(23 * 60 + 59);
    expect(noShowFrom("2026-12-01T23:00:00.000Z", null, "2026-12-01")).toBe(23 * 60 + 59);
    expect(clockText(noShowFrom("2026-12-01T23:00:00.000Z", null, "2026-12-01"))).toBe("23:59");
    // As a wall-clock time too.
    expect(noShowFrom("2026-12-01T24:00", null, "2026-12-01")).toBe(23 * 60 + 59);
    expect(noShowFrom("2026-12-02T00:00", null, "2026-12-01")).toBe(23 * 60 + 59);
  });

  it("is not flagged at 00:30 on the pick-up day", () => {
    const early = roadDay(new Date("2026-11-30T23:30:00Z"));
    expect(early.today).toBe("2026-12-01");
    expect(early.minutes >= noShowFrom("2026-12-01T23:00:00.000Z", null, early.today)).toBe(false);
  });

  it("counts a window that ends on a day after the pick-up day from the end of the pick-up day", () => {
    // Loading 22:00 - 01:00 overnight: no no-show at 01:00 of the pick-up day.
    expect(noShowFrom("2026-12-02T00:00:00.000Z", null, "2026-12-01")).toBe(23 * 60 + 59);
    expect(noShowFrom("2026-12-05T10:00:00.000Z", null, "2026-12-01")).toBe(23 * 60 + 59);
  });

  it("keeps the window's end on the pick-up day, the pick-up time and two hours, else 12:00 (Owl Council 4, K14)", () => {
    expect(noShowFrom("2026-12-01T11:00:00.000Z", null, "2026-12-01")).toBe(12 * 60);
    expect(noShowFrom("2026-12-01T12:00", null, "2026-12-01")).toBe(12 * 60);
    expect(noShowFrom("12:00", null)).toBe(12 * 60);
    expect(noShowFrom(null, "09:30", "2026-12-01")).toBe(11 * 60 + 30);
    expect(noShowFrom(null, "23:00", "2026-12-01")).toBe(23 * 60 + 59);
    expect(noShowFrom(null, null, "2026-12-01")).toBe(12 * 60);
  });
});
