import { describe, expect, it } from "vitest";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { addDays, businessDateTime, businessDay, businessDayOf, businessMoment, businessTime, formatDayWords, formatNoticeTime, SHORT_DATE_FORMATS } from "./date";

describe("SHORT_DATE_FORMATS", () => {
  // antd's picker reads a typed day strictly, one format after the other.
  const read = (typed: string) => SHORT_DATE_FORMATS.map((f) => dayjs(typed, f, true)).find((d) => d.isValid())?.format("YYYY-MM-DD");
  it("reads a typed day with and without the zeros, and shows it without", () => {
    dayjs.extend(customParseFormat);
    expect(read("4.1.2027")).toBe("2027-01-04");
    expect(read("04.01.2027")).toBe("2027-01-04");
    expect(read("20.01.2027")).toBe("2027-01-20");
    expect(SHORT_DATE_FORMATS[0]).toBe("D.M.YYYY");
  });
});

describe("company-calendar dates and times (Prague)", () => {
  it("gives the Prague day of a moment, also just after midnight there", () => {
    // 23:30 UTC on 14 Oct is 01:30 on 15 Oct in Prague (CEST).
    expect(businessDay(new Date("2026-10-14T23:30:00Z"))).toBe("2026-10-15");
    expect(businessDayOf("2026-10-14T23:30:00Z")).toBe("2026-10-15");
    expect(businessDayOf("")).toBe("");
    expect(businessDayOf("not a date")).toBe("");
  });

  it("gives the Prague time and date-time", () => {
    expect(businessTime("2026-10-14T23:30:00Z")).toBe("01:30");
    expect(businessTime("2026-01-14T12:05:00Z")).toBe("13:05");
    expect(businessDateTime("2026-10-14T23:30:00Z")).toBe("15.10.2026 01:30");
    expect(businessTime(null)).toBe("");
    expect(formatNoticeTime("2026-10-14T23:30:00Z")).toBe("15.10.2026 01:30");
  });

  it("gives the moment of a Prague wall time, in summer and winter time", () => {
    expect(businessMoment("2026-10-21", "14:00")).toBe("2026-10-21T12:00:00.000Z");
    expect(businessMoment("2026-01-21", "14:00")).toBe("2026-01-21T13:00:00.000Z");
    expect(businessMoment("2026-10-15", "01:30")).toBe("2026-10-14T23:30:00.000Z");
    expect(businessMoment("", "14:00")).toBeNull();
  });

  it("moves a day across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("writes a day in words for readers abroad, the same wherever they sit", () => {
    expect([formatDayWords("2026-12-25"), formatDayWords("2026-09-05T23:30:00Z"), formatDayWords(null), formatDayWords("soon")]).toEqual(["25 Dec 2026", "5 Sep 2026", "", "soon"]);
  });
});
