import { describe, expect, it } from "vitest";
import { addressCountry, addressPostcodeDigits, placeCountry, placeTown } from "./tariffAddress";

describe("addressPostcodeDigits", () => {
  it.each([
    ["Průmyslová 12, 602 00 Brno", "60200"],
    ["TEST Hala 101 10 Nová, Průmyslová 1, 60200 Brno, Czechia", "60200"],
    ["Hala 101 10, Hudcova 76, Brno 612 00", "61200"],
    ["602 00 Brno, brána 123 45", "60200"],
    ["Mlynské nivy 1, SK-811 01 Bratislava", "81101"],
    ["Hudcova 76 612 00 Brno", "61200"],
  ])("reads %s as %s", (address, digits) => expect(addressPostcodeDigits(address)).toBe(digits));

  it("reads none from an address without one", () => {
    expect(addressPostcodeDigits("Hall 1234/56, tel. 605123456")).toBeNull();
    expect(addressPostcodeDigits(undefined)).toBeNull();
  });
});

describe("addressCountry", () => {
  it.each([
    ["Invalidenstr. 1, 10115 Berlin, Germany", "DE"],
    ["10115 Berlin Německo", "DE"],
    ["V jame, 16000 Praha 6, Czechia", "CZ"],
    ["V jamě, 160 00 Praha 6, Česká republika", "CZ"],
    ["Mlynské nivy 1, 811 01 Bratislava, SK", "SK"],
    ["Mlynské nivy 1, SK-811 01 Bratislava", "SK"],
    ["Invalidenstr. 1, D-10115 Berlin", "DE"],
    ["Ulica 5, 811 01 Bratislava, Slovensko, brána 4", "SK"],
    ["Main St 1, London, United Kingdom", "GB"],
  ])("reads %s as %s", (address, country) => expect(addressCountry(address)).toBe(country));

  it.each(["Průmyslová 12, 602 00 Brno", "Hala D 101 15 Praha", "Hudcova 76, 612 00 Brno, D", "", undefined])("reads none from %s", (address) => expect(addressCountry(address)).toBeNull());
});

describe("a stored place", () => {
  it("gives its country by its code, and its town - an inland terminal's without the district", () => {
    expect(placeCountry("Wien Freudenau (ATVIEWFR)")).toBe("AT");
    expect(placeCountry("Brno")).toBeNull();
    expect(placeTown("Brno (CZBRQ)")).toBe("Brno");
    expect(placeTown("Praha Uhrineves, Praha 10 (CZ-IT326)")).toBe("Praha");
    expect(placeTown("Ceska Trebova (CZ-IT80)")).toBe("Ceska Trebova");
  });
});
