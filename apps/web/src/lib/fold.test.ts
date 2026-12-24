import { describe, expect, it } from "vitest";
import { fold, foldIncludes, foldIncludesWords } from "./fold";

describe("fold", () => {
  it("drops diacritics and case, stroked letters included", () => {
    expect(fold("Železný Brod, ŠKODA Plzeň — Łódź")).toBe("zelezny brod, skoda plzen — lodz");
  });

  it("takes a typographic apostrophe as the keyboard's", () => {
    expect(foldIncludes("Côte d’Ivoire", "cote d'ivoire")).toBe(true);
    expect(foldIncludes("Côte d'Ivoire", "d’iv")).toBe(true);
  });

  it("finds a name typed without its accents, and with them", () => {
    expect(foldIncludes("Železný s.r.o.", "zelezny")).toBe(true);
    expect(foldIncludes("Zelezny s.r.o.", " Železný ")).toBe(true);
    expect(foldIncludes("Novák", "nowak")).toBe(false);
  });

  it("finds every word in any order, and everything for an empty query", () => {
    expect(foldIncludesWords("TEST Žďár těžký lis", "zdar")).toBe(true);
    expect(foldIncludesWords("TEST Stroje do Nhava Sheva", " sheva  stroje ")).toBe(true);
    expect(foldIncludesWords("TEST Stroje do Nhava Sheva", "sheva lis")).toBe(false);
    expect(foldIncludesWords("Any plan", "  ")).toBe(true);
  });
});
