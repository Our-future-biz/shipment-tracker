import { describe, expect, it } from "vitest";
import {
  billedOutOfSync,
  chargeOnAfter,
  housesInContainer,
  lineTooHigh,
  lineTotalCents,
  notBilled,
  masterJobRef,
  masterJobRefPrefix,
  planSoldAtCost,
  soldAtCostInSync,
  soldAtCostRows,
  shareLine,
  splitLine,
  splitRowColumns,
  splitRowsInSync,
  waivedShares,
  type CarriedShare,
  type SplitHouse,
  type SplitRowValues,
} from "../lib/masterJobSplit";

const houses: SplitHouse[] = [
  { shipmentId: "a", jobNumber: "CZ00000021", freightTon: 2 },
  { shipmentId: "b", jobNumber: "CZ00000022", freightTon: 1 },
  { shipmentId: "c", jobNumber: "CZ00000023", freightTon: 0 },
];

describe("master job cost split", () => {
  it("totals a line as amount × quantity (none counts as 1)", () => {
    expect(lineTotalCents("875.00", "2")).toBe(175000);
    expect(lineTotalCents("100", null)).toBe(10000);
    expect(lineTotalCents("", "3")).toBeNull();
  });

  it("rounds half a cent up as the screen does, whatever the binary noise (faults 123, 135)", () => {
    // 1.5 × 1.15 = 1.725; 1.75 × 59.30 = 103.775; 1.1 × 4.55 = 5.005; a credit goes the same way
    expect(lineTotalCents("1.15", "1.5")).toBe(173);
    expect(lineTotalCents("59.30", "1.75")).toBe(10378);
    expect(lineTotalCents("4.55", "1.1")).toBe(501);
    expect(lineTotalCents("-1.15", "1.5")).toBe(-173);
    // 103.78 over three: 34.60 + 34.59 + 34.59
    const shares = splitLine({ splitMethod: "shipment", estQty: null, estAmount: null, realQty: "1.75", realAmount: "59.30" }, houses);
    expect(shares.map((s) => s.real)).toEqual(["34.60", "34.59", "34.59"]);
  });

  it("knows a line too high to share out, and shares nothing of it instead of failing (faults 130, 134)", () => {
    expect(lineTooHigh("999999999999.99", "1")).toBe(false);
    expect(lineTooHigh("999999999999.99", "1.01")).toBe(true);
    expect(lineTooHigh("-999999999999.99", "2")).toBe(true);
    expect(lineTooHigh(null, "999999999999")).toBe(false);
    const line = { splitMethod: "shipment" as const, estQty: "999999999999", estAmount: "100.00", realQty: null, realAmount: null };
    expect(shareLine(line, houses)).toMatchObject({ shares: [], onNobody: 0, over: 0 });
    // The highest one allowed comes out to the cent.
    const most = splitLine({ ...line, estQty: null, estAmount: "999999999999.99" }, houses);
    expect(most.map((s) => s.est)).toEqual(["333333333333.33", "333333333333.33", "333333333333.33"]);
  });

  it("gives a cancelled shipment no part: the others share the whole line (decision 7)", () => {
    const cancelled = [houses[0]!, { ...houses[1]!, cancelled: true }, houses[2]!];
    const each = splitLine({ splitMethod: "shipment", estQty: null, estAmount: null, realQty: null, realAmount: "1080.00" }, cancelled);
    expect(each).toEqual([{ shipmentId: "a", est: null, real: "540.00" }, { shipmentId: "c", est: null, real: "540.00" }]);
    const byWm = splitLine({ splitMethod: "wm", estQty: null, estAmount: null, realQty: null, realAmount: "1080.00" }, cancelled);
    expect(byWm).toEqual([{ shipmentId: "a", est: null, real: "1080.00" }]);
  });

  it("gives a Short-shipped shipment no part either: only what sailed shares the costs (owner's decision, 31 Dec 2026)", () => {
    const behind = [houses[0]!, { ...houses[1]!, leftBehind: true }, houses[2]!];
    for (const [splitMethod, parts] of [["shipment", [["a", "540.00"], ["c", "540.00"]]], ["wm", [["a", "1080.00"]]]] as const)
      expect(splitLine({ splitMethod, estQty: null, estAmount: null, realQty: null, realAmount: "1080.00" }, behind).map((s) => [s.shipmentId, s.real])).toEqual(parts);
    // Billed before, it keeps what it was billed with; the others share the rest.
    const line = { splitMethod: "shipment" as const, estQty: null, estAmount: null, realQty: null, realAmount: "1000.00", estCurrency: "EUR", realCurrency: "EUR" };
    const carried = [{ lineId: "l", shipmentId: "b", est: null, estCurrency: "EUR", real: "333.33", realCurrency: "EUR" }];
    expect(shareLine(line, behind, { carried, billed: new Set(["b"]) }).shares.map((s) => [s.shipmentId, s.real])).toEqual([["a", "333.34"], ["c", "333.33"]]);
  });

  it("takes what a billed, then cancelled shipment carries off the line first", () => {
    const line = { splitMethod: "shipment" as const, estQty: null, estAmount: null, realQty: null, realAmount: "1000.00", estCurrency: "EUR", realCurrency: "EUR" };
    const carried = [{ lineId: "l", shipmentId: "b", est: null, estCurrency: "EUR", real: "333.33", realCurrency: "EUR" }];
    const split = shareLine(line, [houses[0]!, { ...houses[1]!, cancelled: true }, houses[2]!], { carried, billed: new Set(["b"]) });
    // 1000.00 - 333.33 = 666.67 = 333.34 + 333.33
    expect(split.shares.map((s) => [s.shipmentId, s.real])).toEqual([["a", "333.34"], ["c", "333.33"]]);
  });

  it("splits by W/M, leaving out a shipment without one, to the cent", () => {
    const shares = splitLine({ splitMethod: "wm", estQty: null, estAmount: "100.00", realQty: null, realAmount: null }, houses);
    expect(shares).toEqual([
      { shipmentId: "a", est: "66.67", real: null },
      { shipmentId: "b", est: "33.33", real: null },
    ]);
  });

  it("splits per shipment equally over every shipment of the master job", () => {
    const shares = splitLine({ splitMethod: "shipment", estQty: null, estAmount: null, realQty: "1", realAmount: "100.00" }, houses);
    expect(shares.map((s) => s.real)).toEqual(["33.34", "33.33", "33.33"]);
    expect(shares.every((s) => s.est === null)).toBe(true);
  });

  it("shares a line over the shipments left in its split only, to the cent", () => {
    const byWm = splitLine({ splitMethod: "wm", estQty: null, estAmount: null, realQty: null, realAmount: "100.00", excludedShipmentIds: ["a"] }, houses);
    expect(byWm).toEqual([{ shipmentId: "b", est: null, real: "100.00" }]);
    const each = splitLine({ splitMethod: "shipment", estQty: null, estAmount: null, realQty: null, realAmount: "100.00", excludedShipmentIds: ["b"] }, houses);
    expect(each).toEqual([
      { shipmentId: "a", est: null, real: "50.00" },
      { shipmentId: "c", est: null, real: "50.00" },
    ]);
  });

  it("gives nobody a part of a line that is not in the split", () => {
    const line = { splitMethod: "wm" as const, estQty: null, estAmount: "100.00", realQty: null, realAmount: "120.00" };
    expect(splitLine({ ...line, inSplit: false }, houses)).toEqual([]);
    expect(splitLine({ ...line, inSplit: true }, houses)).toHaveLength(2);
  });

  describe("with a part still carried by a billed shipment that left (fault 91)", () => {
    const line = { splitMethod: "shipment" as const, estQty: null, estAmount: "10000.00", estCurrency: "CZK", realQty: null, realAmount: null as string | null, realCurrency: "CZK" };
    const carried = (over: Partial<CarriedShare> = {}): CarriedShare => ({ lineId: "l", shipmentId: "gone", est: "5000.00", estCurrency: "CZK", real: null, realCurrency: "CZK", ...over });
    const left = (list: CarriedShare[]) => ({ carried: list, billed: new Set(list.map((x) => x.shipmentId)) });
    const [a, , c] = houses;

    it("shares out the rest only, so all the parts still come to the line", () => {
      expect(splitLine(line, [a!], left([carried()]))).toEqual([{ shipmentId: "a", est: "5000.00", real: null }]);
      const shares = splitLine({ ...line, estAmount: "100.00" }, houses, left([carried({ est: "33.33" })]));
      expect(shares.map((s) => s.est)).toEqual(["22.23", "22.22", "22.22"]);
      expect(33.33 + shares.reduce((sum, s) => sum + Number(s.est), 0)).toBeCloseTo(100, 6);
    });

    it("takes it off the real cost and the estimate alike, and two such shipments' parts together", () => {
      const both = { ...line, realQty: "2", realAmount: "6000.00" };
      expect(splitLine(both, [a!, c!], left([carried({ real: "4000.00" }), carried({ shipmentId: "gone2", est: "1000.00", real: "2000.00" })]))).toEqual([
        { shipmentId: "a", est: "2000.00", real: "3000.00" },
        { shipmentId: "c", est: "2000.00", real: "3000.00" },
      ]);
    });

    it("counts a part billed before the real cost came with its estimate, as that shipment does", () => {
      expect(splitLine({ ...line, realAmount: "12000.00" }, [a!], left([carried()]))).toEqual([{ shipmentId: "a", est: "5000.00", real: "7000.00" }]);
    });

    it("takes off only what is in the line's currency, and never goes past zero", () => {
      expect(splitLine(line, [a!], left([carried({ estCurrency: "EUR" })]))[0]!.est).toBe("10000.00");
      expect(splitLine({ ...line, estAmount: "4000.00" }, [a!], left([carried()]))[0]!.est).toBe("0.00");
      expect(splitLine({ ...line, estAmount: "-4000.00" }, [a!], left([carried({ est: "-1000.00" })]))[0]!.est).toBe("-3000.00");
      expect(splitLine({ ...line, estAmount: "-4000.00" }, [a!], left([carried({ est: "-5000.00" })]))[0]!.est).toBe("0.00");
    });
  });

  describe("with billed shipments, on the master job or not (W2)", () => {
    const line = { splitMethod: "shipment" as const, estQty: null, estAmount: "4000.00", estCurrency: "CZK", realQty: null, realAmount: null as string | null, realCurrency: "CZK" };
    const share = (shipmentId: string, est: string | null, real: string | null = null, currency = "CZK"): CarriedShare => ({ lineId: "l", shipmentId, est, estCurrency: currency, real, realCurrency: currency });
    const billed = (carried: CarriedShare[], ...ids: string[]) => ({ carried, billed: new Set([...ids, ...carried.map((c) => c.shipmentId)]) });
    const [a, b, c] = houses as [SplitHouse, SplitHouse, SplitHouse];

    it("keeps the billed one's part and splits the rest over the others when a third shipment comes", () => {
      expect(shareLine(line, [a, b, c], billed([share("a", "2000.00")]))).toEqual({
        shares: [{ shipmentId: "b", est: "1000.00", real: null }, { shipmentId: "c", est: "1000.00", real: null }], onNobody: 0, over: 0, currency: "CZK",
      });
      // Left or still on it, the others get the same.
      expect(splitLine(line, [b, c], billed([share("a", "2000.00")]))).toEqual(splitLine(line, [a, b, c], billed([share("a", "2000.00")])));
    });

    it("moves no cent on the others by billing one of them", () => {
      const three = [a, b, c].map((h, i) => ({ ...h, freightTon: [1.337, 2.114, 0.871][i]! }));
      for (const splitMethod of ["wm", "shipment"] as const) {
        for (const estAmount of ["100.00", "0.05", "-333.34", "7777.77"]) {
          const before = splitLine({ ...line, splitMethod, estAmount }, three);
          for (const one of before) {
            expect(splitLine({ ...line, splitMethod, estAmount }, three, billed([share(one.shipmentId, one.est)]))).toEqual(before.filter((s) => s.shipmentId !== one.shipmentId));
          }
        }
      }
    });

    it("gives a line added after the billing to the others, and says so when there are none", () => {
      expect(splitLine(line, [a, b], billed([], "a"))).toEqual([{ shipmentId: "b", est: "4000.00", real: null }]);
      expect(shareLine(line, [a, b], billed([], "a", "b"))).toMatchObject({ shares: [], onNobody: 400000 });
      // By W/M the one not billed has none: nobody is left either.
      expect(shareLine({ ...line, splitMethod: "wm" }, [a, c], billed([], "a"))).toMatchObject({ onNobody: 400000 });
    });

    it("says what is on nobody when a line all of them are billed for is raised, and what is over when it is lowered", () => {
      const both = billed([share("a", "2000.00"), share("b", "2000.00")]);
      expect(shareLine(line, [a, b], both)).toMatchObject({ shares: [], onNobody: 0, over: 0 });
      expect(shareLine({ ...line, estAmount: "5000.00" }, [a, b], both)).toMatchObject({ onNobody: 100000, over: 0 });
      expect(shareLine({ ...line, estAmount: "3500.00" }, [a, b], both)).toMatchObject({ onNobody: 0, over: 50000 });
      // The estimate billed, the real cost come since: what counts is the real one.
      expect(shareLine({ ...line, realAmount: "4600.00" }, [a, b], both)).toMatchObject({ onNobody: 60000, over: 0 });
      const lowered = shareLine({ ...line, estAmount: "50.00" }, [a, b, c], billed([share("a", "33.34"), share("b", "33.33")]));
      expect(lowered).toMatchObject({ shares: [{ shipmentId: "c", est: "0.00" }], over: 1667, onNobody: 0 });
      expect(shareLine({ ...line, estAmount: "-3000.00" }, [a, b], billed([share("a", "-2000.00"), share("b", "-2000.00")]))).toMatchObject({ onNobody: 0, over: 100000 });
    });

    it("comes to the line whatever is billed: shipments taken out, by W/M or each, estimate and real", () => {
      for (const splitMethod of ["wm", "shipment"] as const) {
        for (const excludedShipmentIds of [[], ["a"], ["c"]]) {
          for (const carriedByA of [0, 12.34, 2500]) {
            const split = shareLine({ ...line, splitMethod, excludedShipmentIds, realAmount: "4321.09" }, houses, billed([share("a", "10.00", carriedByA.toFixed(2))]));
            expect(split.shares.reduce((sum, s) => sum + Number(s.real), 0) + carriedByA).toBeCloseTo(4321.09, 6);
            expect(split.onNobody + split.over).toBe(0);
          }
        }
      }
    });

    it("takes a part of the real cost in another currency off by its part of the estimate", () => {
      const eur = { ...line, estAmount: "100.00", estCurrency: "EUR", realAmount: "2500.00" };
      expect(splitLine(eur, [a, b], billed([share("a", "50.00", null, "EUR")]))).toEqual([{ shipmentId: "b", est: "50.00", real: "1250.00" }]);
      // With no estimate to measure it by, nothing is taken off.
      expect(splitLine({ ...eur, estAmount: null }, [b], billed([share("a", "50.00", null, "EUR")]))[0]!.real).toBe("2500.00");
    });

    it("counts a carried real cost while the line's own was taken off again", () => {
      expect(shareLine({ ...line, estAmount: "100.00" }, [a, b], billed([share("a", "50.00", "60.00")]))).toMatchObject({ shares: [{ shipmentId: "b", est: "40.00" }], over: 0 });
    });

    it("leaves the others their part when the billed one has its cost from its quote or from Trucking", () => {
      const quote = { ...billed([], "a"), covered: (id: string) => ({ est: id === "a", real: false }) };
      expect(splitLine(line, [a, b], quote)).toEqual([{ shipmentId: "b", est: "2000.00", real: null }]);
      // Its real part is not on it: the real cost goes to the other.
      expect(splitLine({ ...line, realAmount: "3000.00" }, [a, b], quote)).toEqual([{ shipmentId: "b", est: "2000.00", real: "3000.00" }]);
      const trucking = { ...billed([], "a"), covered: (id: string) => ({ est: id === "a", real: id === "a" }) };
      expect(shareLine({ ...line, realAmount: "3000.00" }, [a, b], trucking)).toMatchObject({ shares: [{ shipmentId: "b", est: "2000.00", real: "1500.00" }], onNobody: 0 });
    });
  });

  it("splits nothing when there is nothing to split by", () => {
    expect(splitLine({ splitMethod: "wm", estQty: null, estAmount: "10", realQty: null, realAmount: null }, [houses[2]!])).toEqual([]);
    expect(splitLine({ splitMethod: "shipment", estQty: null, estAmount: "10", realQty: null, realAmount: null }, [])).toEqual([]);
  });

  it("names the master job in a split row's ref", () => {
    const id = "3d55a500-d6f8-4def-8e95-82e77493cabb";
    expect(masterJobRef(id, "line-1")).toBe(`master:${id}:line-1`);
    // Processing finds every row of the master job by the prefix, and no other master job's.
    expect(masterJobRef(id, "line-1").startsWith(masterJobRefPrefix(id))).toBe(true);
    expect(masterJobRef("4e66b611-e7f9-4ef0-9fa6-93f88504dbcc", "line-1").startsWith(masterJobRefPrefix(id))).toBe(false);
  });
});

