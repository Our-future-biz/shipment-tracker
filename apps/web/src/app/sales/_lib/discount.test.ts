import { describe, expect, it } from "vitest";
import { discountCharges, discountPatch, discountPreview, discountProblem, discountSummary } from "./discount";
import { fclLines } from "./fclPricing";
import type { CostLine, SalesQuoteData } from "./types";

// CZK per 1 unit.
const SHEET = { USD: 23, EUR: 25 };

const perCtr = (code: string, type: string, rate: number, qty: number, profit: number): CostLine => ({
  type: code,
  chargeCode: code,
  description: code,
  currency: "USD",
  basis: "container",
  containerType: type,
  qty,
  value: qty,
  unit: type,
  unitPrice: rate,
  amount: rate * qty,
  pairId: `${code}-${type}`,
  chargeProfit: { mode: "sum", value: profit },
});
const perShipment = (code: string, amount: number, profit: number): CostLine => ({
  type: code,
  chargeCode: code,
  description: code,
  currency: "USD",
  basis: "lumpsum",
  amount,
  pairId: code,
  chargeProfit: { mode: "sum", value: profit },
});

// An open Sea FCL quote: 2 × 20' DC, ocean freight bought at 1,000 per container with 200 profit,
// documents bought at 60 with 40 profit; its selling made from that.
const fcl = (): SalesQuoteData => {
  const base: SalesQuoteData = {
    serviceType: "Sea FCL",
    currency: "USD",
    containers: [{ qty: 2, type: "20' DC", weight: 12000 }],
    buyingLines: [perCtr("ocean_freight", "20' DC", 1000, 2, 200), perShipment("fcl_documentation", 60, 40)],
    fclPricing: { blocks: {}, byCharge: true, roundUp: true },
    allIn: true,
  };
  return { ...base, ...fclLines(base, SHEET) };
};

// A quote whose selling lines are typed, not made from profit.
const typed = (): SalesQuoteData => ({
  serviceType: "Air",
  currency: "USD",
  buyingLines: [],
  sellingLines: [
    { type: "Air freight", description: "Air freight", currency: "USD", basis: "lumpsum", amount: 1000 },
    { type: "Handling", description: "Handling", currency: "USD", basis: "lumpsum", amount: 200 },
    { type: "Road", description: "Trucking", currency: "USD", basis: "lumpsum", amount: 300, tariffRef: "trucking:abc:std" },
  ],
});

describe("charges a discount can be put on", () => {
  it("lists a Sea FCL quote's charges by block, per container, as they sell now", () => {
    const charges = discountCharges(fcl(), SHEET);
    expect(charges.map((c) => [c.key, c.group, c.amount, c.per])).toEqual([
      ["fcl:0", "20' DC", 1200, "ctr"],
      ["fcl:1", "Per shipment", 100, ""],
    ]);
  });

  it("lists a typed quote's selling lines, but not those priced by the trucking tariffs", () => {
    expect(discountCharges(typed(), SHEET).map((c) => [c.key, c.amount])).toEqual([
      ["sell:0", 1000],
      ["sell:1", 200],
    ]);
  });
});

describe("discount percentages", () => {
  it("needs at least one charge discounted, and none over 100 %", () => {
    expect(discountProblem({})).toMatch(/at least one/);
    expect(discountProblem({ "fcl:0": 0, "fcl:1": null })).toMatch(/at least one/);
    expect(discountProblem({ "fcl:0": 101 })).toMatch(/between 0 and 100/);
    expect(discountProblem({ "fcl:0": -1 })).toMatch(/between 0 and 100/);
    expect(discountProblem({ "fcl:0": 10 })).toBeNull();
  });
});

describe("the discount on a Sea FCL quote", () => {
  it("comes off the charge's profit, so the buying stays", () => {
    const quote = fcl();
    const patch = discountPatch(quote, { "fcl:0": 10 }, SHEET)!;
    expect(patch.buyingLines![0]!.chargeProfit).toEqual({ mode: "sum", value: 80 });
    expect(patch.buyingLines![0]!.unitPrice).toBe(1000);
    // The charge left alone keeps its profit.
    expect(patch.buyingLines![1]!.chargeProfit).toEqual({ mode: "sum", value: 40 });
  });

  it("lowers the selling by that share, and the totals with it", () => {
    const preview = discountPreview(fcl(), { "fcl:0": 10 }, SHEET)!;
    // 2 × 1,200 + 100 → 2 × 1,080 + 100.
    expect(preview.before.selling).toBe(2500);
    expect(preview.after.selling).toBe(2260);
    expect(preview.after.buying).toBe(preview.before.buying);
  });

  it("can go below the buying: the margin is judged afterwards", () => {
    const patch = discountPatch(fcl(), { "fcl:0": 100 }, SHEET)!;
    expect(patch.buyingLines![0]!.chargeProfit).toEqual({ mode: "sum", value: -1000 });
  });
});

describe("the discount on a typed quote", () => {
  it("lowers each line by its own percentage", () => {
    const patch = discountPatch(typed(), { "sell:0": 10, "sell:1": 25 }, SHEET)!;
    expect(patch.sellingLines!.map((l) => l.amount)).toEqual([900, 150, 300]);
  });

  it("leaves a trucking line as it is", () => {
    const patch = discountPatch(typed(), { "sell:2": 50 }, SHEET)!;
    expect(patch.sellingLines![2]!.amount).toBe(300);
  });

  it("lowers the rate of a line priced per unit and keeps its quantity", () => {
    const quote = typed();
    quote.containers = [{ qty: 4, type: "20' DC" }];
    quote.sellingLines = [{ type: "Haulage", description: "Haulage", currency: "USD", basis: "container", qty: 4, unitPrice: 100, amount: 400 }];
    const [line] = discountPatch(quote, { "sell:0": 10 }, SHEET)!.sellingLines!;
    expect(line!.unitPrice).toBe(90);
    expect(line!.qty).toBe(4);
    expect(line!.amount).toBe(360);
  });
});

describe("a lump sum that says how it was counted", () => {
  it("has its unit price lowered with its amount", () => {
    const quote = typed();
    quote.sellingLines = [{ type: "AMS", description: "AMS", currency: "USD", basis: "lumpsum", qty: 2, unit: "B/L", unitPrice: 25, amount: 50 }];
    const [line] = discountPatch(quote, { "sell:0": 10 }, SHEET)!.sellingLines!;
    expect([line!.amount, line!.qty, line!.unitPrice]).toEqual([45, 2, 22.5]);
  });

  it("is listed for its whole amount, and a line priced per unit for its rate", () => {
    const quote = typed();
    quote.containers = [{ qty: 4, type: "20' DC" }];
    quote.sellingLines = [
      { type: "AMS", description: "AMS", currency: "USD", basis: "lumpsum", qty: 2, unit: "B/L", unitPrice: 25, amount: 50 },
      { type: "Haulage", description: "Haulage", currency: "USD", basis: "container", qty: 4, unit: "20' DC", unitPrice: 100, amount: 400 },
    ];
    expect(discountCharges(quote, SHEET).map((c) => [c.amount, c.per])).toEqual([
      [50, ""],
      [100, "20' DC"],
    ]);
  });
});

describe("what is told with the discount", () => {
  it("names each discounted charge and its percentage", () => {
    const charges = discountCharges(fcl(), SHEET);
    expect(discountSummary(charges, { "fcl:0": 10, "fcl:1": 5 })).toBe("10 % off 20' DC: ocean_freight; 5 % off Per shipment: fcl_documentation");
  });
});
