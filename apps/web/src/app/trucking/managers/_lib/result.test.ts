import { describe, expect, it } from "vitest";
import { resultFigures } from "./result";

const result = { from: "2026-12-13", to: "2026-12-19", delivered: 23, marginCzk: 31150, marginPercent: 13.3, onTimePercent: 94, firstAttemptPercent: null, belowFloor: { consignments: 4, marginCzk: -4700 } };
const shown = (over: object = {}) => Object.fromEntries(resultFigures({ ...result, ...over }).map((f) => [f.key, `${f.value.replace(/\s/g, " ")}${f.bad ? " !" : ""}`]));

describe("the result line", () => {
  it("says the week in five figures, a loss in red, and what was not measured as that", () => {
    expect(shown()).toEqual({ delivered: "23", margin: "31,150 CZK (13.3 %)", onTime: "94 %", firstAttempt: "not measured", belowFloor: "4, together −4,700 CZK !" });
    expect(shown({ marginCzk: null, marginPercent: null, belowFloor: { consignments: 0, marginCzk: 0 } })).toMatchObject({ margin: "not measured", belowFloor: "0" });
    expect(shown({ marginCzk: -100, marginPercent: null }).margin).toBe("−100 CZK !");
  });
});