describe("whether the shipments carry the split", () => {
  const row = (over: Partial<SplitRowValues> = {}): SplitRowValues => ({
    shipmentId: "a", category: "ocean_freight", description: "", vendor: "Cosco", estAmount: "100.00", estCurrency: "EUR", realAmount: null,
    realCurrency: "EUR", invoiceNumber: "", received: false, sourceMasterJobRef: "master:m:l", lineSort: 0, chargeOn: false, ...over,
  });
  const written = (over: Partial<SplitRowValues> = {}) => splitRowColumns(row(over)) as Parameters<typeof splitRowsInSync>[0][number];

  it("does when every share has its row, saying the same", () => {
    expect(splitRowsInSync([written(), written({ shipmentId: "b" })], [row({ shipmentId: "b" }), row()])).toBe(true);
    expect(splitRowsInSync([], [])).toBe(true);
  });

  it("does not when an amount or anything else the row takes from its line changed", () => {
    expect(splitRowsInSync([written()], [row({ estAmount: "120.00" })])).toBe(false);
    expect(splitRowsInSync([written()], [row({ vendor: "Maersk" })])).toBe(false);
  });

  it("does when only the order of the lines changed: no shipment pays anything else for it (fault 49)", () => {
    expect(splitRowsInSync([written()], [row({ lineSort: 1 })])).toBe(true);
  });

  it("does not when a share has no row yet, or a row has no share any more", () => {
    expect(splitRowsInSync([], [row()])).toBe(false);
    expect(splitRowsInSync([written()], [])).toBe(false);
    expect(splitRowsInSync([written()], [row({ shipmentId: "b" })])).toBe(false);
  });

  it("does not when a shipment has two rows of one share", () => {
    expect(splitRowsInSync([written(), written()], [row(), row({ shipmentId: "b" })])).toBe(false);
  });
});

