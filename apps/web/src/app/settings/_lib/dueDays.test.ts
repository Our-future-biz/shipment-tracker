import { describe, expect, it } from "vitest";
import { dueDaysProblem, parseDays } from "./dueDays";

describe("parseDays", () => {
  it("reads the number of days, with the word days or without", () => {
    for (const text of [30, "30", " 30 ", "30 dnů", "30 dní", "30 days", "30d", "30."]) expect(parseDays(text)).toBe(30);
  });

  it("reads a decimal comma as one, and a thousands separator as that, never 1.000 as 1", () => {
    expect(parseDays("1,5")).toBe(1.5);
    expect(parseDays("0.125")).toBe(0.125);
    for (const text of ["1.000", "1,000", "1 000"]) expect(parseDays(text)).toBe(1000);
  });

  it("makes no number of nothing, nor of a text that is not one number of days", () => {
    for (const nothing of ["", "  ", null, undefined]) expect(parseDays(nothing)).toBeNull();
    for (const text of ["abc", "10-20", "10 – 20", "10-", "2 weeks", "14 30 dnů x", "1.5.2"]) expect(parseDays(text)).toBeNaN();
  });
});

describe("dueDaysProblem", () => {
  it("takes whole days from 0 to 365 and refuses the rest", () => {
    for (const ok of [0, "0", "14", "365", "30 dnů"]) expect(dueDaysProblem(ok)).toBe("");
    for (const bad of ["abc", "10-20", "1,5", "1.000", "-5", "366"]) expect(dueDaysProblem(bad)).toBe("Whole days, 0 to 365");
    expect(dueDaysProblem("")).toBe("Enter the number of days");
  });
});
