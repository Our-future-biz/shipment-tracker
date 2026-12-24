import { describe, expect, it } from "vitest";
import { linesUnchecked, missingAfterPick, missingTitle, shownTariffMissing, withoutMissing } from "./tariffMissing";
import type { CostLine, TariffMissing } from "./types";

const removed: TariffMissing = { ref: "collection:v1", kind: "collection", name: "Delivery 252 61 → 602 00", why: "removed", reason: "Its tariff is no longer valid" };
const unchecked: TariffMissing = { ref: "rail:v1:r1", kind: "rail", name: "Rail Hamburg → Brno", why: "unchecked", reason: "Its tariff could not be priced again" };
const road: TariffMissing = { ref: "trucking:v1:EXPRESS", kind: "road", name: "Road transport", why: "removed", reason: "No price" };
const line = (tariffRef?: string): CostLine => ({ type: "x", description: "", currency: "EUR", amount: 1, tariffRef });

describe("transport left without a price overnight (owner's decision 9)", () => {
  it("is told of while it is missing, its kept lines marked", () => {
    const data = { tariffMissing: [removed, unchecked, road], buyingLines: [line(), line("rail:v1:r1")] };
    expect(shownTariffMissing(data)).toEqual([removed, unchecked, road]);
    expect(linesUnchecked(data)).toEqual([1]);
    expect(shownTariffMissing({ ...data, buyingLines: [line("trucking:v2:EXPRESS")] })).toEqual([removed]);
    expect(shownTariffMissing({})).toEqual([]);
    expect(missingTitle(removed)).toContain("was taken off the quote");
    expect(missingTitle(unchecked)).toContain("has no price for today");
  });

  it("goes when the user dismisses it", () => {
    expect(withoutMissing({ tariffMissing: [removed, road] }, removed)).toEqual([road]);
    expect(withoutMissing({ tariffMissing: [removed] }, removed)).toBeUndefined();
  });

  const blank = line();
  const delivery: CostLine = { ...line("collection:v2"), description: "Delivery 252 61 → 702 00" };

  it("goes when that transport is priced again, not when another is", () => {
    const data = { tariffMissing: [removed, unchecked], buyingLines: [line("rail:v1:r1")] };
    expect(missingAfterPick(data, "collection", blank, delivery, [line("rail:v1:r1"), delivery])).toEqual({ tariffMissing: [unchecked] });
    expect(missingAfterPick(data, "rail", line("rail:v1:r1"), line("rail:v2:r2"), [line("rail:v2:r2")])).toEqual({ tariffMissing: [removed] });
    expect(missingAfterPick({ buyingLines: [] }, "rail", blank, line("rail:v2:r2"), [])).toEqual({});
  });

  it("goes one per pick, of collections the one of the same leg", () => {
    const pickup: TariffMissing = { ...removed, ref: "collection:v3", name: "Collection 602 00 → 252 61" };
    expect(missingAfterPick({ tariffMissing: [pickup, removed] }, "collection", blank, delivery, [delivery])).toEqual({ tariffMissing: [pickup] });
    expect(missingAfterPick({ tariffMissing: [pickup] }, "collection", blank, delivery, [delivery])).toEqual({ tariffMissing: [pickup] });
    const trains = [{ ...unchecked, why: "removed" as const, name: "Rail A" }, { ...unchecked, why: "removed" as const, name: "Rail B" }];
    const priced = line("rail:v2:r2");
    expect(missingAfterPick({ tariffMissing: trains }, "rail", blank, priced, [priced])).toEqual({ tariffMissing: [trains[1]] });
    expect(missingAfterPick({ tariffMissing: trains }, "rail", blank, { ...priced, description: "Rail B" }, [priced])).toEqual({ tariffMissing: [trains[0]] });
    // Another tariff on a line that had one brings back nothing that was taken off.
    expect(missingAfterPick({ tariffMissing: trains }, "rail", line("rail:v0:r0"), priced, [priced])).toEqual({ tariffMissing: trains });
  });

  it("is told of each pick of one tariff by itself", () => {
    const of = (pickId: string | undefined, to: string): CostLine => ({ ...line("collection:v1"), description: `Delivery 252 61 → ${to}`, ...(pickId ? { pickId } : {}) });
    const told = (l: CostLine): TariffMissing => ({ ref: "collection:v1", kind: "collection", name: l.description, why: "unchecked", reason: "No rate", ...(l.pickId ? { pickId: l.pickId } : {}) });
    const [a, b] = [of("a", "602 00"), of("b", "702 00")];
    expect(linesUnchecked({ tariffMissing: [told(b)], buyingLines: [a, b] })).toEqual([1]);
    expect(shownTariffMissing({ tariffMissing: [told(a), told(b)], buyingLines: [b] })).toEqual([told(b)]);
    // Priced again, also from the same tariff.
    const again = { ...a, amount: 5 };
    expect(missingAfterPick({ tariffMissing: [told(a), told(b)] }, "collection", a, again, [again, b])).toEqual({ tariffMissing: [told(b)] });
    // Lines from before picks were told apart: by the name.
    const [c, d] = [of(undefined, "602 00"), of(undefined, "702 00")];
    const priced = { ...c, tariffRef: "collection:v2", pickId: "n" };
    expect(missingAfterPick({ tariffMissing: [told(c), told(d)] }, "collection", c, priced, [priced, d])).toEqual({ tariffMissing: [told(d)] });
    expect(missingAfterPick({ tariffMissing: [told(c)] }, "collection", c, priced, [priced, { ...c }])).toEqual({ tariffMissing: [told(c)] });
  });
});
