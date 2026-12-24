import { describe, expect, it } from "vitest";
import { codeOfName, countryName } from "../lib/countries";
import { cleanRow, dateOrderOf, isUsableRow, leftOutReason, mapHeaders, normalizeDate, parseRowsJson, previewRow, rowKey, rowProblem } from "../lib/rows";

describe("normalizeDate", () => {
  it("reads the date formats files bring", () => {
    expect(normalizeDate("2026-12-24")).toBe("2026-12-24");
    expect(normalizeDate("24.12.2026")).toBe("2026-12-24");
    expect(normalizeDate("24/12/2026")).toBe("2026-12-24");
    expect(normalizeDate(new Date(Date.UTC(2026, 11, 24)))).toBe("2026-12-24");
    expect(normalizeDate(46380)).toBe("2026-12-24"); // Excel serial
  });

  it("gives blank for anything that is not a date", () => {
    expect(normalizeDate("")).toBe("");
    expect(normalizeDate("31.02.2026")).toBe("");
    expect(normalizeDate("Christmas")).toBe("");
    expect(normalizeDate("7.2.27")).toBe("");
    expect(normalizeDate("2027-02-05 – 2027-02-07")).toBe("");
    // The bare year, which Excel would show as 19.07.1905.
    expect(normalizeDate(2027)).toBe("");
  });

  it("leaves the time of day out", () => {
    expect(normalizeDate(46423.75)).toBe(normalizeDate(46423));
    expect(normalizeDate("2027-02-05T10:00:00Z")).toBe("2027-02-05");
  });

  it("reads slashes the American way when asked, dots never", () => {
    expect(normalizeDate("02/03/2027", "month")).toBe("2027-02-03");
    expect(normalizeDate("02/03/2027")).toBe("2027-03-02");
    expect(normalizeDate("02.03.2027", "month")).toBe("2027-03-02");
  });
});

describe("dateOrderOf", () => {
  it("decides by the whole file, and says so", () => {
    expect(dateOrderOf(["02/03/2027", "12/25/2027"])).toEqual({ order: "month", warning: "The dates were read the American way, month/day/year, as 12/25/2027 shows." });
    expect(dateOrderOf(["02/03/2027", "25/12/2027"])).toEqual({ order: "day" });
    expect(dateOrderOf(["02/03/2027"])).toMatchObject({ order: "day", warning: expect.stringContaining("02/03/2027 was read as 02.03.2027") });
    expect(dateOrderOf(["25/12/2027", "12/25/2027"])).toMatchObject({ order: "day", warning: expect.stringContaining("two ways") });
    expect(dateOrderOf(["02.03.2027", "01/01/2027", 46423])).toEqual({ order: "day" });
  });
});

describe("mapHeaders", () => {
  it("matches the World Holidays sheet headers, also when cut short", () => {
    const map = mapHeaders([
      "Country", "Country cod", "National holiday", "National start dat", "National end dat",
      "Regional holiday", "Regional start dat", "Regional end dat", "Region(s) / subdivision(s)",
    ]);
    expect(map && [...map.values()]).toEqual([
      "country", "countryCode", "nationalHoliday", "nationalStart", "nationalEnd",
      "regionalHoliday", "regionalStart", "regionalEnd", "regions",
    ]);
  });

  it("tells the code column by ISO too, and reads both a region and a subdivision column", () => {
    const fields = (...headers: string[]) => [...(mapHeaders([...headers, "National holiday", "National start date"]) ?? new Map()).values()];
    expect(fields("Country", "Country ISO code").slice(0, 2)).toEqual(["country", "countryCode"]);
    expect(fields("Country ISO code", "Country").slice(0, 2)).toEqual(["countryCode", "country"]);
    expect(fields("ISO country code", "Region", "Subdivision").slice(0, 3)).toEqual(["countryCode", "regions", "regions"]);
  });

  it("refuses a sheet that isn't a holiday list", () => {
    expect(mapHeaders(["Job", "Customer", "ETD"])).toBeNull();
  });
});

describe("cleanRow / isUsableRow / rowKey", () => {
  it("fills a one-day holiday's end date and upper-cases the code", () => {
    const row = cleanRow({ country: " Czech Republic ", countryCode: "cz", nationalHoliday: "Christmas Eve", nationalStart: "24.12.2026" });
    expect(row).toMatchObject({ country: "Czech Republic", countryCode: "CZ", nationalStart: "2026-12-24", nationalEnd: "2026-12-24" });
    expect(isUsableRow(row)).toBe(true);
  });

  it("needs a country and a dated holiday", () => {
    expect(isUsableRow(cleanRow({ nationalHoliday: "X", nationalStart: "2026-01-01" }))).toBe(false);
    expect(isUsableRow(cleanRow({ country: "Austria", nationalHoliday: "X" }))).toBe(false);
  });

  it("treats the same holiday written differently as one", () => {
    const a = cleanRow({ country: "Austria", nationalHoliday: "Epiphany", nationalStart: "06.01.2026" });
    const b = cleanRow({ country: "austria", nationalHoliday: "Epiphany", nationalStart: "2026-01-06", nationalEnd: "2026-01-06" });
    expect(rowKey(a)).toBe(rowKey(b));
  });
});

