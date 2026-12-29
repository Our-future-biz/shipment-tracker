import { describe, expect, it } from "vitest";
import {
  addWorkingDays,
  dayOffWord,
  easterSunday,
  effectiveStartDate,
  isCzechHoliday,
  isWorkingDay,
  nextWorkingDay,
  previousWorkingDay,
  slovakHolidays,
  statutoryHolidays,
  workingDaysAfter,
} from "../workingDays";
import { addDays } from "../businessDate";

describe("dayOffWord", () => {
  it("names a weekend day, a public holiday or a day the company added; a working day has none", () => {
    expect(["2026-12-26", "2026-12-27", "2027-01-01", "2026-12-29"].map((d) => dayOffWord(d))).toEqual(["Saturday", "Sunday", "public holiday", null]);
    expect(dayOffWord("2026-12-29", ["2026-12-29"])).toBe("public holiday");
  });
});

describe("Czech public holidays", () => {
  it("finds Easter and its Good Friday and Easter Monday", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    for (const d of ["2026-04-03", "2026-04-06", "2027-03-26", "2027-03-29"]) expect(isCzechHoliday(d)).toBe(true);
    expect(isCzechHoliday("2026-04-05")).toBe(false); // Easter Sunday is a Sunday anyway, not a holiday by law
    expect(isCzechHoliday("2027-04-02")).toBe(false);
  });

  it("knows every fixed date of the law", () => {
    for (const md of ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"]) {
      expect(isCzechHoliday(`2026-${md}`)).toBe(true);
    }
    expect(isCzechHoliday("2026-12-27")).toBe(false);
  });
});

describe("Slovak public holidays", () => {
  it("are the days off by law: the state holidays that are worked are not among them, nor 8 May and 15 September of 2026", () => {
    const y2026 = slovakHolidays(2026);
    for (const d of ["2026-01-06", "2026-04-03", "2026-04-06", "2026-08-29", "2026-11-01", "2026-12-24"]) expect(y2026).toContain(d);
    for (const d of ["2026-05-08", "2026-09-15", "2026-09-01", "2026-10-28", "2026-11-17", "2026-07-06"]) expect(y2026).not.toContain(d);
    expect(slovakHolidays(2027)).toEqual(expect.arrayContaining(["2027-05-08", "2027-09-15", "2027-03-29"]));
  });
  it("are given between two days, over a year's end; a country whose law is not known here has none", () => {
    expect(statutoryHolidays("SK", "2026-12-25", "2027-01-06")).toEqual(["2026-12-25", "2026-12-26", "2027-01-01", "2027-01-06"]);
    expect(statutoryHolidays("CZ", "2026-12-25", "2027-01-06")).toEqual(["2026-12-25", "2026-12-26", "2027-01-01"]);
    expect(statutoryHolidays("DE", "2026-12-25", "2027-01-06")).toEqual([]);
  });
});

describe("isWorkingDay", () => {
  it("is a weekday that is not a holiday", () => {
    expect(isWorkingDay("2026-10-14")).toBe(true); // Wednesday
    expect(isWorkingDay("2026-10-17")).toBe(false); // Saturday
    expect(isWorkingDay("2026-10-28")).toBe(false); // holiday
  });

  it("treats extra holidays as non-working", () => {
    expect(isWorkingDay("2026-10-15", ["2026-10-15"])).toBe(false);
    expect(nextWorkingDay("2026-10-14", ["2026-10-15"])).toBe("2026-10-16");
  });
});

