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
    const patch = rebaseChanges(base, changes, latest);
    expect(patch.buyingLines).toEqual(draftB.buyingLines);
    expect(patch.sellingLines).toEqual([line("Ocean freight", 1665), line("BAF", 310)]);
  });

  it("is not misled by the order of a line's keys (the server sends them sorted)", () => {
    const sorted = (l: CostLine) => Object.fromEntries(Object.entries(l).sort(([x], [y]) => x.localeCompare(y))) as CostLine;
    const serverBase: SalesQuoteData = { buyingLines: base.buyingLines!.map(sorted), sellingLines: base.sellingLines!.map(sorted) };
    const pageB: SalesQuoteData = { ...draftB, sellingLines: [{ ...line("Ocean freight", 1500), inAllIn: undefined }, line("BAF", 310)] };
    const patch = rebaseChanges(serverBase, unsavedChanges(serverBase, pageB), latest);
    expect(patch.sellingLines).toEqual([line("Ocean freight", 1665), line("BAF", 310)]);
  });

  it("puts a list back as this page had it when a line was added or removed on either side", () => {
    const added = { ...draftB, sellingLines: [...draftB.sellingLines!, line("THC", 100)] };
    expect(rebaseChanges(base, unsavedChanges(base, added), latest).sellingLines).toEqual(added.sellingLines);
    const removedThere = { ...latest, sellingLines: [line("Ocean freight", 1665)] };
    expect(rebaseChanges(base, unsavedChanges(base, draftB), removedThere).sellingLines).toEqual(draftB.sellingLines);
  });

  it("leaves every other key as it was changed here", () => {
    expect(rebaseChanges({ commodity: "A" }, { commodity: "B" }, { commodity: "C" })).toEqual({ commodity: "B" });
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
