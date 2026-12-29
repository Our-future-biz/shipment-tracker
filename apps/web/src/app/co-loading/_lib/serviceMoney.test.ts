import { describe, expect, it } from "vitest";
import { rebase, startFrom } from "./meanwhile";
import { moneyForm, moneyNowWords, moneyProblem, moneyRequest } from "./serviceMoney";

describe("Money settings' dialog", () => {
  const stored = { defaultBoxCosts: [{ kind: "ocean" as const, amount: 2100, currency: "USD", note: "tariff" }], minEarningPerWm: 85.5 };

  it("shows what is stored, the rest empty, and sends it back the same", () => {
    const form = moneyForm(stored);
    expect(form.ocean).toEqual({ kind: "ocean", amount: 2100, currency: "USD", note: "tariff" });
    expect(form.origin).toEqual({ kind: "origin", amount: null, currency: "EUR", note: "" });
    expect(moneyRequest(form)).toEqual({ defaultBoxCosts: [form.origin, form.ocean, form.destination], minEarningPerWm: 85.5 });
    expect(moneyRequest(moneyForm(null))).toEqual({ defaultBoxCosts: null, minEarningPerWm: null });
  });

  it("keeps a note typed without an amount, and none of a blank one", () => {
    const form = moneyForm(null);
    const noted = { ...form, origin: { ...form.origin, note: "per tariff" } };
    expect(moneyRequest(noted).defaultBoxCosts).toEqual([noted.origin, form.ocean, form.destination]);
    expect(moneyRequest({ ...form, origin: { ...form.origin, note: "  " } }).defaultBoxCosts).toBeNull();
  });

  it("refuses a minimum of 0 or below and figures out of range in words, never saving them as none or as the limit", () => {
    const form = moneyForm(stored);
    expect(moneyProblem(form)).toBeNull();
    expect(moneyProblem(moneyForm(null))).toBeNull();
    for (const floor of [0, -5]) expect(moneyProblem({ ...form, floor })).toBe("The minimum earning per W/M must be more than 0, or left empty for none.");
    expect(moneyProblem({ ...form, floor: 100000 })).toBe("The minimum earning per W/M is too large.");
    const ocean = (amount: number) => moneyProblem({ ...form, ocean: { ...form.ocean, amount } });
    expect(ocean(0)).toBeNull();
    expect(ocean(-1)).toBe("Ocean Freight: give an amount of 0 or more.");
    expect(ocean(100_000_000)).toBe("Ocean Freight: the amount is too large.");
  });

  it("keeps what was typed over a colleague's change, and says theirs", () => {
    const e = startFrom(moneyForm(stored));
    const now = moneyForm({ defaultBoxCosts: [{ kind: "ocean", amount: 2200.5, currency: "USD", note: "" }], minEarningPerWm: null });
    const { edited, changed } = rebase({ ...e, form: { ...e.form, floor: 90 } }, now);
    expect(edited.form.floor).toBe(90);
    expect(edited.form.ocean.amount).toBe(2200.5);
    expect(changed.map((k) => moneyNowWords(now, k))).toEqual(["Ocean Freight is now 2,200.50 USD", "Minimum earning per W/M is now none"]);
  });
});