describe("demurrage sold on at cost", () => {
  const share = (over: Partial<SplitRowValues> = {}): SplitRowValues => ({
    shipmentId: "a", category: "container_demurrage", description: "", vendor: "Cosco", estAmount: "100.00", estCurrency: "EUR", realAmount: "120.00",
    realCurrency: "USD", invoiceNumber: "", received: false, sourceMasterJobRef: "master:m:l", lineSort: 0, chargeOn: true, ...over,
  });
  const wanted = (over: Partial<SplitRowValues> = {}) => soldAtCostRows([share(over)])[0]!;
  const current = (over: Record<string, unknown> = {}) => ({ id: "s1", ...wanted(), ...over });

  it("calls for the share's real cost, in its currency", () => {
    expect(soldAtCostRows([share()])).toEqual([
      { shipmentId: "a", category: "container_demurrage", description: "", amount: "120.00", currency: "USD", sourceMasterJobRef: "master:m:l" },
    ]);
  });

  it("calls for the estimate while there is no real cost, in the estimate's currency", () => {
    expect(wanted({ realAmount: null })).toMatchObject({ amount: "100.00", currency: "EUR" });
  });

  it("calls for a row by the line's tick, whatever the charge, and for nothing for a share with no amount", () => {
    expect(soldAtCostRows([share({ category: "ocean_freight", chargeOn: false }), share({ chargeOn: false })])).toEqual([]);
    expect(soldAtCostRows([share({ category: "ocean_freight" })])).toMatchObject([{ category: "ocean_freight", amount: "120.00" }]);
    expect(soldAtCostRows([share({ realAmount: null, estAmount: null })])).toEqual([]);
  });

  it("adds a row a share has none of, and writes nothing once it says the same", () => {
    expect(planSoldAtCost([], [wanted()], new Set()).add).toHaveLength(1);
    const same = planSoldAtCost([current()], [wanted()], new Set());
    expect(soldAtCostInSync(same)).toBe(true);
    expect(same.onInvoices).toBe(0);
  });

  it("has no row for a share of 0.00, and takes one away that was there", () => {
    const zero = wanted({ realAmount: "0.00" });
    expect(planSoldAtCost([], [zero], new Set()).add).toEqual([]);
    expect(planSoldAtCost([current()], [zero], new Set())).toEqual({ add: [], change: [], remove: ["s1"], onInvoices: 0 });
    expect(planSoldAtCost([current()], [zero], new Set(["s1"]))).toEqual({ add: [], change: [], remove: [], onInvoices: 1 });
    // One with a number of its own is someone's price: it stays.
    expect(soldAtCostInSync(planSoldAtCost([current({ amount: "150.00", amountOverrideCost: "120.00" })], [zero], new Set()))).toBe(true);
  });

  it("changes a row whose amount, currency or description moved", () => {
    const plan = planSoldAtCost([current({ amount: "90.00" })], [wanted()], new Set());
    expect(plan.change).toEqual([{ id: "s1", row: wanted(), keepAmount: false }]);
    expect(planSoldAtCost([current({ currency: "EUR" })], [wanted()], new Set()).change).toHaveLength(1);
    expect(planSoldAtCost([current({ description: "old" })], [wanted()], new Set()).change).toHaveLength(1);
  });

  it("removes a row whose share is gone", () => {
    const plan = planSoldAtCost([current()], [], new Set());
    expect(plan.remove).toEqual(["s1"]);
    expect(plan.onInvoices).toBe(0);
  });

  it("leaves a row on an issued invoice as it is, and counts it, whether it changed or its share is gone", () => {
    const changed = planSoldAtCost([current({ amount: "90.00" })], [wanted()], new Set(["s1"]));
    expect(changed).toEqual({ add: [], change: [], remove: [], onInvoices: 1 });
    const gone = planSoldAtCost([current()], [], new Set(["s1"]));
    expect(gone).toEqual({ add: [], change: [], remove: [], onInvoices: 1 });
    expect(soldAtCostInSync(gone)).toBe(true);
    // Unchanged, nothing needs saying.
    expect(planSoldAtCost([current()], [wanted()], new Set(["s1"])).onInvoices).toBe(0);
  });

  it("adds no second row of a share someone copied with Copy from buying", () => {
    const plan = planSoldAtCost([], [wanted()], new Set(), new Set(["a master:m:l"]));
    expect(plan.add).toEqual([]);
    expect(soldAtCostInSync(plan)).toBe(true);
  });

  it("removes a second row of one share", () => {
    const plan = planSoldAtCost([current(), current({ id: "s2" })], [wanted()], new Set());
    expect(plan.remove).toHaveLength(1);
    expect(plan.add).toEqual([]);
  });
});

