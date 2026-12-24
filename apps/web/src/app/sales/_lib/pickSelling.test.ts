import { describe, expect, it } from "vitest";
import { markupOf, profitPerContainer, sellingAfterOffer, sellingAfterPick, sellingQuestion, sellingQuestionOf, sellingRepriced, soldOf, withPickSettings, withSold } from "./pickSelling";
import type { TariffPick } from "./tariffQuote";
import type { CostLine } from "./types";

const delivery = (to: string, amount: number, patch: Partial<CostLine> = {}): CostLine => ({ type: "Delivery", description: `Delivery 252 61 → ${to}`, currency: "CZK", amount, tariffRef: "collection:v1", pairId: "p", ...patch });
const sold = (description: string, patch: Partial<CostLine> = {}): CostLine => ({ type: "Delivery", description, currency: "CZK", amount: 1200, pairId: "p", ...patch });

describe("the selling line after another pick (owner's decision 5)", () => {
  const before = delivery("602 00", 1000);
  const after = delivery("702 00", 1500);

  it("names the new route while its text was the tariff's, and keeps one typed by the user", () => {
    expect(sellingAfterPick([sold(before.description!)], before, after)).toEqual([sold(after.description!)]);
    expect(sellingAfterPick([sold("Delivery to your door")], before, after)).toBeNull();
    const typed = { ...before, description: "Delivery to your door" };
    expect(sellingAfterPick([sold("Delivery to your door")], typed, after)).toBeNull();
  });

  it("is asked about once its buying price changed, with the markup it had", () => {
    const selling = [sold(before.description!)];
    expect(sellingQuestion(before, after, selling)).toEqual({ ask: "change", index: 0 });
    expect(sellingQuestion(before, { ...after, amount: 1000 }, selling)).toBeNull();
    expect(markupOf(before, selling[0]!)).toBeCloseTo(20);
    expect(markupOf(before, { ...selling[0]!, currency: "EUR" })).toBeNull();
    expect(sellingRepriced({ ...selling[0]!, value: 1 }, { type: "Delivery", description: "x", currency: "CZK", amount: 1800, value: 1 })).toEqual({ ...sold(before.description!), amount: 1800, value: 1 });
  });

  it("is offered to a line that had no price yet and is not sold", () => {
    expect(sellingQuestion({ ...before, amount: 0 }, after, [])).toEqual({ ask: "add" });
    expect(sellingQuestion(before, after, [])).toBeNull();
    expect(sellingQuestion(undefined, after, [])).toBeNull();
  });
});

describe("the profit after a pick (owner's decision 6)", () => {
  const freight = (containerType: string, qty: number, patch: Partial<CostLine> = {}): CostLine => ({ type: "Ocean freight", description: "Ocean freight", chargeCode: "ocean_freight", currency: "EUR", amount: 1000 * qty, basis: "container", containerType, qty, unitPrice: 1000, ...patch });
  const picked = (lines: CostLine[], removed: number[] = []): TariffPick => ({ lines, removed, at: 0, count: lines.length });
  const totalProfit = (lines: readonly CostLine[]) => lines.reduce((sum, l) => sum + l.chargeProfit!.value! * l.qty!, 0);

  it("entered once for the shipment stays that sum over its containers", () => {
    const whole: CostLine = { type: "Ocean freight", description: "", currency: "EUR", amount: 0, chargeProfit: { mode: "sum", value: 100 } };
    const { lines } = withPickSettings(picked([freight("20' DC", 1, { chargeProfit: whole.chargeProfit }), freight("40' HC", 2, { chargeProfit: whole.chargeProfit })]), [whole], 0);
    expect(totalProfit(lines)).toBeCloseTo(100, 2);
  });

  it("shares the odd cents where a line can take them", () => {
    expect(profitPerContainer(100, [1, 2])).toEqual([33.34, 33.33]);
    expect(profitPerContainer(90, [1, 2])).toEqual([30, 30]);
    expect(profitPerContainer(100, [3])).toEqual([33.33]);
    expect(profitPerContainer(-100, [1, 1])).toEqual([-50, -50]);
    expect(profitPerContainer(100, [0])).toEqual([0]);
  });

  it("in % stays the same %", () => {
    const whole: CostLine = { type: "Ocean freight", description: "", currency: "EUR", amount: 0, chargeProfit: { mode: "percent", value: 10 } };
    const { lines } = withPickSettings(picked([freight("20' DC", 1, { chargeProfit: whole.chargeProfit })]), [whole], 0);
    expect(lines[0]!.chargeProfit).toEqual({ mode: "percent", value: 10 });
  });

  it("stays each container type's own when the tariff is picked again", () => {
    const before = [freight("20' DC", 1, { chargeProfit: { mode: "sum", value: 50 }, pairId: "a" }), freight("40' HC", 2, { chargeProfit: { mode: "sum", value: 80 }, pairId: "b" })];
    const copied = { chargeProfit: before[0]!.chargeProfit };
    const pick = withPickSettings(picked([freight("40' HC", 2, { ...copied, pairId: "a" }), freight("20' DC", 1, copied), freight("45' HC", 1, copied)], [1]), before, 0);
    expect(pick.lines.map((l) => [l.containerType, l.chargeProfit?.value, l.pairId])).toEqual([["40' HC", 80, "b"], ["20' DC", 50, "a"], ["45' HC", 50, undefined]]);
  });
});

