import { describe, expect, it } from "vitest";
import type { OceanPlace } from "../interfaces/interfaces";
import { candidateShown, countriesFor, nameVariants, namedPortCode, placeFor, placeWhere, portCodeFor, splitPorts } from "../lib/oceanPorts";

const place = (code: string, name: string, countryCode = code.slice(0, 2)): OceanPlace => ({ code, name, countryCode, subdivisionName: null });

describe("splitPorts", () => {
  it.each([
    ["HAM / WVN / RTM / ANR / ZEE", ["HAM", "WVN", "RTM", "ANR", "ZEE"]],
    ["Koper; Trieste", ["Koper", "Trieste"]],
    ["Kobe / Nagoya /Tokyo / Yokohama / Osaka*", ["Kobe", "Nagoya", "Tokyo", "Yokohama", "Osaka"]],
    ["Nhava Sheva / Mundra (direct service)", ["Nhava Sheva", "Mundra"]],
  ])("splits %j into its ports", (cell, names) => {
    expect(splitPorts(cell).map((t) => t.name)).toEqual(names);
  });

  it("keeps the country after the last comma, and splits on ; only where commas are", () => {
    expect(splitPorts("Antwerpen, Antwerp, Vlaanderen, Belgium; Rotterdam, Zuid-Holland, Netherlands")).toEqual([
      { name: "Antwerpen", country: "BE", note: "", left: ["Antwerp", "Vlaanderen"] },
      { name: "Rotterdam", country: "NL", note: "", left: ["Zuid-Holland"] },
    ]);
    expect(splitPorts("Busan, South Korea")).toEqual([{ name: "Busan", country: "KR", note: "" }]);
  });

  it("takes remarks out of the name: brackets and in t/s via, with the slashes in them kept", () => {
    expect(splitPorts("Nansha  ( in t/s via PKG/SIN)")).toEqual([{ name: "Nansha", country: null, note: "in t/s via PKG/SIN" }]);
    expect(splitPorts("RTM in t/s via ANR")).toEqual([{ name: "RTM", country: null, note: "in t/s via ANR" }]);
    expect(splitPorts("Chattogram  (via Port Klang / Singapore / Colombo)")).toEqual([{ name: "Chattogram", country: null, note: "via Port Klang / Singapore / Colombo" }]);
  });

  it("finds the country in a remark", () => {
    expect(splitPorts("Apapa (Lagos - Nigeria)*")).toEqual([{ name: "Apapa", country: "NG", note: "Lagos - Nigeria" }]);
    expect(splitPorts("Abidjan (Ivory Coast)")[0]!.country).toBe("CI");
  });
});

describe("splitPorts: commas, states and remarks", () => {
  const read = (cell: string) => splitPorts(cell).map((t) => [t.name, t.country, t.state?.name ?? null, t.note]);

  it("keeps every port of a list with commas, and one port with its district and country", () => {
    expect(read("HAM, BRV / RTM").map(([name]) => name)).toEqual(["HAM", "BRV", "RTM"]);
    expect(read("Shekou, Yantian").map(([name]) => name)).toEqual(["Shekou", "Yantian"]);
    expect(read("Kobe, JP / Osaka, JP").map(([name, country]) => [name, country])).toEqual([["Kobe", "JP"], ["Osaka", "JP"]]);
    expect(read("Koper, Slovenia, Trieste, Italy").map(([name, country]) => [name, country])).toEqual([["Koper", "SI"], ["Trieste", "IT"]]);
    expect(read("Fuqing, Fuzhou, Fujian, China")).toEqual([["Fuqing", "CN", null, ""]]);
    expect(read("Busan, Singapore").map(([name]) => name)).toEqual(["Busan", "Singapore"]);
    expect(read("Singapore, Singapore")).toEqual([["Singapore", "SG", null, ""]]);
  });

  it("reads the names before a shared country as ports when they are, else as the first one's address, named as left out", () => {
    const isPort = (_: string, name: string) => ["Shanghai", "Long Beach", "Fuzhou"].includes(name);
    const both = (cell: string) => splitPorts(cell, isPort).map((t) => [t.name, t.country, t.state?.name ?? null, t.left]);
    expect(both("Ningbo, Shanghai, China")).toEqual([["Ningbo", "CN", null, undefined], ["Shanghai", "CN", null, undefined]]);
    expect(both("Los Angeles, Long Beach, CA")).toEqual([["Los Angeles", "CA", "California", undefined], ["Long Beach", "CA", "California", undefined]]);
    expect(both("Los Angeles, Long Beach, CA, US")).toEqual([["Los Angeles", "US", "California", undefined], ["Long Beach", "US", "California", undefined]]);
    // A province before the country: an address, though Fuzhou is a port elsewhere.
    expect(both("Fuqing, Fuzhou, Fujian, China")).toEqual([["Fuqing", "CN", null, ["Fuzhou", "Fujian"]]]);
    expect(splitPorts("Ningbo, Shanghai, China")[0]!.left).toEqual(["Shanghai"]);
    expect(splitPorts("Shanghai, Shanghai, China")[0]!.left).toBeUndefined();
  });

  it("does not split at a comma in a remark", () => {
    expect(read("Nansha in t/s via PKG, SIN")).toEqual([["Nansha", null, null, "in t/s via PKG, SIN"]]);
    expect(read("Shanghai (direct, weekly), Ningbo")).toEqual([["Shanghai", null, null, "direct, weekly"], ["Ningbo", null, null, ""]]);
  });

  it("gives a state with the country its letters also mean, and no country for a trade abbreviation or a port on the way", () => {
    expect(read("Los Angeles, CA")).toEqual([["Los Angeles", "CA", "California", ""]]);
    expect(read("Houston, TX")).toEqual([["Houston", null, "Texas", ""]]);
    expect(read("Savannah, GA, US")).toEqual([["Savannah", "US", "Georgia", ""]]);
    expect(read("Itajai, SC, Brazil")).toEqual([["Itajai", "BR", null, ""]]);
    expect(read("Yantian (CY)")).toEqual([["Yantian", null, null, "CY"]]);
    expect(read("Chattogram (via Port Klang - Singapore)")[0]![1]).toBeNull();
  });

  it("cuts a name longer than a place can be picked for", () => {
    expect(splitPorts("x".repeat(300))[0]!.name).toHaveLength(200);
  });
});