describe("a selling row with a number of its own, when the split is processed again", () => {
  const share = (over: Partial<SplitRowValues> = {}): SplitRowValues => ({
    shipmentId: "a", category: "container_demurrage", description: "", vendor: "", estAmount: null, estCurrency: "EUR", realAmount: "100.00",
    realCurrency: "EUR", invoiceNumber: "", received: false, sourceMasterJobRef: "master:m:l", lineSort: 0, chargeOn: true, ...over,
  });
  const wanted = (over: Partial<SplitRowValues> = {}) => soldAtCostRows([share(over)])[0]!;
  const current = (amount: string, amountOverrideCost: string | null) => ({ id: "s1", ...wanted(), amount, amountOverrideCost });

  it("keeps a raised number, also when the cost moves but stays below it", () => {
    expect(soldAtCostInSync(planSoldAtCost([current("150.00", "100.00")], [wanted()], new Set()))).toBe(true);
    expect(soldAtCostInSync(planSoldAtCost([current("150.00", "100.00")], [wanted({ realAmount: "120.00" })], new Set()))).toBe(true);
  });

  it("puts a raised number back to the cost once the cost passes it", () => {
    const plan = planSoldAtCost([current("150.00", "100.00")], [wanted({ realAmount: "200.00" })], new Set());
    expect(plan.change).toEqual([{ id: "s1", row: wanted({ realAmount: "200.00" }), keepAmount: false }]);
  });

  it("keeps an approved lower number at the cost it was approved for", () => {
    expect(soldAtCostInSync(planSoldAtCost([current("60.00", "100.00")], [wanted()], new Set()))).toBe(true);
  });

  it("puts an approved lower number back to the cost when the cost moved: the approval doesn't cover it", () => {
    const plan = planSoldAtCost([current("60.00", "100.00")], [wanted({ realAmount: "110.00" })], new Set());
    expect(plan.change[0]).toMatchObject({ keepAmount: false, row: { amount: "110.00" } });
    expect(planSoldAtCost([current("60.00", "100.00")], [wanted({ realAmount: "90.00" })], new Set()).change[0]).toMatchObject({ keepAmount: false });
  });

  it("puts it back in another currency, where the number means nothing", () => {
    const plan = planSoldAtCost([current("150.00", "100.00")], [wanted({ realCurrency: "USD" })], new Set());
    expect(plan.change[0]).toMatchObject({ keepAmount: false, row: { currency: "USD" } });
  });

  it("keeps the number when only the description changes", () => {
    const plan = planSoldAtCost([current("150.00", "100.00")], [wanted({ description: "new" })], new Set());
    expect(plan.change).toEqual([{ id: "s1", row: wanted({ description: "new" }), keepAmount: true }]);
  });

  it("still follows the cost without a number of its own", () => {
    expect(planSoldAtCost([current("100.00", null)], [wanted({ realAmount: "90.00" })], new Set()).change[0]).toMatchObject({ keepAmount: false, row: { amount: "90.00" } });
  });

  it("stays on an issued invoice whatever the cost does", () => {
    expect(planSoldAtCost([current("60.00", "100.00")], [wanted({ realAmount: "110.00" })], new Set(["s1"]))).toEqual({ add: [], change: [], remove: [], onInvoices: 1 });
  });
});

