import { describe, expect, it } from "vitest";
import { movedOn } from "../lib/lineWas";

describe("the parts of a line someone else changed (fault 292)", () => {
  const now = { amount: "11000.00", qty: null as string | null, description: "0123" };

  it("compares amounts as numbers and texts as they are, only the parts that were told", () => {
    expect(movedOn(now, { amount: "11000" })).toEqual([]);
    expect(movedOn(now, { amount: "10000.00" })).toEqual(["amount"]);
    expect(movedOn(now, { description: "123" })).toEqual(["description"]);
    expect(movedOn(now, {})).toEqual([]);
  });

  it("tells none from a value, both ways", () => {
    expect(movedOn(now, { qty: null })).toEqual([]);
    expect(movedOn(now, { qty: "1" })).toEqual(["qty"]);
    expect(movedOn<{ amount: string | null }>(now, { amount: null })).toEqual(["amount"]);
  });

  it("reads old stored forms as what they are: a category's words, blanks around a text, null or nothing", () => {
    const old: Record<string, string | null> = { category: "Road freight", description: " THC ", vendor: "", vatCode: null, currency: "CZK", amount: "0.00", qty: null };
    expect(movedOn(old, { category: "road_freight", description: "THC", vendor: null, vatCode: "", currency: "CZK", amount: "0", qty: "" })).toEqual([]);
    expect(movedOn(old, { category: "Road freight" }, { category: "customs_clearance" })).toEqual([]);
    expect(movedOn(old, { category: "ocean_freight", vendor: "MSC", vatCode: "S21", amount: null, qty: "0" })).toEqual(["category", "vendor", "vatCode", "amount", "qty"]);
    // Words that are no charge of the catalogue are kept as typed.
    expect(movedOn({ category: "Our own thing" }, { category: "Our own thing" })).toEqual([]);
  });

  it("is no conflict when the line already is what is being saved", () => {
    expect(movedOn(now, { amount: "10000.00" }, { amount: "11000" })).toEqual([]);
    expect(movedOn(now, { amount: "10000.00" }, { amount: "12000" })).toEqual(["amount"]);
  });
});
