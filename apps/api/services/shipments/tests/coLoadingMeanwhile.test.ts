import { describe, expect, it } from "vitest";
import { changedMeanwhileWords, moneyDiffers, serviceDiffers, stepsDiffer, transitDiffers } from "../lib/coLoadingMeanwhile";

// What a save of a service or of the settings is judged by when somebody changed it since the dialog opened.
describe("changed since the dialog showed it", () => {
  const service = { name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl", origin: "Shanghai (CNSHA)", destination: "", note: "" };

  it("a service: any field of its form", () => {
    expect(serviceDiffers(service, service)).toBe(false);
    // A field the form leaves out is empty.
    const { destination: _d, note: _n, ...short } = service;
    expect(serviceDiffers(service, short)).toBe(false);
    for (const field of Object.keys(service)) expect(serviceDiffers(service, { ...service, [field]: "other" }), field).toBe(true);
  });

  it("transit days: either figure, and none is not 0", () => {
    expect(transitDiffers({ transitDays: 18, hubDays: null }, { transitDays: 18, hubDays: null })).toBe(false);
    expect(transitDiffers({ transitDays: 18, hubDays: 0 }, { transitDays: 18, hubDays: null })).toBe(true);
    expect(transitDiffers({ transitDays: 20, hubDays: 3 }, { transitDays: 18, hubDays: 3 })).toBe(true);
  });

  it("money settings: a cost or the minimum, not how they are written", () => {
    const ocean = { kind: "ocean", amount: 2100, currency: "USD", note: "" };
    expect(moneyDiffers({ defaultBoxCosts: [ocean], minEarningPerWm: "85.50" }, { defaultBoxCosts: [ocean], minEarningPerWm: 85.5 })).toBe(false);
    // Nothing stored, and three costs with no amount.
    expect(moneyDiffers({ defaultBoxCosts: null, minEarningPerWm: null }, { defaultBoxCosts: ["origin", "ocean", "destination"].map((kind) => ({ kind, amount: null, currency: "EUR", note: "" })), minEarningPerWm: null })).toBe(false);
    expect(moneyDiffers({ defaultBoxCosts: [{ ...ocean, amount: 2200 }], minEarningPerWm: null }, { defaultBoxCosts: [ocean], minEarningPerWm: null })).toBe(true);
    expect(moneyDiffers({ defaultBoxCosts: null, minEarningPerWm: "80.00" }, { defaultBoxCosts: null, minEarningPerWm: null })).toBe(true);
  });

  it("a checklist: a step more, another one, or another order", () => {
    expect(stepsDiffer(["A", "B"], ["A", "B"])).toBe(false);
    for (const other of [["A"], ["A", "C"], ["B", "A"]]) expect(stepsDiffer(["A", "B"], other)).toBe(true);
  });

  it("is said with who changed it, where that is kept", () => {
    expect(changedMeanwhileWords("This service was")).toMatch(/^This service was changed meanwhile\. Nothing was saved/);
    expect(changedMeanwhileWords("The money settings of this service were", "Eva Malá")).toMatch(/^The money settings of this service were changed meanwhile by Eva Malá\. /);
  });
});
