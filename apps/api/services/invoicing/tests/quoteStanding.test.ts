import { describe, expect, it } from "vitest";
import { chargeKey, replacedEstimates, type CostBuyRow } from "../lib/jobCostTotals";
import { chargesToBring, quotedShares, quoteStandingOf, type QuoteEstimate } from "../lib/quoteStanding";
import { shareLine, type SplitHouse } from "../lib/masterJobSplit";

// A quote's estimate beside the master job's real costs: each charge counts once, whole (review of the build, 30 Dec 2026).

const row = (over: Partial<CostBuyRow> = {}) => ({ shipmentId: "a", category: "ocean_freight", description: "", estQty: null, estAmount: null, estCurrency: "EUR", realQty: null, realAmount: null, realCurrency: "EUR", ...over });
const quote = (over: Partial<CostBuyRow> = {}) => row({ sourceQuoteNumber: "Q1", estAmount: "500.00", ...over });
const share = (over: Partial<CostBuyRow> = {}) => row({ sourceMasterJobRef: "master:m:l", realAmount: "450.00", ...over });

describe("which of a quote's estimates still count", () => {
  it("is each one whose charge no share has brought at its real cost; a credit brings none, a real cost of 0 does", () => {
    expect(replacedEstimates([quote(), share()]).size).toBe(1);
    expect(replacedEstimates([quote(), share({ realAmount: "0.00" })]).size).toBe(1);
    expect(replacedEstimates([quote(), share({ realAmount: "-100.00" })]).size).toBe(0);
    expect(replacedEstimates([quote(), share({ realAmount: "-100.00" }), share()]).size).toBe(1);
    expect(replacedEstimates([quote(), share({ realAmount: null, estAmount: "450.00" })]).size).toBe(0);
  });

  it("tells a charge without a code of its own apart by its description", () => {
    const [fumigation, seal] = [quote({ category: "other", description: "Fumigation" }), quote({ category: "other", description: " Seal fee" })];
    expect([...replacedEstimates([fumigation, seal, share({ category: "other", description: "seal fee " })])]).toEqual([seal]);
    expect(chargeKey("Other", "x")).toBe(chargeKey("other", "X"));
  });

  it("reads them with the shipments priced from a quote and the charges brought", () => {
    const standing = quoteStandingOf([quote({ estQty: "2" }), quote({ category: "thc_destination" }), share({ category: "thc_destination" }), quote({ category: "customs", realAmount: "90.00" }), { ...share(), shipmentId: "b" }]);
    expect(standing.estimates).toEqual([{ shipmentId: "a", charge: "ocean_freight", cents: 100000, currency: "EUR" }]);
    expect([[...standing.priced], [...standing.brought]]).toEqual([["a"], ["a thc_destination", "b ocean_freight"]]);
  });
});

const houses: SplitHouse[] = [{ shipmentId: "a", jobNumber: "CZ1", freightTon: 1 }, { shipmentId: "b", jobNumber: "CZ2", freightTon: 1 }];
const line = (id: string, over: object = {}) => ({ id, category: "ocean_freight", description: "", estQty: null, estAmount: null as string | null, estCurrency: "EUR", realQty: null, realAmount: null as string | null, realCurrency: "EUR", splitMethod: "wm" as const, inSplit: true, ...over });
const estimate = (over: Partial<QuoteEstimate> = {}): QuoteEstimate => ({ shipmentId: "a", charge: "ocean_freight", cents: 50000, currency: "EUR", ...over });
const hasNone = () => false;
const got = (list: ReturnType<typeof quotedShares>) => list.map((c) => [c.lineId, c.est ?? c.real, c.est === null ? c.realCurrency : c.estCurrency]);

describe("what a quote's estimate stands for of the master job's real costs", () => {
  it("is all of it on the one line of the charge", () => {
    expect(got(quotedShares([line("l", { estAmount: "900.00", realAmount: "1000.00" }), line("x", { category: "customs", realAmount: "80.00" })], houses, [estimate()], hasNone))).toEqual([["l", "500.00", "EUR"]]);
  });

  it("is its part of each line in proportion, a line still estimated too", () => {
    const lines = [line("one", { estAmount: "2000.00", realAmount: "2100.00" }), line("two", { estAmount: "3000.00" })];
    expect(got(quotedShares(lines, houses, [estimate({ cents: 240000 })], hasNone))).toEqual([["one", "960.00", "EUR"]]);
  });

  it("is just its part where the currencies can't be compared", () => {
    expect(got(quotedShares([line("l", { realAmount: "25000.00", realCurrency: "CZK" })], houses, [estimate()], hasNone))).toEqual([["l", "12500.00", "CZK"]]);
    expect(got(quotedShares([line("l", { realAmount: "1000.00" })], houses, [estimate(), estimate({ currency: "USD" })], hasNone))).toEqual([["l", "500.00", "EUR"]]);
    // An estimate in the quote's currency compares them: half of 1,000 EUR is half of the 25,000 CZK.
    const compared = quotedShares([line("l", { estAmount: "1000.00", realAmount: "25000.00", realCurrency: "CZK" })], houses, [estimate()], hasNone);
    expect(shareLine(line("l", { estAmount: "1000.00", realAmount: "25000.00", realCurrency: "CZK" }), houses, { carried: [], billed: new Set(["a"]), quoted: compared }).shares).toEqual([{ shipmentId: "b", est: "1000.00", real: "12500.00" }]);
  });

  it("is nothing of a line it has already, is taken out of, that is out of the split, a credit or another container's", () => {
    const real = { realAmount: "1000.00" };
    expect(quotedShares([line("l", real)], houses, [estimate()], () => true)).toEqual([]);
    for (const over of [{ excludedShipmentIds: ["a"] }, { inSplit: false }, { realAmount: "-100.00" }, { containerNumber: "MSKU1234565" }]) {
      expect(quotedShares([line("l", { ...real, ...over })], houses, [estimate()], hasNone), JSON.stringify(over)).toEqual([]);
    }
  });
});

describe("the charges the split brings onto the shipments", () => {
  it("are those with a real cost, on the shipments that get a part of it", () => {
    const lines = [line("l", { realAmount: "10.00", excludedShipmentIds: ["b"] }), line("e", { category: "customs", estAmount: "5.00" }), line("c", { category: "seal_fee", realAmount: "-5.00" })];
    expect([...chargesToBring(lines, houses, hasNone)]).toEqual(["a ocean_freight"]);
    expect([...chargesToBring(lines, houses, () => true)]).toEqual([]);
  });
});

describe("a real cost shared out beside a billed shipment priced from its quote", () => {
  it("leaves the others the rest of it, not all of it", () => {
    const l = line("l", { estAmount: "3000.00", realAmount: "3000.00" });
    const quoted = quotedShares([l], houses, [estimate({ cents: 100000 })], hasNone);
    const standing = { carried: [], billed: new Set(["a"]), covered: (id: string) => ({ est: id === "a", real: false }), quoted };
    expect(shareLine(l, houses, standing).shares).toEqual([{ shipmentId: "b", est: "1500.00", real: "2000.00" }]);
  });
});
