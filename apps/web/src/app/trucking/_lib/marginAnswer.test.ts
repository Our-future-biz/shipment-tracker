import { describe, expect, it } from "vitest";
import { marginFigures, standingText } from "./marginAnswer";

// A margin's answer, with what it is answered by, and what the booker reads meanwhile (Owl Council 4, step 4).
describe("marginFigures", () => {
  const m = { sellCzk: 10000, buyCzk: 9900, buyReal: false, marginCzk: 100, marginPercent: 1, floorCzk: 800, haulier: "Bravo" };

  it("shows sell, buy, the margin, the floor and the haulier", () => {
    expect(marginFigures(m).map((f) => f.label)).toEqual(["Sell", "Buy", "Margin", "Floor at this price", "Haulier"]);
    expect(marginFigures(m).find((f) => f.low)?.value).toContain("(1 %)");
  });

  it("says an invoiced price, no trip and what is not known", () => {
    const f = marginFigures({ ...m, buyReal: true, haulier: "", floorCzk: null });
    expect(f[1]!.label).toBe("Buy (invoiced)");
    expect(f[3]!.value).toBe("not known");
    expect(f[4]!.value).toBe("No trip yet");
  });
});

describe("standingText", () => {
  const since = "2026-12-16T09:00:00Z";

  it("names who may answer, four at most", () => {
    expect(standingText({ since, canAnswer: ["Eva", "Petr"], nobodyHere: false })).toMatch(/May answer today: Eva, Petr\.$/);
    expect(standingText({ since, canAnswer: ["A", "B", "C", "D", "E"], nobodyHere: false })).toMatch(/A, B, C, D and 1 more\.$/);
  });

  it("tells nobody here from not read", () => {
    expect(standingText({ since, canAnswer: [], nobodyHere: true })).toMatch(/No manager at work today may answer it/);
    expect(standingText({ since, canAnswer: null, nobodyHere: false })).toMatch(/could not be read/);
  });
});
