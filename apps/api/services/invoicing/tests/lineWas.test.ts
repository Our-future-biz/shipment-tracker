import { describe, expect, it } from "vitest";
import { movedOn } from "../lib/lineWas";
import { changedNow } from "../lib/masterJobCostWas";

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

describe("what a master job's cost line has now, in words (fault 5)", () => {
  it("names only what the screen showed otherwise", () => {
    const now = { category: "ocean_freight", description: "", vendor: "MSC", estQty: "2.00", estAmount: "300.00", estCurrency: "EUR", realAmount: null, realCurrency: "EUR", splitMethod: "shipment" as const, inSplit: false, excludedShipmentIds: ["s1"] };
    expect(changedNow(now, { vendor: "MSC", estAmount: "300", inSplit: false })).toBe("");
    expect(changedNow(now, { vendor: "Maersk", description: "THC", estAmount: "250.00", realAmount: "100.00" })).toBe('Description none, Vendor "MSC", Est. Amount 300.00 EUR × 2, Real Cost none');
    expect(changedNow(now, { splitMethod: "wm", inSplit: true, excludedShipmentIds: [] })).toBe("Split Per shipment, In split not ticked, other shipments ticked in its split");
  });

  it("says what became of the supplier when only its link changed", () => {
    const line = (supplierCustomerId: string | null) => ({ vendor: "MSC", supplierCustomerId });
    expect(changedNow(line("c1"), line(null))).toBe('Vendor "MSC", linked to the Customer Database');
    expect(changedNow(line("c2"), line("c1"))).toBe('Vendor "MSC", linked to another supplier of the Customer Database');
    expect(changedNow(line(null), line("c1"))).toBe('Vendor "MSC", no longer linked to the Customer Database');
    expect(changedNow(line("c2"), { ...line("c1"), vendor: "Maersk" })).toBe('Vendor "MSC"');
  });
});
