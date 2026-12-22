import { describe, expect, it } from "vitest";
import type { CostLine, SalesQuoteData } from "./types";
import { asData, rebaseChanges, unsavedChanges } from "./salesQuote";

const line = (type: string, amount: number): CostLine => ({ type, description: type, currency: "EUR", amount });

describe("rebaseChanges (SAL-0759)", () => {
  // Both tabs opened the same version; A raised the ocean freight's selling (11 % profit) and saved,
  // B changed the BAF and got the conflict.
  const base: SalesQuoteData = {
    buyingLines: [line("Ocean freight", 1500), line("BAF", 300)],
    sellingLines: [line("Ocean freight", 1500), line("BAF", 300)],
  };
  const latest: SalesQuoteData = { ...base, sellingLines: [line("Ocean freight", 1665), line("BAF", 300)] };
  const draftB: SalesQuoteData = {
    buyingLines: [line("Ocean freight", 1500), line("BAF", 310)],
    sellingLines: [line("Ocean freight", 1500), line("BAF", 310)],
  };

  it("re-applies only the lines changed here, keeping the other tab's", () => {
    const changes = unsavedChanges(base, draftB);
    expect(Object.keys(changes).sort()).toEqual(["buyingLines", "sellingLines"]);
    const { patch, both } = rebaseChanges(base, changes, latest);
    expect(both).toEqual([]);
    expect(patch.buyingLines).toEqual(draftB.buyingLines);
    expect(patch.sellingLines).toEqual([line("Ocean freight", 1665), line("BAF", 310)]);
  });

  it("is not misled by the order of a line's keys (the server sends them sorted)", () => {
    const sorted = (l: CostLine) => Object.fromEntries(Object.entries(l).sort(([x], [y]) => x.localeCompare(y))) as CostLine;
    const serverBase: SalesQuoteData = { buyingLines: base.buyingLines!.map(sorted), sellingLines: base.sellingLines!.map(sorted) };
    const pageB: SalesQuoteData = { ...draftB, sellingLines: [{ ...line("Ocean freight", 1500), inAllIn: undefined }, line("BAF", 310)] };
    const { patch } = rebaseChanges(serverBase, unsavedChanges(serverBase, pageB), latest);
    expect(patch.sellingLines).toEqual([line("Ocean freight", 1665), line("BAF", 310)]);
  });

  // Until now a list with a line added or removed on either side went back whole as this page had it,
  // which silently dropped a colleague's new line (SA30-5050).
  const rebased = (before: CostLine[], mine: CostLine[], theirs: CostLine[]) => {
    const { patch, both } = rebaseChanges({ buyingLines: before }, { buyingLines: mine }, { buyingLines: theirs });
    return { lines: patch.buyingLines, both };
  };
  const [ocean, baf, thc] = [line("Ocean freight", 1500), line("BAF", 300), line("THC", 100)];

  it("keeps a line the colleague added beside one changed or added here", () => {
    expect(rebased([ocean], [line("Ocean freight", 1450)], [ocean, thc])).toEqual({ lines: [line("Ocean freight", 1450), thc], both: [] });
    expect(rebased([ocean, baf], [ocean, baf, line("Docs", 40)], [ocean, thc, baf])).toEqual({ lines: [ocean, thc, baf, line("Docs", 40)], both: [] });
    // The first line of a quote, entered in both tabs; the very same one goes on once.
    expect(rebased([], [thc], [ocean])).toEqual({ lines: [thc, ocean], both: [] });
    expect(rebased([ocean], [ocean, thc], [ocean, thc])).toEqual({ lines: [ocean, thc], both: [] });
  });

  it("removes what was removed on either side, and nothing the other side changed", () => {
    expect(rebased([ocean, baf, thc], [ocean, thc], [line("Ocean freight", 1600), baf, thc])).toEqual({ lines: [line("Ocean freight", 1600), thc], both: [] });
    expect(rebased([ocean, baf, thc], [ocean, baf, line("THC", 120)], [baf, thc])).toEqual({ lines: [baf, line("THC", 120)], both: [] });
    expect(rebased([ocean, baf], [ocean], [ocean, line("BAF", 320)])).toEqual({ lines: [ocean, line("BAF", 320)], both: [] });
    expect(rebaseChanges({ buyingLines: [ocean, baf] }, { buyingLines: [ocean] }, { buyingLines: [ocean, line("BAF", 320)] }).kept).toEqual(["Buying BAF"]);
    expect(rebased([ocean, baf], [ocean, line("BAF", 320)], [ocean])).toEqual({ lines: [ocean, line("BAF", 320)], both: ["Buying BAF"] });
  });

  it("names a line both sides changed: it is as it was changed here", () => {
    expect(rebased([ocean, baf], [ocean, line("BAF", 310)], [ocean, line("BAF", 290)])).toEqual({ lines: [ocean, line("BAF", 310)], both: ["Buying BAF"] });
    expect(rebased([ocean, baf], [ocean, line("BAF", 310)], [ocean, line("BAF", 310)]).both).toEqual([]);
  });

  it("leaves every other key as it was changed here", () => {
    expect(rebaseChanges({ commodity: "A" }, { commodity: "B" }, { commodity: "A" })).toEqual({ patch: { commodity: "B" }, both: [], kept: [], twice: [] });
    // Changed there too: said.
    expect(rebaseChanges({ customerPhone: "1" }, { customerPhone: "2" }, { customerPhone: "3" })).toEqual({ patch: { customerPhone: "2" }, both: ["customer phone"], kept: [], twice: [] });
  });
});

