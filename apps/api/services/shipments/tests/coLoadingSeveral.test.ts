import { describe, expect, it } from "vitest";
import { checkSeveral, sameSailing, SEVERAL_MAX } from "../lib/coLoadingSeveral";

const TODAY = "2027-01-04";
const input = (vessel: string, departureDate: string | null, more: object = {}) => ({ vessel, voyage: "", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC", cutoffDate: null, departureDate, ...more });

describe("several sailings at once (Council Outlay 19, K9)", () => {
  it("are checked as one sailing is, all of them", () => {
    const ok = checkSeveral([input("week 5", "2027-02-02"), input("WEEK 6", "2027-02-09")], TODAY);
    expect("values" in ok && ok.values.map((v) => v.vessel)).toEqual(["WEEK 5", "WEEK 6"]);
  });

  it("name the one that is wrong", () => {
    const error = (rows: ReturnType<typeof input>[]) => (checkSeveral(rows, TODAY) as { error?: string }).error;
    expect(error([])).toBe("Pick the sailings to create.");
    expect(error(Array.from({ length: SEVERAL_MAX + 1 }, () => input("WEEK 5", "2027-02-02")))).toContain("at most 12");
    expect(error([input("WEEK 5", "2027-02-02"), input("WEEK 6", null)])).toBe("WEEK 6: give the departure date.");
    expect(error([input("WEEK 5", "2027-02-02", { cutoffDate: "2027-02-03" })])).toMatch(/^WEEK 5: /);
    expect(error([input("WEEK 5", "2027-02-02"), input("WEEK 6", "2027-02-02")])).toMatch(/^WEEK 6: another/);
    expect(error([input("WEEK 5", "2027-02-02"), input("WEEK 5", "2027-02-03")])).toMatch(/^WEEK 5: another/);
  });

  it("are the same by their day or by their name within half a year", () => {
    const s = (vessel: string, departureDate: string | null, cutoffDate: string | null = null, voyage = "") => ({ vessel, voyage, departureDate, cutoffDate });
    expect(sameSailing(s("MSC Anna", "2027-02-02", null, "1W"), s("WEEK 5", "2027-02-02"))).toBe(true);
    expect(sameSailing(s("WEEK 5", "2027-02-01"), s("WEEK 5", "2027-02-02"))).toBe(true);
    expect(sameSailing(s("WEEK 5", "2026-02-02"), s("WEEK 5", "2027-02-02"))).toBe(false);
    expect(sameSailing(s("WEEK 5", null, "2027-01-28"), s("WEEK 5", "2027-02-02"))).toBe(true);
    expect(sameSailing(s("WEEK 6", "2027-02-09"), s("WEEK 5", "2027-02-02"))).toBe(false);
  });
});
