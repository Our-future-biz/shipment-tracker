import { describe, expect, it } from "vitest";
import { byFirstDate, listedCountries, ofMyCountries, passesFilters, rowCountry, weekOf, type HolidayFilters, type HolidayItem } from "./holidays";

const row = (country: string, countryCode: string): HolidayItem => ({
  id: `${country}-${countryCode}`,
  source: "test",
  createdAt: "2026-01-01T00:00:00Z",
  country,
  countryCode,
  countryName: country || countryCode,
  knownCode: countryCode.trim().toUpperCase(),
  createdByName: "",
  nationalHoliday: "Holiday",
  nationalStart: "2026-11-17",
  nationalEnd: "",
  regionalHoliday: "",
  regionalStart: "",
  regionalEnd: "",
  regions: "",
});

const ITEMS = [row("Germany", "DE"), row("Austria", "AT"), row("", "SK"), row("Germany", "DE")];

describe("my countries on the holiday list", () => {
  it("names a row as the server does, whatever the list calls the country", () => {
    expect(rowCountry({ ...row("Deutschland", "DE"), countryName: "Germany" })).toBe("Germany");
  });

  it("offers each country once, in order", () => {
    expect(listedCountries(ITEMS)).toEqual(["Austria", "Germany", "SK"]);
  });

  it("keeps only the user's countries, every row for every country, the Czech rows for no other country", () => {
    expect(ofMyCountries(ITEMS, ["Germany", "SK"]).map(rowCountry)).toEqual(["Germany", "SK", "Germany"]);
    expect(ofMyCountries(ITEMS, null)).toHaveLength(4);
    expect(ofMyCountries(ITEMS, ["France"])).toEqual([]);
    // Mock council R21: "no other country" is the Czech holidays, as the year calendar shows them.
    expect(ofMyCountries([...ITEMS, row("Czech Republic", " cz")], []).map(rowCountry)).toEqual(["Czech Republic"]);
  });
});

describe("the list's filters and order", () => {
  const all: HolidayFilters = { search: "", countries: [], kind: "all", from: "", to: "" };
  const both = { ...row("Germany", "DE"), nationalStart: "2027-01-01", regionalHoliday: "Fronleichnam", regionalStart: "2027-05-27", regions: "Baden-Württemberg" };

  it("asks the period of the chosen kind of holiday", () => {
    const may = { ...all, from: "2027-05-01", to: "2027-05-31" };
    expect(passesFilters(both, may)).toBe(true);
    expect(passesFilters(both, { ...may, kind: "national" })).toBe(false);
    expect(passesFilters(both, { ...may, kind: "regional" })).toBe(true);
    expect(passesFilters(both, { ...all, from: "2027-06-01" })).toBe(false);
  });

  it("takes a national holiday of a region as regional, and a wrong end as one day", () => {
    const local = { ...row("Germany", "DE"), regions: "Bavaria" };
    expect(passesFilters(local, { ...all, kind: "national" })).toBe(false);
    expect(passesFilters(local, { ...all, kind: "regional" })).toBe(true);
    expect(passesFilters({ ...row("Germany", "DE"), nationalEnd: "2025-11-17" }, { ...all, from: "2026-11-17", to: "2026-11-17" })).toBe(true);
  });

  it("searches without diacritics", () => {
    expect(passesFilters(both, { ...all, search: " wurttemberg" })).toBe(true);
    expect(passesFilters(both, { ...all, search: "sachsen" })).toBe(false);
  });

  it("orders by the first date of the row, whichever kind it is", () => {
    const regional = { ...row("Austria", "AT"), nationalHoliday: "", nationalStart: "", regionalHoliday: "R", regionalStart: "2027-11-11" };
    expect([regional, both, row("Hungary", "HU"), row("China", "CN")].sort(byFirstDate).map(rowCountry)).toEqual(["China", "Hungary", "Germany", "Austria"]);
  });

  it("knows the week of a day", () => {
    expect(weekOf("2026-12-27")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(weekOf("2026-12-28")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });
});
