import { describe, expect, it } from "vitest";
import { matchesSearch, savedText, sectionTitle } from "./orgSearch";

describe("the Organization page's search", () => {
  it("ignores case and accents, the stroked letters' too", () => {
    expect(matchesSearch("plzen", "Plzeň")).toBe(true);
    expect(matchesSearch("lodz", "Branch Łódź")).toBe(true);
    expect(matchesSearch("Gdansk", "Gdańsk")).toBe(true);
    expect(matchesSearch("brno", "Ostrava")).toBe(false);
  });

  it("finds every word in any order, whatever the spaces", () => {
    expect(matchesSearch("sea  import", "Sea Import")).toBe(true);
    expect(matchesSearch("import sea", "Sea Import")).toBe(true);
    expect(matchesSearch("office cz", "Brno Office", null, "Czechia", "CZ")).toBe(true);
    expect(matchesSearch("sea export", "Sea Import")).toBe(false);
    expect(matchesSearch("   ", "Sea Import")).toBe(true);
  });

  it("finds an apostrophe typed on the keyboard", () => {
    expect(matchesSearch("cote d'iv", "Côte d’Ivoire")).toBe(true);
  });
});

it("a section counts its rows only when they are known", () => {
  expect(sectionTitle("Branches", 4, 4, true)).toBe("Branches (4)");
  expect(sectionTitle("Branches", 1, 4, true)).toBe("Branches (1 of 4)");
  expect(sectionTitle("Branches", 0, 0, false)).toBe("Branches");
});

it("a saved row the search hides says why it is not listed", () => {
  expect(savedText("Department", "", "Sea Import")).toBe("Department saved");
  expect(savedText("Department", "sea", "Sea Import")).toBe("Department saved");
  expect(savedText("Department", "air", "Sea Import")).toMatch(/^Department saved\. It is not listed now/);
});