describe("matching a name to a place", () => {
  it("does not take a place that only starts with the name, or a town called as a port's short code", () => {
    expect(placeFor("Antwerp", ["BE"], [place("BEANT", "Antwerp Churchill Terminal")])).toBeNull();
    expect(placeFor("Hamad", [], [place("BHTOW", "Hamad Town")])).toBeNull();
    expect(placeFor("SIN", [], [place("LBNLL", "Sin El Fil")])).toBeNull();
    expect(placeFor("GOA", [], [place("INGOI", "Goa")])).toBeNull();
    // The word that says it is a port or a city makes no other place.
    expect(placeFor("Shekou", ["CN"], [place("CNSHK", "Shekou Pt")])?.code).toBe("CNSHK");
    expect(placeFor("Ho Chi Minh", ["VN"], [place("VNSGN", "Ho Chi Minh City"), place("VNVIC", "Ho Chi Minh, VICT")])?.code).toBe("VNSGN");
    expect(placeFor("Nhava Sheva", ["IN"], [place("INNSA", "Jawaharlal Nehru (Nhava Sheva)")])?.code).toBe("INNSA");
  });

  it("leaves a name two countries have when the file names none", () => {
    expect(placeFor("Algiers", [], [place("DZALG", "Alger (Algiers)"), place("USUAY", "Algiers")])).toBeNull();
    expect(placeFor("Shanghai", [], [place("CNSGH", "Shanghai"), place("CNSHG", "Shanghai Pt")])?.code).toBe("CNSGH");
  });

  it("knows ports by their English and trade names, in the country the file says", () => {
    expect(namedPortCode("Antwerp", { country: "BE" })).toBe("BEANR");
    expect(namedPortCode("Copenhagen", {})).toBe("DKCPH");
    expect(namedPortCode("Naples", { state: { countryCode: "US", name: "Florida" } })).toBeNull();
    expect(namedPortCode("Venice", { countries: ["IT", "GR"] })).toBe("ITVCE");
    // An inland place's English name only with a country to go by.
    expect(namedPortCode("Vienna", {})).toBeNull();
    expect(namedPortCode("Vienna", { country: "AT" })).toBe("ATVIE");
  });

  it("reads two letters as a state or a country, by where the place list has the port", () => {
    const la: OceanPlace = { ...place("USLAX", "Los Angeles"), subdivisionName: "California" };
    expect(placeWhere("Los Angeles", { country: "CA", state: { countryCode: "US", name: "California" } }, [la])?.code).toBe("USLAX");
    expect(placeWhere("Hamburg", { country: "DE", state: { countryCode: "US", name: "Delaware" } }, [place("DEHAM", "Hamburg")])?.code).toBe("DEHAM");
  });

  it("names a carrier code among the candidates as the place search does", () => {
    expect(candidateShown(place("CNFOC", "Fuzhou Changle International Apt"))).toMatchObject({ name: "Fuzhou", subdivisionName: "carrier code for Fuzhou port CNFZH" });
  });

  it("takes the one place of exactly that name in the allowed countries", () => {
    expect(placeFor("Hamburg", ["DE"], [place("DEHAM", "Hamburg"), place("USHAM", "Hamburg"), place("USH9G", "Hamburg")])?.code).toBe("DEHAM");
    expect(placeFor("Hamburg", [], [place("DEHAM", "Hamburg"), place("USHAM", "Hamburg")])).toBeNull();
  });

  it("knows the place list's ways of writing: a comma part, City, -shi, one word", () => {
    expect(placeFor("Nagoya", ["JP"], [place("JPNGO", "Nagoya, Aichi")])?.code).toBe("JPNGO");
    expect(placeFor("Hai Phong", ["VN"], [place("VNHPH", "Haiphong")])?.code).toBe("VNHPH");
    expect(nameVariants("Cebu City")).toEqual(["Cebu City", "Cebu"]);
    expect(nameVariants("Hitachinaka-shi")).toContain("Hitachinaka");
  });

  it("prefers the exact name over one that only starts with it", () => {
    expect(placeFor("Kobe", ["JP"], [place("JPUKB", "Kobe"), place("JPXXX", "Kobe, Other")])?.code).toBe("JPUKB");
  });

  it("leaves it to a user when several places could be meant", () => {
    expect(placeFor("Fuzhou", ["CN"], [place("CNFOC", "Fuzhou"), place("CNFZH", "Fuzhou")])).toBeNull();
  });

  it("reads Hong Kong and Macao written as China", () => {
    expect(countriesFor(["CN"])).toEqual(["CN", "HK", "MO"]);
    expect(placeFor("Hong Kong", ["CN"], [place("HKHKG", "Hong Kong")])?.code).toBe("HKHKG");
  });

  it("finds a code the tariff gives, case and spacing aside", () => {
    const codes = { HAM: "DEHAM", Koper: "SIKOP" };
    expect([portCodeFor("ham", codes), portCodeFor(" Koper ", codes), portCodeFor("Trieste", codes)]).toEqual(["DEHAM", "SIKOP", null]);
  });
});