describe("addWorkingDays", () => {
  it("skips 24-26 December and the weekend after it", () => {
    // 2026: 24 Thu, 25 Fri, 26 Sat, 27 Sun.
    expect(addWorkingDays("2026-12-23", 1)).toBe("2026-12-28");
    expect(addWorkingDays("2026-12-23", 2)).toBe("2026-12-29");
    expect(addWorkingDays("2026-12-23", 3)).toBe("2026-12-30");
    expect(addWorkingDays("2026-12-23", 4)).toBe("2026-12-31");
    expect(addWorkingDays("2026-12-23", 5)).toBe("2027-01-04"); // 1 Jan holiday, then the weekend
    // 2027: Christmas falls on Friday to Sunday.
    expect(addWorkingDays("2027-12-23", 1)).toBe("2027-12-27");
  });

  it("skips Good Friday and Easter Monday", () => {
    expect(addWorkingDays("2026-04-02", 1)).toBe("2026-04-07");
    expect(addWorkingDays("2026-04-02", 2)).toBe("2026-04-08");
    expect(addWorkingDays("2026-04-02", 3)).toBe("2026-04-09");
    expect(addWorkingDays("2026-04-02", 4)).toBe("2026-04-10");
    expect(addWorkingDays("2027-03-25", 1)).toBe("2027-03-30");
  });

  it("with n = 0 keeps a working day and rolls a non-working one forward", () => {
    expect(addWorkingDays("2026-10-14", 0)).toBe("2026-10-14");
    expect(addWorkingDays("2026-10-17", 0)).toBe("2026-10-19"); // Saturday → Monday
    expect(addWorkingDays("2026-12-24", 0)).toBe("2026-12-28");
  });

  it("counts the n-th working day after a non-working day too: Saturday + 1 is Monday, as Friday + 1 is (n20)", () => {
    expect(addWorkingDays("2026-10-17", 1)).toBe("2026-10-19"); // Saturday + 1 = Monday
    expect(addWorkingDays("2026-10-18", 1)).toBe("2026-10-19"); // Sunday + 1 = Monday
    expect(addWorkingDays("2026-10-17", 3)).toBe("2026-10-21"); // Saturday + 3 = Wednesday
    expect(addWorkingDays("2026-10-16", 1)).toBe("2026-10-19"); // Friday + 1 = Monday
    // A holiday on a weekday: 24 Dec 2026 (Thu) + 1 is Monday the 28th, as 23 Dec + 1 is.
    expect(addWorkingDays("2026-12-24", 1)).toBe("2026-12-28");
    // The company's own day off counts as one.
    expect(addWorkingDays("2026-10-17", 1, ["2026-10-19"])).toBe("2026-10-20");
  });

  it("reaches nextWorkingDay with n = 1 from any day, so a window of one working day ends where the next working day is", () => {
    for (let d = "2026-12-19"; d <= "2027-01-10"; d = addDays(d, 1)) expect(addWorkingDays(d, 1)).toBe(nextWorkingDay(d));
  });

  it("keeps every weekday's answer as it was: the working day rolled to first was the day itself", () => {
    // Monday 12 Oct to Friday 16 Oct 2026, + 1 … + 6.
    const want: Record<string, string[]> = {
      "2026-10-12": ["2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-19", "2026-10-20"],
      "2026-10-16": ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-26"],
    };
    for (const [from, days] of Object.entries(want)) days.forEach((day, i) => expect(addWorkingDays(from, i + 1)).toBe(day));
  });

  it("refuses negative or fractional counts", () => {
    expect(() => addWorkingDays("2026-10-14", -1)).toThrow();
    expect(() => addWorkingDays("2026-10-14", 1.5)).toThrow();
  });

  it("previousWorkingDay walks back over holidays", () => {
    expect(previousWorkingDay("2026-04-07")).toBe("2026-04-02");
  });
});

describe("effectiveStartDate", () => {
  it("keeps the day up to and including the cut-off, Prague time", () => {
    // Summer time: 10:00 UTC is 12:00 in Prague.
    expect(effectiveStartDate(new Date("2026-10-14T10:00:00Z"), "12:00")).toBe("2026-10-14");
    expect(effectiveStartDate(new Date("2026-10-14T10:01:00Z"), "12:00")).toBe("2026-10-15");
    // Winter time: 11:00 UTC is 12:00 in Prague.
    expect(effectiveStartDate(new Date("2026-12-22T11:00:00Z"), "12:00")).toBe("2026-12-22");
    expect(effectiveStartDate(new Date("2026-12-22T11:01:00Z"), "12:00")).toBe("2026-12-23");
  });

  it("uses the Prague day just after midnight", () => {
    // 2026-10-15 22:30 UTC is Friday 00:30 in Prague.
    expect(effectiveStartDate(new Date("2026-10-15T22:30:00Z"), "12:00")).toBe("2026-10-16");
  });

  it("moves past weekends and holidays", () => {
    expect(effectiveStartDate({ date: "2026-10-16", time: "13:00" }, "12:00")).toBe("2026-10-19"); // Friday afternoon
    expect(effectiveStartDate({ date: "2026-12-23", time: "15:00" }, "14:00")).toBe("2026-12-28");
    expect(effectiveStartDate({ date: "2026-12-24", time: "08:00" }, "14:00")).toBe("2026-12-28");
    expect(effectiveStartDate({ date: "2026-10-14", time: "09:00" }, "12:00", ["2026-10-14"])).toBe("2026-10-15");
  });

  it("refuses a time that is not HH:MM", () => {
    expect(() => effectiveStartDate({ date: "2026-10-14", time: "9am" }, "12:00")).toThrow();
    expect(() => effectiveStartDate({ date: "2026-10-14", time: "09:00" }, "25:00")).toThrow();
  });
});

describe("workingDaysAfter", () => {
  // The plain count, day by day, that it must equal.
  const slow = (from: string, to: string) => {
    let n = 0;
    for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isWorkingDay(d)) n++;
    return n;
  };

  it("counts the working days after `from` up to and including `to`", () => {
    expect(workingDaysAfter("2026-11-02", "2026-11-03")).toBe(1);
    // Fri 13 Nov → Mon 16 Nov: the weekend is skipped; Tue 17 Nov is a holiday.
    expect(workingDaysAfter("2026-11-13", "2026-11-17")).toBe(1);
    expect(workingDaysAfter("2026-11-03", "2026-11-03")).toBe(0);
    expect(workingDaysAfter("2026-11-03", "2026-11-01")).toBe(0);
  });

  it("agrees with a day-by-day count over spans of years, Easter and Christmas included", () => {
    const starts = ["2024-03-28", "2024-12-23", "2025-01-01", "2025-04-17", "2026-05-07", "2026-11-03"];
    for (const from of starts) for (const span of [1, 6, 7, 8, 30, 365, 800]) expect(workingDaysAfter(from, addDays(from, span))).toBe(slow(from, addDays(from, span)));
  });
});
