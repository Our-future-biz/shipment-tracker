import { describe, expect, it } from "vitest";
import { applyDiscount, discountCharges, discountPatch, discountPreview, discountProblem, discountSummary, type DiscountSteps } from "./discount";
import { fclLines } from "./fclPricing";
import type { QuoteProblem } from "./quoteProblem";
import type { RoadMargin } from "./roadQuote";
import { withBasis } from "./salesQuote";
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
const fcl = (oceanProfit = 200): SalesQuoteData => {
  const base: SalesQuoteData = {
    serviceType: "Sea FCL",
    currency: "USD",
    containers: [{ qty: 2, type: "20' DC", weight: 12000 }],
    buyingLines: [perCtr("ocean_freight", "20' DC", 1000, 2, oceanProfit), perShipment("fcl_documentation", 60, 40)],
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

  // The server does not send a Sea FCL quote with a container type whose block has no profit, whatever
  // a manager approved of its margin (fclProfit.utils.ts): 1,200 less 20 % is 960, below the 1,000 bought.
  it("says when it leaves a container type without profit, so the quote could not go out", () => {
    expect(discountPreview(fcl(), { "fcl:0": 20 }, SHEET)!.blocked).toMatch(/^No profit on 20' DC yet/);
    // 1,200 less 10 % is 1,080: still 80 of profit.
    expect(discountPreview(fcl(), { "fcl:0": 10 }, SHEET)!.blocked).toBeNull();
  });

  it("gives each charge's new selling as the block is priced: up to full fives", () => {
    // 1,235 less 2.5 % is 1,204.13 per container, which the block sells for 1,205.
    const preview = discountPreview(fcl(235), { "fcl:0": 2.5 }, SHEET)!;
    expect(preview.sellingOf).toEqual({ "fcl:0": 1205, "fcl:1": 100 });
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

  it("gives each line's new selling", () => {
    expect(discountPreview(typed(), { "sell:0": 10 }, SHEET)!.sellingOf).toEqual({ "sell:0": 900, "sell:1": 200 });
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

  it("still adds up as quantity × unit price, as Costs Breakdown copies it", () => {
    const quote = typed();
    quote.sellingLines = [{ type: "AMS", description: "AMS", currency: "USD", basis: "lumpsum", qty: 3, unit: "B/L", unitPrice: 12.35, amount: 37.05 }];
    const [line] = discountPatch(quote, { "sell:0": 15 }, SHEET)!.sellingLines!;
    // 12.35 less 15 % is 10.50; 3 × 10.50, not 37.05 less 15 % (31.49).
    expect([line!.amount, line!.qty, line!.unitPrice]).toEqual([31.5, 3, 10.5]);
  });

  it("whose quantity × unit price did not make its amount keeps its amount discounted on its own", () => {
    const quote = typed();
    quote.sellingLines = [{ type: "AMS", description: "AMS", currency: "USD", basis: "lumpsum", qty: 2, unit: "B/L", unitPrice: 25, amount: 60 }];
    const [line] = discountPatch(quote, { "sell:0": 10 }, SHEET)!.sellingLines!;
    expect([line!.amount, line!.qty, line!.unitPrice]).toEqual([54, 2, 22.5]);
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

// An Air quote measured but not weighed yet: a selling line set to per chargeable kg keeps its total of
// 1,500 and has no rate until the cargo is weighed (salesQuote.ts awaitsRate).
const awaitingRate = (): SalesQuoteData => {
  const measured: SalesQuoteData = { serviceType: "Air", currency: "USD", buyingLines: [], packages: [{ qty: 4, type: "Pallet", length: 100, width: 100, height: 90 }] };
  const line = withBasis({ type: "Air freight", description: "Air freight", currency: "USD", basis: "lumpsum", amount: 1500 }, "kg", measured);
  return { ...measured, sellingLines: [line] };
};

describe("a selling line still waiting for its rate", () => {
  it("is listed for the total it keeps", () => {
    expect(discountCharges(awaitingRate(), SHEET).map((c) => [c.amount, c.per])).toEqual([[1500, ""]]);
  });

  it("has that total lowered, and still no rate", () => {
    const [line] = discountPatch(awaitingRate(), { "sell:0": 10 }, SHEET)!.sellingLines!;
    expect(line).toMatchObject({ amount: 1350, qty: 0, unitPrice: 0 });
  });
});

describe("what is told with the discount", () => {
  it("names each discounted charge and its percentage", () => {
    const charges = discountCharges(fcl(), SHEET);
    expect(discountSummary(charges, { "fcl:0": 10, "fcl:1": 5 })).toBe("10 % off 20' DC: ocean_freight; 5 % off Per shipment: fcl_documentation");
  });
});

// The page's side of applying a discount, as QuoteWorkflow wires it: its quote, edited by `set`;
// saves answered one by one from `saves` (a refusal, or null); the margin the server judged; the manager asked.
const page = (quote: SalesQuoteData, saves: (QuoteProblem | null)[], margin: Partial<RoadMargin> | null = null) => {
  const shown = { quote, asked: 0 };
  const steps: DiscountSteps = {
    set: (patch) => {
      shown.quote = { ...shown.quote, ...patch };
    },
    save: async () => saves.shift() ?? null,
    readMargin: async () => ({ margin: margin && { belowFloor: false, approvalValid: false, needsApproval: false, sellingCzk: 1, buyingCzk: 1, problem: null, ...margin } }),
    ask: async () => {
      shown.asked += 1;
      return null;
    },
  };
  return { shown, steps };
};

describe("applying a discount", () => {
  // Review of system-27: a refused save left the discounted prices on the page, and Apply again took 10 % off them again.
  it("discounts once however often it is applied: a save refused and applied again writes the same prices", async () => {
    const base = typed();
    const { shown, steps } = page(base, [{ kind: "failed", reason: "the server could not be reached" }, null]);
    const first = await applyDiscount(base, { "sell:0": 10 }, SHEET, undefined, steps);
    expect(first).toEqual({ refused: expect.stringMatching(/^The discount is on the page but not saved - the server could not be reached/) });
    expect(shown.quote.sellingLines![0]!.amount).toBe(900);
    const second = await applyDiscount(base, { "sell:0": 10 }, SHEET, undefined, steps);
    expect(second).toMatchObject({ outcome: "no floor" });
    expect(shown.quote.sellingLines!.map((l) => l.amount)).toEqual([900, 200, 300]);
  });

  it("asks a manager when the margin is below the floor, and says it is within the guardrails otherwise", async () => {
    const below = page(typed(), [], { belowFloor: true, needsApproval: true });
    expect(await applyDiscount(typed(), { "sell:0": 10 }, SHEET, undefined, below.steps)).toMatchObject({ outcome: "asked" });
    expect(below.shown.asked).toBe(1);
    const within = page(typed(), [], {});
    expect(await applyDiscount(typed(), { "sell:0": 10 }, SHEET, undefined, within.steps)).toMatchObject({ outcome: "within", message: expect.stringMatching(/within the guardrails/) });
    expect(within.shown.asked).toBe(0);
  });

  it("is refused, with nothing changed, while it leaves a container type without profit", async () => {
    const { shown, steps } = page(fcl(), [], { belowFloor: true, needsApproval: true });
    expect(await applyDiscount(fcl(), { "fcl:0": 20 }, SHEET, undefined, steps)).toEqual({ refused: expect.stringMatching(/^No profit on 20' DC yet/) });
    expect(shown.quote).toEqual(fcl());
    expect(shown.asked).toBe(0);
  });
});
