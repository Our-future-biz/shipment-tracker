import { describe, expect, it } from "vitest";
import type { BoxBookingLine, SailingEarnings } from "../interfaces/interfaces";
import { boxCostsOf, type BoxCostStored, type BoxRates } from "../lib/coLoadingBoxCosts";
import { boxBooked } from "../lib/coLoadingBooked";
import { countedProfit, profitAtInvoiced } from "../lib/coLoadingEarnings";

// The profit once the box's invoices are counted (Council Outlay 19, F4): beside the estimate's, and the trend's figure once all are in.

const RATES: BoxRates = { rates: new Map([["EUR", 25], ["USD", 20]]), fixingDate: "2026-11-03", provisional: false };
const cost = (kind: string, amount: number | null, currency = "EUR", containerNo = 1): BoxCostStored => ({ containerNo, kind, amount, currency, note: "" });
const line = (kind: BoxBookingLine["kind"], amount: number, currency = "EUR", booked = true): BoxBookingLine => ({ kind, booked, currency, amount });
// 1,000 + 2,000 + 400 EUR estimated; the shipments earn 5,000 EUR of 10,000 EUR before the box.
const THREE = [cost("origin", 1000), cost("ocean", 2000), cost("destination", 400)];
const earnings = (stored: BoxCostStored[], lines: BoxBookingLine[] | null, containers = 1): SailingEarnings => {
  const box = boxCostsOf(containers, stored, RATES, "2026-11-03");
  const booked = boxBooked(box, lines && { id: "mj", lines }, [], RATES);
  const e = {
    moneyKnown: true,
    complete: true,
    totals: { shipments: 2, selling: { czk: 250000, eur: 10000 }, beforeBox: { czk: 125000, eur: 5000 }, profit: { czk: 125000 - box.total.czk, eur: 5000 - box.total.eur! }, marginPct: 16 },
    boxCosts: box,
    booked,
    notes: { noSelling: 0 },
  } as unknown as SailingEarnings;
  const at = profitAtInvoiced(e);
  return { ...e, ...(at ? { atInvoiced: at } : {}) };
};

describe("the profit at invoiced costs", () => {
  it("is left out until the first invoice of the box is in, and where the invoices were not read", () => {
    expect(earnings(THREE, []).atInvoiced).toBeUndefined();
    expect(earnings(THREE, [line("ocean", 2000, "EUR", false)]).atInvoiced).toBeUndefined();
    expect(earnings(THREE, null).atInvoiced).toBeUndefined();
  });

  it("takes an invoiced cost at its invoice and the others at the estimate", () => {
    // Ocean came at 2,300 EUR: 5,000 - 1,000 - 2,300 - 400.
    expect(earnings(THREE, [line("ocean", 2300)]).atInvoiced).toEqual({ invoiced: 1, costs: 3, allIn: false, profit: { czk: 32500, eur: 1300 }, marginPct: 13 });
  });

  it("is the result once every cost is invoiced", () => {
    expect(earnings(THREE, [line("origin", 900), line("ocean", 2300), line("destination", 400)]).atInvoiced).toEqual({ invoiced: 3, costs: 3, allIn: true, profit: { czk: 35000, eur: 1400 }, marginPct: 14 });
  });

  it("counts what is still to come of a partly invoiced cost at its estimate", () => {
    // One of two containers' invoices: 2,000 in, the other 2,000 still to come.
    const e = earnings([cost("origin", 0), cost("ocean", 2000), cost("destination", 0), cost("origin", 0, "EUR", 2), cost("ocean", 2000, "EUR", 2), cost("destination", 0, "EUR", 2)], [line("ocean", 2000)], 2);
    expect(e.atInvoiced).toMatchObject({ invoiced: 0, costs: 1, allIn: false, profit: { eur: 1000 } });
  });

  it("does not count a cost of 0 with no invoice, and is never all in while one is not set", () => {
    expect(earnings([cost("origin", 0), cost("ocean", 2000), cost("destination", 0)], [line("ocean", 2000)]).atInvoiced).toMatchObject({ invoiced: 1, costs: 1, allIn: true });
    expect(earnings([cost("origin", 0), cost("ocean", 2000)], [line("ocean", 2000)]).atInvoiced).toMatchObject({ allIn: false });
  });

  it("is never all in while one of several containers has no cost set, unless a manager ticked that the invoices are in", () => {
    // Container 1 is estimated and invoiced in full; nobody said what container 2 costs.
    const invoices = [line("origin", 1000), line("ocean", 2000), line("destination", 400)];
    const e = earnings(THREE, invoices, 2);
    expect(e.atInvoiced).toMatchObject({ invoiced: 3, costs: 3, allIn: false, profit: { eur: 1600 } });
    expect(countedProfit("s", e)).toBeNull();
    const ticks = (["origin", "ocean", "destination"] as const).map((kind, i) => ({ kind, invoiced: [{ currency: "EUR", amount: [1000, 2000, 400][i]! }], byName: "Jana Nová", at: "2026-12-01T09:00:00Z" }));
    const booked = boxBooked(e.boxCosts, { id: "mj", lines: invoices }, [], RATES, ticks);
    expect(profitAtInvoiced({ ...e, booked })).toMatchObject({ allIn: true });
  });

  it("is not known while an invoice has no exchange rate", () => {
    expect(earnings(THREE, [line("ocean", 2300, "CNY")]).atInvoiced).toMatchObject({ invoiced: 0, profit: null, allIn: false });
  });
});

describe("what the trend and the months count", () => {
  it("is the estimate's profit until all is invoiced, then the invoices'", () => {
    expect(countedProfit("s", earnings(THREE, [line("ocean", 2300)]))).toEqual({ eur: 1600, marginPct: 16, atInvoiced: false });
    expect(countedProfit("s", earnings(THREE, [line("origin", 900), line("ocean", 2300), line("destination", 400)]))).toEqual({ eur: 1400, marginPct: 14, atInvoiced: true });
  });

  it("is nothing while a shipment has no price, invoiced or not", () => {
    const e = earnings(THREE, [line("origin", 900), line("ocean", 2300), line("destination", 400)]);
    expect(countedProfit("s", { ...e, notes: { ...e.notes, noSelling: 1 } })).toBeNull();
  });
});