describe("two lines of one container type, picked again", () => {
  const rail = (containerLines: string[], qty: number, value: number | undefined, pairId?: string, containerType = "20' DC"): CostLine => ({
    type: "Inland container haulage", description: "", currency: "EUR", amount: 330 * qty, basis: "container", containerType, containerLines, qty, unitPrice: 330,
    ...(value === undefined ? {} : { chargeProfit: { mode: "sum", value } }), ...(pairId ? { pairId } : {}),
  });
  const kept = (pick: TariffPick) => pick.lines.map((l) => [l.containerType, l.chargeProfit?.value, l.pairId]);

  it.each([0, 1])("keep their own profit and pairing, whichever of them it was picked on (%i)", (index) => {
    const before = [rail(["a"], 3, 50, "p1"), rail(["b"], 2, 150, "p2")];
    const copied = before[index]!;
    const again = [rail(["a"], 3, copied.chargeProfit!.value, copied.pairId), rail(["b"], 2, copied.chargeProfit!.value)];
    expect(kept(withPickSettings({ lines: again, removed: [1 - index], at: 0, count: 2 }, before, index))).toEqual([["20' DC", 50, "p1"], ["20' DC", 150, "p2"]]);
    // Offered the other way round, each still goes by its containers.
    expect(kept(withPickSettings({ lines: [...again].reverse(), removed: [1 - index], at: 0, count: 2 }, before, index))).toEqual([["20' DC", 150, "p2"], ["20' DC", 50, "p1"]]);
  });

  it("are the same type written 40' GP or 40' DC", () => {
    const before = [rail(["a"], 1, 100, "p1", "40' GP"), rail(["b"], 1, 50, "p2", "20' GP")];
    const again = [rail(["a"], 1, 100, "p1", "40' DC"), rail(["b"], 1, 100, undefined, "20' DC")];
    expect(kept(withPickSettings({ lines: again, removed: [1], at: 0, count: 2 }, before, 0))).toEqual([["40' DC", 100, "p1"], ["20' DC", 50, "p2"]]);
    expect(sellingQuestion(before[0], again[0], [{ ...before[0]!, amount: 400 }])).toBeNull();
  });
});

