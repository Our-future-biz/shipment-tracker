import { describe, expect, it } from "vitest";
import { freeDaysOnLeave } from "./freeDays";

// Mock-test run 15 Dec, WHC-0568 / WHC-1811.
describe("freeDaysOnLeave", () => {
  it("an emptied box is the default (null)", () => {
    expect(freeDaysOnLeave("", 10)).toBeNull();
    expect(freeDaysOnLeave("  ", 10)).toBeNull();
  });

  it("keeps a figure over 365 to 365, so what is shown is what is saved", () => {
    expect(freeDaysOnLeave("400", 7)).toBe(365);
  });

  it("rounds to a whole day before it is sent", () => {
    expect(freeDaysOnLeave("2.5", null)).toBe(3);
    expect(freeDaysOnLeave("2,4", null)).toBe(2);
  });

  it("a figure below 0 is 0", () => {
    expect(freeDaysOnLeave("-3", 7)).toBe(0);
  });

  it("text that is no figure keeps the saved value", () => {
    expect(freeDaysOnLeave("abc", 14)).toBe(14);
    expect(freeDaysOnLeave("abc", null)).toBeNull();
  });

  it("reads a plain figure", () => {
    expect(freeDaysOnLeave("10", 14)).toBe(10);
  });
});
