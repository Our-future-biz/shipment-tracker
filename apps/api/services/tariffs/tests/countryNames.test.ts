import { describe, expect, it } from "vitest";
import { COUNTRIES } from "../../../lib/geo/countries";
import { readCountry, readInlandCountry } from "../lib/countryNames";

describe("readCountry", () => {
  it.each([
    ["sk", "SK"],
    ["SVK", "SK"],
    ["Slovensko", "SK"],
    ["Slovakia", "SK"],
    ["Slovak Republic", "SK"],
    ["Slovenská republika", "SK"],
    ["Slowakei", "SK"],
    ["D", "DE"],
    ["DEU", "DE"],
    ["Germany", "DE"],
    ["Německo", "DE"],
    ["NEMECKO", "DE"],
    ["Deutschland", "DE"],
    ["Česko", "CZ"],
    ["Česká republika", "CZ"],
    ["Czech Republic", "CZ"],
    ["Tschechien", "CZ"],
    ["CZE", "CZ"],
    ["Rakousko", "AT"],
    ["Österreich", "AT"],
    ["Polska", "PL"],
    ["Magyarország", "HU"],
    ["SLO", "SI"],
    ["Slovinsko", "SI"],
    ["UK", "GB"],
    ["Slovakia (SK)", "SK"],
    ["DE - Germany", "DE"],
    ["Guinea-Bissau", "GW"],
    ["ČR", "CZ"],
    ["čr", "CZ"],
    ["Česko (ČR)", "CZ"],
    ["Slovensko (SR)", "SK"],
    ["CR", "CR"],
    ["SR", "SR"],
    ["Suriname (SR)", "SR"],
  ])("reads %j as %s", (text, code) => {
    expect(readCountry(text)).toBe(code);
  });

  it.each(["", " ", "203", "Zone 1", "Praha", "XY", "Czechia / Slovakia", "#REF!"])("does not guess %j", (text) => {
    expect(readCountry(text)).toBeNull();
  });

  it("reads SR and CR on rail and haulage as Slovakia and Czechia, all else as elsewhere", () => {
    expect(["SR", "CR", "ČR", "Slovensko (SR)", "DE - Germany", "Praha"].map(readInlandCountry)).toEqual(["SK", "CZ", "CZ", "SK", "DE", null]);
  });

  it("knows every country by its code, its three-letter code and its English name", () => {
    for (const c of COUNTRIES) {
      expect(readCountry(c.code), c.code).toBe(c.code);
      expect(readCountry(c.name), c.name).toBe(c.code);
    }
  });
});
