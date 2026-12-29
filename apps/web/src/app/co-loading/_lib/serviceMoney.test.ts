import { describe, expect, it } from "vitest";
import { rebase, startFrom } from "./meanwhile";
import { moneyForm, moneyNowWords, moneyRequest } from "./serviceMoney";

describe("Money settings' dialog", () => {
  const stored = { defaultBoxCosts: [{ kind: "ocean" as const, amount: 2100, currency: "USD", note: "tariff" }], minEarningPerWm: 85.5 };

  it("shows what is stored, the rest empty, and sends it back the same", () => {
    const form = moneyForm(stored);
    expect(form.ocean).toEqual({ kind: "ocean", amount: 2100, currency: "USD", note: "tariff" });
    expect(form.origin).toEqual({ kind: "origin", amount: null, currency: "EUR", note: "" });
    expect(moneyRequest(form)).toEqual({ defaultBoxCosts: [form.origin, form.ocean, form.destination], minEarningPerWm: 85.5 });
    expect(moneyRequest(moneyForm(null))).toEqual({ defaultBoxCosts: null, minEarningPerWm: null });
    expect(moneyRequest({ ...moneyForm(null), floor: 0 }).minEarningPerWm).toBeNull();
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