describe("the preview of a row", () => {
  const preview = (raw: Record<string, unknown>) => previewRow(cleanRow(raw), raw);
  const at = { country: "Austria", countryCode: "AT", nationalHoliday: "Epiphany", nationalStart: "06.01.2027" };

  it("says nothing of a row in order", () => {
    expect(preview(at)).toMatchObject({ notes: [] });
    expect(preview(at).problem).toBeUndefined();
  });

  it("corrects the country's code by its name and marks an unknown one", () => {
    expect(preview({ ...at, countryCode: "AUT" })).toMatchObject({ countryCode: "AT", notes: ["Country code AUT changed to AT (Austria)."] });
    expect(preview({ ...at, country: "Czech Republic", countryCode: "" })).toMatchObject({ countryCode: "CZ", notes: ["Country code CZ (Czech Republic) filled in."] });
    expect(preview({ ...at, country: "Atlantis", countryCode: "" }).notes[0]).toContain("is not known");
  });

  it("stops a row that ends before it starts, or years later", () => {
    expect(rowProblem(cleanRow({ ...at, nationalEnd: "2026-01-06" }))).toContain("before the start");
    expect(rowProblem(cleanRow({ ...at, nationalEnd: "2037-01-06" }))).toContain("more than a year");
    expect(preview({ ...at, nationalEnd: "2027-03-06" }).notes[0]).toContain("lasts 60 days");
  });

  it("says what of a kept row could not be read or won't show", () => {
    expect(preview({ ...at, nationalEnd: "7.2.27" }).notes[0]).toContain("“7.2.27” could not be read");
    // A date of the other order, in a file read day first.
    expect(preview({ ...at, nationalEnd: "01/13/2027" }).notes[0]).toContain("“01/13/2027” could not be read");
    const american = { ...at, nationalStart: "01/06/2027", nationalEnd: "01/13/2027" };
    expect(previewRow(cleanRow(american, "month"), american, "month").notes).toEqual([]);
    expect(preview({ ...at, regionalHoliday: "Carnival" }).notes[0]).toContain("has no start date");
    expect(preview({ country: "Austria", countryCode: "AT", nationalStart: "2027-01-05", regionalHoliday: "Carnival", regionalStart: "2027-02-09" }).notes[0]).toContain("no holiday name");
    expect(preview({ ...at, regions: "Tyrol" }).notes[0]).toContain("Only in Tyrol");
  });

  it("gives the reason a row was left out", () => {
    const why = (raw: Record<string, unknown>) => leftOutReason(cleanRow(raw), raw).reason;
    expect(why({ ...at, country: "", countryCode: "" })).toBe("no country");
    expect(why({ ...at, nationalHoliday: "#N/A" })).toBe("no holiday name");
    expect(why({ ...at, nationalStart: "" })).toBe("no start date");
    expect(why({ ...at, nationalStart: "6 Jan" })).toBe("the start date “6 Jan” could not be read");
  });
});

describe("parseRowsJson", () => {
  it("finds the array in the model's reply", () => {
    expect(parseRowsJson('```json\n[{"country":"Hungary"}]\n```')).toEqual([{ country: "Hungary" }]);
    expect(parseRowsJson("no data")).toEqual([]);
  });

  it("keeps the whole rows of a reply that was cut off", () => {
    expect(parseRowsJson('[{"country":"Hungary","regions":"a } b"},{"country":"Austria"},{"country":"Ger')).toEqual([{ country: "Hungary", regions: "a } b" }, { country: "Austria" }]);
  });
});

describe("codeOfName", () => {
  it("knows a country in the languages lists come in, and its official names", () => {
    const names = { CZ: ["Czech Republic", "Czechia", "Česká republika", "Tschechien"], SK: ["Slovakia", "Slovak Republic", "Slovensko"], DE: ["Deutschland", "Germany", "Německo"], NL: ["The Netherlands", "Netherlands (Kingdom of the)"], BA: ["Bosnia & Herzegovina", "Bosnia and Herzegovina"], LC: ["St. Lucia", "Saint Lucia"], GB: ["UK", "Great Britain"], AT: ["AUT", "at"] };
    for (const [code, list] of Object.entries(names)) for (const name of list) expect([name, codeOfName(name)]).toEqual([name, code]);
    expect(codeOfName("Atlantis")).toBe("");
  });

  it("names a country one way, whatever the list calls it", () => {
    expect(countryName({ country: "Deutschland", countryCode: "DE" })).toBe("Germany");
    expect(countryName({ country: "", countryCode: "CZE" })).toBe("Czech Republic");
    expect(countryName({ country: "Atlantis", countryCode: "" })).toBe("Atlantis");
  });
});
