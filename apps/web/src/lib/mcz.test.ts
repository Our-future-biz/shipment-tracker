import { describe, expect, it } from "vitest";
import { compareMczNumbers, existingMczNumbers, matchesMczSearch, newMczLetters, sameMczNumber } from "./mcz";

describe("master job references with letters", () => {
  it("orders by number, not by letters", () => {
    const list = ["MCZCONSOL00000007", "MCZPROJECT00000004", "MCZ00000002", "MCZFULL00000006"];
    expect([...list].sort(compareMczNumbers)).toEqual(["MCZ00000002", "MCZPROJECT00000004", "MCZFULL00000006", "MCZCONSOL00000007"]);
    expect(existingMczNumbers([], list)).toEqual(["MCZ00000002", "MCZPROJECT00000004", "MCZFULL00000006", "MCZCONSOL00000007"]);
  });

  it("knows a plain reference is the same job once it has letters", () => {
    expect(sameMczNumber("MCZ00000007", "MCZCONSOL00000007")).toBe(true);
    expect(sameMczNumber("MCZ00000007", "MCZCONSOL00000008")).toBe(false);
    expect(sameMczNumber("", undefined)).toBe(false);
    expect(sameMczNumber("OLD-7", "OLD-7")).toBe(true);
  });
});

describe("finding a master job by its reference (the Master Job dialog's Link to existing)", () => {
  it("finds it typed without its letters, or with other ones, in any case", () => {
    expect(matchesMczSearch("MCZCONSOL00000007", "mcz00000007")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000007", "MCZ00000007")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000007", "mczfull00000007")).toBe(true);
    expect(matchesMczSearch("MCZ00000007", "MCZCONSOL00000007")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000008", "mcz00000007")).toBe(false);
  });

  it("finds it typed with its letters, by any part of it, or by digits still being typed", () => {
    expect(matchesMczSearch("MCZCONSOL00000007", "mczconsol00000007")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000007", "consol")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000007", "07")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000017", "mcz0000001")).toBe(true);
    expect(matchesMczSearch("MCZCONSOL00000007", "full")).toBe(false);
  });

  it("lists every master job while nothing is typed", () => {
    expect(matchesMczSearch("MCZ00000001", "  ")).toBe(true);
  });
});

// Mock council S4-6; the number itself is the server's to give (fault 18: a deleted master job's is not given again).
describe("newMczLetters", () => {
  it("are those of the Load Type the chosen shipments share", () => {
    expect(newMczLetters(["Consolidation", "Consolidation"])).toBe("CONSOL");
    expect(newMczLetters(["Full Load"])).toBe("FULL");
    expect(newMczLetters(["Project Shipment"])).toBe("PROJECT");
  });

  it("are none while they differ, one has none, or none is chosen", () => {
    expect(newMczLetters(["Consolidation", "Full Load"])).toBe("");
    expect(newMczLetters(["Consolidation", ""])).toBe("");
    expect(newMczLetters([])).toBe("");
  });
});
