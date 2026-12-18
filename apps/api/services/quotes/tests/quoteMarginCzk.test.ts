import { describe, expect, it } from "vitest";
import { quoteMargin } from "../lib/quoteMargin";

const SHEET = { CZK: 1, EUR: 25.12 };
const czk = (amount: number) => ({ type: "Road freight", description: "", currency: "CZK", amount, tariffRef: "trucking:v1:D1" });

describe("the CZK margin of a quote in EUR whose lines are all in CZK (TRC-1867)", () => {
  it("is the CZK lines' own sums, not taken there and back through EUR", () => {
    const data = { currency: "EUR", quoteStatus: "draft", serviceType: "Road", sellingLines: [czk(1500), czk(75), czk(150)], buyingLines: [czk(1260)] };
    const m = quoteMargin(data, { today: "2026-12-15", rates: SHEET, roePct: 100 })!;
    expect(m).toMatchObject({ sellingCzk: 1725, buyingCzk: 1260, marginCzk: 465, problem: null });
    // 465 of 1,725 is 27 %: taken there and back through EUR it read 26.9 %.
    expect(m.marginPercent).toBe(27);
    // The quote's own currency is as before: each line converted and rounded to cents.
    expect(m.selling).toBe(68.67);
  });

  it("keeps the ROE % on the selling lines", () => {
    const data = { currency: "EUR", sellingLines: [czk(1000)], buyingLines: [czk(800)] };
    expect(quoteMargin(data, { today: "2026-12-15", rates: SHEET, roePct: 102 })).toMatchObject({ sellingCzk: 1020, buyingCzk: 800, marginCzk: 220 });
  });

  it("converts as before when a line is in another currency", () => {
    const data = { currency: "EUR", sellingLines: [czk(1725)], buyingLines: [{ ...czk(50), currency: "EUR" }] };
    const m = quoteMargin(data, { today: "2026-12-15", rates: SHEET, roePct: 100 })!;
    expect(m.sellingCzk).toBe(Math.round(m.selling * 25.12 * 100) / 100);
  });
});
