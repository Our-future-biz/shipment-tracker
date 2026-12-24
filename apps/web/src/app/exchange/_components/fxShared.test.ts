import { describe, expect, it } from "vitest";
import { dailySource, roePctError, showsRoe } from "./fxShared";

describe("the ROE %", () => {
  it("is refused outside 80 to 120, never changed to the nearest limit", () => {
    for (const pct of [80, 102, 120]) expect(roePctError(pct)).toBe("");
    for (const pct of [2, 79.999, 120.001, 1015, Number.NaN, null]) expect(roePctError(pct)).toContain("between 80 and 120");
  });

  it("adds pricing columns only for days it already counts on", () => {
    expect(showsRoe([{ kind: "future", roePct: 104 }, { kind: "fixing", roePct: 100 }])).toBe(false);
    expect(showsRoe([{ kind: "weekend", roePct: 104 }])).toBe(true);
  });
});

describe("dailySource (the Daily tab's Source, B22)", () => {
  it("reads one way for every fixing day, the number only in the hover text", () => {
    expect(dailySource({ kind: "fixing", fixingNo: 222, rates: [] })).toEqual({ text: "ČNB fixing", title: "ČNB fixing no. 222" });
    expect(dailySource({ kind: "fixing", fixingNo: null, rates: [] })).toEqual({ text: "ČNB fixing", title: undefined });
  });

  it("names the fixing a weekend or holiday carries", () => {
    expect(dailySource({ kind: "weekend", rates: [{ fixingDate: "2026-11-13" }] })).toEqual({ text: "Carried from 13.11.2026" });
    expect(dailySource({ kind: "weekend", rates: [] })).toEqual({ text: "" });
  });
});
