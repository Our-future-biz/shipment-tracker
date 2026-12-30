import { describe, expect, it } from "vitest";
import { countedTwiceItems, sameCostTwice, type CountedTwiceRow } from "../lib/countedTwice";

// Council Outlay 17, D5: past jobs carrying one cost twice, told and not corrected.
const row = (id: string, over: Partial<CountedTwiceRow>): CountedTwiceRow => ({
  id, shipmentId: "s1", category: "ocean_freight", vendor: "MSC", invoiceNumber: "", estQty: null, estAmount: null, estCurrency: "EUR", realQty: null, realAmount: null, realCurrency: "EUR", sourceMasterJobRef: null, ...over,
});
const share = (over: Partial<CountedTwiceRow> = {}) => row("share", { sourceMasterJobRef: "master:mj:l1", estAmount: "600.00", ...over });
const own = (over: Partial<CountedTwiceRow> = {}) => row("own", { realAmount: "500.00", invoiceNumber: "MSC-1", ...over });

describe("a shipment's own real cost beside its part of the master job's", () => {
  it("may be the same cost while the part is an estimate, or when both are one invoice", () => {
    expect(sameCostTwice(share(), own())).toBe(true);
    expect(sameCostTwice(share({ realAmount: "480.00", invoiceNumber: "msc -1" }), own())).toBe(true);
  });

  it("may be it when one of them names no invoice and they come to the same", () => {
    expect(sameCostTwice(share({ realAmount: "250.00", realQty: "2" }), own())).toBe(true);
    expect(sameCostTwice(share({ realAmount: "480.00" }), own())).toBe(false);
    expect(sameCostTwice(share({ realAmount: "500.00", realCurrency: "USD" }), own())).toBe(false);
  });

  it("is another cost: of another invoice, of another charge, a credit, or nothing", () => {
    expect(sameCostTwice(share({ realAmount: "500.00", invoiceNumber: "MSC-2" }), own())).toBe(false);
    expect(sameCostTwice(share(), own({ category: "customs" }))).toBe(false);
    expect(sameCostTwice(share({ category: "" }), own({ category: "" }))).toBe(false);
    expect(sameCostTwice(share(), own({ realAmount: "-50.00" }))).toBe(false);
    expect(sameCostTwice(share(), own({ realQty: "0" }))).toBe(false);
    expect(sameCostTwice(share({ estAmount: null }), own())).toBe(false);
    expect(sameCostTwice(share({ realAmount: "0" }), own())).toBe(false);
  });

  it("is told once per shipment and charge, with every amount on either side", () => {
    const [a, b] = [share(), share({ id: "share 2", sourceMasterJobRef: "master:mj:l2", estAmount: "50.00", estQty: "2" })];
    const [x, y] = [own(), own({ id: "own 2", realAmount: "20.00", invoiceNumber: "MSC-9" })];
    const customs = { share: share({ id: "c", category: "customs" }), own: own({ id: "d", category: "customs" }) };
    const items = countedTwiceItems([{ share: a, own: x }, { share: a, own: y }, { share: b, own: x }, { share: b, own: y }, customs, { share: share({ id: "e", shipmentId: "s2" }), own: own({ id: "f", shipmentId: "s2" }) }]);
    expect(items.map((i) => [i.masterJobId, i.shipmentId, i.category])).toEqual([["mj", "s1", "ocean_freight"], ["mj", "s1", "customs"], ["mj", "s2", "ocean_freight"]]);
    expect(items[0]!.shares).toEqual([
      { amount: "600.00", currency: "EUR", estimate: true, vendor: "MSC", invoiceNumber: "" },
      { amount: "100.00", currency: "EUR", estimate: true, vendor: "MSC", invoiceNumber: "" },
    ]);
    expect(items[0]!.own.map((o) => [o.amount, o.invoiceNumber])).toEqual([["500.00", "MSC-1"], ["20.00", "MSC-9"]]);
  });
});