// The review of 22 Dec 2026: what the two pages did to the same charge or container was put on beside each other.
describe("rebaseChanges of one charge changed on both sides", () => {
  const sell = (amount: number, pairId: string): CostLine => ({ ...line("THC", amount), pairId });

  it("has a buying line's selling line once, as it was made here", () => {
    const base: SalesQuoteData = { buyingLines: [sell(100, "p1")], sellingLines: [] };
    expect(rebaseChanges(base, { sellingLines: [sell(150, "p1")] }, { ...base, sellingLines: [sell(160, "p1")] })).toEqual({
      patch: { sellingLines: [sell(150, "p1")] }, both: ["Selling THC"], kept: [], twice: [],
    });
  });

  it("knows it is one charge when each page named the buying line its own way", () => {
    const base: SalesQuoteData = { buyingLines: [line("THC", 100)], sellingLines: [] };
    const page = (pairId: string, amount: number): SalesQuoteData => ({ buyingLines: [sell(100, pairId)], sellingLines: [sell(amount, pairId)] });
    const { patch, both } = rebaseChanges(base, page("here", 150), page("there", 160));
    expect(patch).toEqual({ buyingLines: [sell(100, "there")], sellingLines: [sell(150, "there")] });
    expect(both).toEqual(["Selling THC"]);
  });

  it("has the heavy pieces' surcharge once", () => {
    const heavy = (n: number, amount: number): CostLine => ({ ...line("Handling", amount), description: `heavy pieces (${n}×)`, pairId: "heavy-pieces" });
    const { patch, both } = rebaseChanges({ buyingLines: [line("THC", 100)] }, { buyingLines: [line("THC", 100), heavy(3, 300)] }, { buyingLines: [line("THC", 100), heavy(2, 200)] });
    expect(patch.buyingLines).toEqual([line("THC", 100), heavy(3, 300)]);
    expect(both).toHaveLength(1);
  });

  it("takes the colleague's whole tariff off where another was picked here on the same line", () => {
    const pick = (ref: string, prices: [string, number][]): CostLine[] =>
      prices.map(([type, amount], i) => ({ ...line("Ocean freight", amount), description: `Ocean freight ${type}`, tariffRef: ref, pickId: `pick-${ref}`, ...(i ? {} : { pairId: "p" }) }));
    const empty: CostLine = { ...line("Ocean freight", 0), pairId: "p" };
    const here = pick("ocean:a:1", [["20' DC", 1000], ["40' HC", 2000]]);
    const there = [...pick("ocean:b:1", [["20' DC", 1100], ["40' HC", 2100]]), line("Docs", 40)];
    const { patch, both } = rebaseChanges({ buyingLines: [empty] }, { buyingLines: here }, { buyingLines: there });
    expect(patch.buyingLines).toEqual([...here, line("Docs", 40)]);
    expect(both).toHaveLength(1);
  });

  it("says that a charge of one name was added on both sides, which may be one charge twice", () => {
    const { patch, twice } = rebaseChanges({ buyingLines: [] }, { buyingLines: [line("THC", 100)] }, { buyingLines: [line("THC", 120)] });
    expect(patch.buyingLines).toHaveLength(2);
    expect(twice).toEqual(["Buying THC"]);
  });

  it("names the charge a colleague put in the place of a line changed here, and does not take one for another by its place", () => {
    const [trucking, fee] = [line("Trucking", 300), line("B/L fee", 50)];
    expect(rebaseChanges({ buyingLines: [trucking] }, { buyingLines: [line("Trucking", 350)] }, { buyingLines: [fee] }).both).toEqual(["Buying Trucking (B/L fee there)"]);
    // Their pairIds say they are two charges: both stay.
    const own = { ...line("Trucking", 350), pairId: "t" };
    const { patch } = rebaseChanges({ buyingLines: [{ ...trucking, pairId: "t" }] }, { buyingLines: [own] }, { buyingLines: [{ ...fee, pairId: "f" }] });
    expect(patch.buyingLines).toEqual(expect.arrayContaining([own, { ...fee, pairId: "f" }]));
  });
});

