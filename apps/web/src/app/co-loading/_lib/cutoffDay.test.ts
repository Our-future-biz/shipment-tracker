import { describe, expect, it } from "vitest";
import { cutoffDayOff, dayOffWord } from "./cutoffDay";

describe("cutoffDayOff (Council Outlay 19, K15)", () => {
  it("says nothing of a working day, no day, or text that is no day", () => {
    expect(cutoffDayOff("2027-01-06")).toBeNull(); // Wednesday
    expect(cutoffDayOff(null)).toBeNull();
    expect(cutoffDayOff("")).toBeNull();
    expect(cutoffDayOff("soon")).toBeNull();
  });
  it("moves a weekend back to the Friday", () => {
    expect(cutoffDayOff("2027-01-09")).toEqual({ word: "a Saturday", moveTo: "2027-01-08" });
    expect(cutoffDayOff("2027-01-10")).toEqual({ word: "a Sunday", moveTo: "2027-01-08" });
  });
  it("knows the Czech public holidays, Easter too", () => {
    expect(dayOffWord("2027-03-26")).toBe("a public holiday"); // Good Friday 2027
    expect(dayOffWord("2027-03-29")).toBe("a public holiday"); // Easter Monday 2027
    expect(dayOffWord("2027-11-17")).toBe("a public holiday");
    expect(cutoffDayOff("2027-03-29")).toEqual({ word: "a public holiday", moveTo: "2027-03-25" });
  });
  it("steps over Christmas and the weekend before it", () => {
    // 24-26 December 2027 are Friday to Sunday: the working day before is Thursday the 23rd.
    expect(cutoffDayOff("2027-12-26")).toEqual({ word: "a public holiday", moveTo: "2027-12-23" });
  });
});
