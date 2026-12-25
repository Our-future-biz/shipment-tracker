import { describe, expect, it } from "vitest";
import { hasEveryWord, MAIN_SEARCH_DEFAULT_LIMIT, MAIN_SEARCH_MAX_LIMIT, mainSearchInput, mainSearchNumber, undashedContainerNumber } from "../mainSearch";

describe("mainSearchNumber: what a container number or warehouse reference is searched for", () => {
  it("is what was typed in capitals, its spaces left out", () => {
    expect(mainSearchNumber("mscu1234567")).toBe("MSCU1234567");
    expect(mainSearchNumber(" MSCU 123 4567 ")).toBe("MSCU1234567");
    expect(mainSearchNumber("whcz2026001")).toBe("WHCZ2026001");
  });

  // Mock test MJ30-2802: a container number copied from its papers was not found.
  it("reads a container number with the dash before its check digit", () => {
    for (const typed of ["TESU171700-9", "tesu 171700-9", "TESU-171700-9", "TESU-1717009", "TESU 171700 – 9"]) expect(mainSearchNumber(typed)).toBe("TESU1717009");
    expect(mainSearchNumber("171700-9")).toBe("1717009");
    // Any other text with a dash is still no number of ours.
    expect(mainSearchNumber("176-12345675")).toBeNull();
    expect(mainSearchNumber("TESU17170-9")).toBeNull();
  });

  it("gives a searched word's container number without its dashes, and nothing for a word without one", () => {
    for (const word of ["tesu206152-7", "tesu-206152-7", "tesu-2061527"]) expect(undashedContainerNumber(word)).toBe("tesu2061527");
    expect(undashedContainerNumber("206152-7")).toBe("2061527");
    for (const word of ["tesu2061527", "176-12345675", "cz-0001", "hamburg"]) expect(undashedContainerNumber(word)).toBeNull();
  });

  it("is a part of a number from 4 characters", () => {
    expect(mainSearchNumber("1234")).toBe("1234");
    expect(mainSearchNumber("mscu")).toBe("MSCU");
    expect(mainSearchNumber("123")).toBeNull();
    expect(mainSearchNumber("ms c")).toBeNull();
  });

  it("is nothing for text that can't be part of a number", () => {
    expect(mainSearchNumber("müller gmbh")).toBeNull();
    expect(mainSearchNumber("gmbh hamburg")).toBeNull();
    expect(mainSearchNumber("CZ-0001")).toBeNull();
    expect(mainSearchNumber("1234abc")).toBeNull();
  });
});

describe("mainSearchInput", () => {
  it("does not search fewer than two characters, spaces aside", () => {
    expect(mainSearchInput("", undefined)).toBeNull();
    expect(mainSearchInput(undefined, undefined)).toBeNull();
    expect(mainSearchInput("a", 10)).toBeNull();
    expect(mainSearchInput("  a  ", 10)).toBeNull();
    expect(mainSearchInput("   ", 10)).toBeNull();
  });

  it("counts a letter with its accent as one character", () => {
    expect(mainSearchInput("š", undefined)).toBeNull();
    expect(mainSearchInput("šá", undefined)).toEqual({ q: "šá", limit: MAIN_SEARCH_DEFAULT_LIMIT });
  });

  it("searches the trimmed text, five rows when no limit is given", () => {
    expect(mainSearchInput("  ab ", undefined)).toEqual({ q: "ab", limit: 5 });
    expect(MAIN_SEARCH_DEFAULT_LIMIT).toBe(5);
  });

  it("keeps the limit between 1 and 50, in whole rows", () => {
    expect(mainSearchInput("ab", 0)?.limit).toBe(1);
    expect(mainSearchInput("ab", -3)?.limit).toBe(1);
    expect(mainSearchInput("ab", 12)?.limit).toBe(12);
    expect(mainSearchInput("ab", 7.8)?.limit).toBe(7);
    expect(mainSearchInput("ab", 500)?.limit).toBe(MAIN_SEARCH_MAX_LIMIT);
    expect(mainSearchInput("ab", Number.NaN)?.limit).toBe(5);
  });
});

describe("hasEveryWord: the main search of a kind matched in memory", () => {
  it("finds a text whatever its diacritics and case, as the lists' search does", () => {
    expect(hasEveryWord(["Plzeň (CZPLZ)"], "plzen")).toBe(true);
    expect(hasEveryWord(["Plzen"], "PLZEŇ")).toBe(true);
    expect(hasEveryWord(["Šanghaj – Železná Ruda"], "sanghaj zelezna")).toBe(true);
    expect(hasEveryWord(["Łódź"], "lodz")).toBe(true);
  });

  it("needs every word typed, each anywhere in the texts", () => {
    expect(hasEveryWord(["Import from Shanghai", "ISHA"], "isha shanghai")).toBe(true);
    expect(hasEveryWord(["Import from Shanghai", null, undefined, ""], "shanghai rotterdam")).toBe(false);
  });

  it("finds nothing for no words, and never a word made across two texts", () => {
    expect(hasEveryWord(["Import"], "   ")).toBe(false);
    expect(hasEveryWord(["MSC", "Anna"], "mscanna")).toBe(false);
  });
});