describe("a selling row a manager approved taking off", () => {
  const share = (over: Partial<SplitRowValues> = {}): SplitRowValues => ({
    shipmentId: "a", category: "container_demurrage", description: "", vendor: "", estAmount: null, estCurrency: "EUR", realAmount: "100.00",
    realCurrency: "EUR", invoiceNumber: "", received: false, sourceMasterJobRef: "master:m:l", lineSort: 0, chargeOn: true, ...over,
  });
  const wanted = (over: Partial<SplitRowValues> = {}) => soldAtCostRows([share(over)])[0]!;
  const waived = { shipmentId: "a", sourceMasterJobRef: "master:m:l", currency: "EUR", amountOverrideCost: "100.00" };

  it("stays off at the cost it was approved for, and the split reads as processed", () => {
    const skip = waivedShares([waived], [wanted()]);
    expect(skip).toEqual(new Set(["a master:m:l"]));
    const plan = planSoldAtCost([], [wanted()], new Set(), skip);
    expect(plan.add).toEqual([]);
    expect(soldAtCostInSync(plan)).toBe(true);
  });

  it("comes back at another cost: the approval doesn't cover it", () => {
    const moved = wanted({ realAmount: "110.00" });
    expect(waivedShares([waived], [moved]).size).toBe(0);
    expect(planSoldAtCost([], [moved], new Set(), waivedShares([waived], [moved])).add).toEqual([moved]);
  });

  it("comes back when the cost is the same number in another currency", () => {
    expect(waivedShares([waived], [wanted({ realCurrency: "USD" })]).size).toBe(0);
  });

  it("covers only its own shipment and line", () => {
    expect(waivedShares([waived], [wanted({ shipmentId: "b" })]).size).toBe(0);
    expect(waivedShares([waived], [wanted({ sourceMasterJobRef: "master:m:other" })]).size).toBe(0);
  });
});

