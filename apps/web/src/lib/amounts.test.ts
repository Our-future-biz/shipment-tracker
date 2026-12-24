import { describe, expect, it } from "vitest";
import { amountSearchText, amountsText, sumAmounts } from "./amounts";

describe("amounts per currency", () => {
  it("writes amounts per currency, never one total", () => {
    expect(amountsText([{ currency: "EUR", amount: 1200 }, { currency: "USD", amount: 300.5 }])).toBe("1,200 EUR · 300.50 USD");
    expect(amountsText([])).toBe("—");
  });

  it("adds amounts up per currency, largest first", () => {
    expect(sumAmounts([[{ currency: "EUR", amount: 0.1 }], [{ currency: "EUR", amount: 0.2 }, { currency: "USD", amount: 5 }]])).toEqual([
      { currency: "USD", amount: 5 },
      { currency: "EUR", amount: 0.3 },
    ]);
  });

  it("gives a column filter every way an amount is typed", () => {
    const text = amountSearchText("−1,234,500.50 CZK · 300 EUR");
    for (const t of ["−1,234,500.50", "-1,234,500.50", "-1234500.50", "1 234 500.50", "300 EUR"]) expect(text).toContain(t);
  });
});