describe("rebaseChanges of a container line", () => {
  const box = (weight: number, id?: string) => ({ type: "40' HC", qty: 2, weight, ...(id ? { id } : {}) });
  const other = { type: "40' HC", qty: 1, weight: 9000 };
  const freight = (ids: string[], amount: number): CostLine => ({ ...line("Ocean freight", amount), basis: "container", containerType: "40' HC", containerLines: ids });
  const base: SalesQuoteData = { containers: [box(10000), other], buyingLines: [] };

  it("keeps the name a colleague's tariff counts it by: the freight does not go to 0", () => {
    const latest: SalesQuoteData = { containers: [box(10000, "c1"), other], buyingLines: [freight(["c1"], 4000)] };
    expect(rebaseChanges(base, { containers: [box(12000), other] }, latest)).toEqual({ patch: { containers: [box(12000, "c1"), other] }, both: [], kept: [], twice: [] });
  });

  it("has one name for it when a tariff was picked for it on both sides, and the lines of both count it", () => {
    const latest: SalesQuoteData = { containers: [box(10000, "there"), other], buyingLines: [{ ...freight(["there"], 90), type: "BAF", description: "BAF" }] };
    const { patch } = rebaseChanges(base, { containers: [box(10000, "here"), other], buyingLines: [freight(["here"], 4000)] }, latest);
    expect(patch.containers).toEqual([box(10000, "there"), other]);
    expect(patch.buyingLines!.map((l) => l.containerLines)).toEqual([["there"], ["there"]]);
  });

  it("keeps a tariff's name given here beside the weight a colleague changed", () => {
    const { patch, both } = rebaseChanges(base, { containers: [box(10000, "here"), other], buyingLines: [freight(["here"], 4000)] }, { ...base, containers: [box(11000), other] });
    expect(patch.containers).toEqual([box(11000, "here"), other]);
    expect(both).toEqual([]);
  });
});

describe("asData (SAL#31)", () => {
  it("reads a cost line stored without its type as one with none, and keeps any other document as it is", () => {
    const stored = { buyingLines: [{ description: "X", currency: "EUR", amount: 1 }], sellingLines: [line("THC", 5)] };
    const data = asData(stored);
    expect(data.buyingLines).toEqual([{ description: "X", currency: "EUR", amount: 1, type: "" }]);
    expect(data.sellingLines).toEqual(stored.sellingLines);
    const whole = { sellingLines: [line("THC", 5)] };
    expect(asData(whole)).toBe(whole);
  });
});