describe("a billed shipment in the split", () => {
  const share = (over: Partial<SplitRowValues> = {}): SplitRowValues => ({
    shipmentId: "a", category: "container_demurrage", description: "", vendor: "Cosco", estAmount: null, estCurrency: "EUR", realAmount: "120.00",
    realCurrency: "EUR", invoiceNumber: "", received: false, sourceMasterJobRef: "master:m:l", lineSort: 0, chargeOn: true, ...over,
  });
  const written = (over: Partial<SplitRowValues> = {}) => splitRowColumns(share(over)) as Parameters<typeof splitRowsInSync>[0][number];
  const sold = (over: Partial<SplitRowValues> = {}, id = "sell-1") => ({ id, ...soldAtCostRows([share(over)])[0]! });
  const billed = new Set(["b"]);

  it("is left out of what the split writes", () => {
    expect(notBilled([share(), share({ shipmentId: "b" })], billed).map((r) => r.shipmentId)).toEqual(["a"]);
    expect(notBilled([sold(), sold({ shipmentId: "b" })], new Set())).toHaveLength(2);
  });

  it("is named when its buying share or its selling row differs from the split", () => {
    const rows = [share(), share({ shipmentId: "b", realAmount: "150.00" })];
    const wanted = soldAtCostRows(rows);
    // b carries the earlier 120.00, buying and selling; a carries nothing yet but is not billed.
    const state = { current: [sold({ shipmentId: "b" })], wanted, invoiced: new Set<string>() };
    expect(billedOutOfSync(billed, [written({ shipmentId: "b" })], rows, state)).toEqual(["b"]);
    // Only the selling row differs.
    expect(billedOutOfSync(billed, [written({ shipmentId: "b", realAmount: "150.00" })], rows, state)).toEqual(["b"]);
    // Its row is on the invoice: it stays too, and is named.
    expect(billedOutOfSync(billed, [written({ shipmentId: "b", realAmount: "150.00" })], rows, { ...state, invoiced: new Set(["sell-1"]) })).toEqual(["b"]);
  });

  it("is not named when it carries the split as it is", () => {
    const rows = [share({ shipmentId: "b" })];
    expect(billedOutOfSync(billed, [written({ shipmentId: "b" })], rows, { current: [sold({ shipmentId: "b" })], wanted: soldAtCostRows(rows), invoiced: new Set() })).toEqual([]);
    expect(billedOutOfSync(new Set(), [], rows, { current: [], wanted: soldAtCostRows(rows), invoiced: new Set() })).toEqual([]);
    // Its place only: a line copied above it and deleted again moved it down.
    expect(billedOutOfSync(billed, [written({ shipmentId: "b", lineSort: 3 })], rows, { current: [sold({ shipmentId: "b" })], wanted: soldAtCostRows(rows), invoiced: new Set() })).toEqual([]);
  });
});