describe("selling after a pick of several container types", () => {
  const rail = (containerType: string, unitPrice: number, to: string, pairId?: string): CostLine => ({ type: "Inland container haulage", chargeCode: "inland_haulage", description: `Rail Hamburg → ${to} - ${containerType}`, currency: "EUR", amount: unitPrice, qty: 1, unitPrice, basis: "container", containerType, tariffRef: "rail:v1:r1", ...(pairId ? { pairId } : {}) });
  const before = [rail("20' DC", 300, "Brno", "a"), rail("40' HC", 500, "Brno", "b")];
  const selling = before.map((l) => ({ ...l, unitPrice: l.unitPrice! * 1.2, amount: l.amount * 1.2 }));

  it("goes by the line of the same pairing, not the first of the pick", () => {
    const pick: TariffPick = { lines: [rail("20' DC", 310, "Ostrava", "a"), rail("40' HC", 520, "Ostrava", "b")], removed: [0], at: 0, count: 2 };
    expect(sellingAfterOffer(selling, before, 1, pick)!.map((l) => l.description)).toEqual(["Rail Hamburg → Ostrava - 20' DC", "Rail Hamburg → Ostrava - 40' HC"]);
    expect(sellingQuestionOf(before[1], pick, selling)).toEqual({ change: 1, line: 1 });
  });

  it("goes by the container type where the lines have no pairing", () => {
    const old = before.map(({ pairId: _pairId, ...l }) => l);
    const pick: TariffPick = { lines: [rail("20' DC", 310, "Ostrava"), rail("40' HC", 520, "Ostrava")], removed: [0], at: 0, count: 2 };
    expect(sellingQuestionOf(old[1], pick, old)).toEqual({ change: 1, line: 1 });
  });

  it("asks nothing when one line for all became one per type; its selling line takes the route without a size", () => {
    const whole: CostLine = { type: "Rail", description: "Rail Hamburg → Brno", currency: "EUR", amount: 800, tariffRef: "rail:v1:r1", pairId: "a" };
    const pick: TariffPick = { lines: [rail("20' DC", 310, "Ostrava", "a"), rail("40' HC", 520, "Ostrava")], removed: [], at: 0, count: 2 };
    const sold = [{ ...whole, amount: 1000 }];
    expect(sellingQuestionOf(whole, pick, sold)).toBeNull();
    expect(sellingAfterOffer(sold, [whole], 0, pick)).toEqual([{ ...sold[0], description: "Rail Hamburg → Ostrava" }]);
  });

  it("asks once to sell all the lines a pick made of one not sold yet, its surcharges too (164)", () => {
    const blank: CostLine = { type: "Ocean freight", description: "", currency: "EUR", amount: 0 };
    const baf: CostLine = { type: "BAF", chargeCode: "fcl_baf", description: "BAF", currency: "USD", amount: 50 };
    const other: CostLine = { type: "Other", description: "Typed", currency: "EUR", amount: 9 };
    const made = [rail("20' DC", 310, "Ostrava", "a"), { ...rail("40' HC", 520, "Ostrava"), containerLines: ["x"] }, baf];
    const lines = [other, ...made];
    const pick: TariffPick = { lines, removed: [], at: 1, count: 3 };
    expect(sellingQuestionOf(blank, pick, [])).toEqual({ add: [1, 2, 3] });
    expect(sellingQuestionOf({ ...blank, amount: 100 }, pick, [])).toBeNull();
    const sold = made.map(({ pairId: _pairId, tariffRef: _ref, ...l }) => l);
    const next = withSold(lines, [other], [1, 2, 3], sold);
    expect(next.buyingLines[0]).toBe(other);
    expect(next.sellingLines.slice(1).map((l) => [l.containerType, l.containerLines])).toEqual([["20' DC", undefined], ["40' HC", ["x"]], [undefined, undefined]]);
    expect(next.sellingLines.slice(1).map((l) => l.pairId)).toEqual(next.buyingLines.slice(1).map((l) => l.pairId));
    expect(new Set(next.buyingLines.slice(1).map((l) => l.pairId)).size).toBe(3);
    expect(next.buyingLines[1]!.pairId).toBe("a");
  });

  it("asks about every line of a pick that ended the FCL layout, and replaces what the profit had made (164)", () => {
    const blank: CostLine = { type: "Inland container haulage", chargeCode: "inland_haulage", description: "", currency: "EUR", amount: 0, pairId: "a", chargeProfit: { mode: "sum", value: 100 } };
    const byProfit: CostLine = { ...blank, amount: 100, inAllIn: true };
    const rsd = (l: CostLine): CostLine => ({ ...l, currency: "RSD" });
    const lines = [rsd(rail("40' HC", 60000, "Beograd", "a")), rsd(rail("20' DC", 50000, "Beograd"))];
    const pick: TariffPick = { lines, removed: [], at: 0, count: 2 };
    expect(sellingQuestionOf(blank, pick, [byProfit], true)).toEqual({ add: [0, 1] });
    expect(sellingQuestionOf(blank, pick, [], true)).toEqual({ add: [0, 1] });
    expect(soldOf(lines, [byProfit], [0, 1])).toEqual([byProfit]);
    const next = withSold(lines, [byProfit], [0, 1], lines.map((l) => ({ ...l, amount: l.amount * 1.1 })));
    expect(next.sellingLines.map((l) => [l.containerType, l.currency])).toEqual([["40' HC", "RSD"], ["20' DC", "RSD"]]);
    expect(next.sellingLines.map((l) => l.pairId)).toEqual(next.buyingLines.map((l) => l.pairId));
    expect(next.sellingLines[0]!.inAllIn).toBe(true);
    // One line made of it: the price it has is asked about, as ever.
    expect(sellingQuestionOf(blank, { ...pick, lines: [lines[0]!], count: 1 }, [byProfit], true)).toEqual({ change: 0, line: 0 });
  });

  it("charges a changed price for the buying's containers", () => {
    expect(sellingRepriced({ ...selling[0]!, containerType: undefined }, rail("40' HC", 600, "Brno"))).toMatchObject({ containerType: "40' HC", unitPrice: 600 });
    expect(sellingRepriced(selling[0]!, { type: "x", description: "", currency: "EUR", amount: 5, basis: "lumpsum" })).not.toHaveProperty("containerType");
  });
});