describe("a cost of one container (Council Outlay 17, M5)", () => {
  const inBoxes: SplitHouse[] = [
    { ...houses[0]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 0.5 }, { containerNumber: "TCLU1234568", freightTon: 1.5 }] },
    { ...houses[1]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 1 }] },
    { ...houses[2]! },
  ];
  const line = { splitMethod: "wm" as const, estQty: null, estAmount: "300.00", realQty: null, realAmount: null, containerNumber: "MSKU1234565" };

  it("is shared by the shipments in it, by what of each is there", () => {
    expect(splitLine(line, inBoxes).map((s) => [s.shipmentId, s.est])).toEqual([["a", "100.00"], ["b", "200.00"]]);
    expect(splitLine({ ...line, splitMethod: "shipment" }, inBoxes).map((s) => [s.shipmentId, s.est])).toEqual([["a", "150.00"], ["b", "150.00"]]);
  });

  it("lands on nobody while no shipment is in it", () => {
    expect(shareLine({ ...line, containerNumber: "CAIU9876540" }, inBoxes)).toMatchObject({ shares: [], onNobody: 30000 });
    expect(housesInContainer("", inBoxes)).toEqual(inBoxes);
  });
});

describe("charging a cost on (Council Outlay 17, D25)", () => {
  it("starts ticked for demurrage and detention, and follows the charge until somebody chooses", () => {
    expect(chargeOnAfter({ category: "", chargeOn: false }, "container_detention")).toBe(true);
    expect(chargeOnAfter({ category: "container_demurrage", chargeOn: true }, "ocean_freight")).toBe(false);
    expect(chargeOnAfter({ category: "ocean_freight", chargeOn: true }, "seal_fee")).toBe(true);
    expect(chargeOnAfter({ category: "container_demurrage", chargeOn: false }, "seal_fee")).toBe(false);
  });
});
