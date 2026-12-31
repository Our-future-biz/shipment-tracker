// A job's revenue, cost and profit as its Costs Breakdown works them out, on the server: the
// customer's Shipments tab reads these instead of loading every job's costs into the browser.
// Rules (the same as Costs Breakdown, apps/web/.../tabs/costsCalc.ts):
//  - a row = quantity × unit price (blank quantity = 1; a 0 typed on purpose stays 0, as on invoices)
//  - buying counts the real cost once its amount is filled in, even when it comes to 0, and the
//    estimate only while the real amount is blank (countedCost)
//  - a quote's estimate no longer counts once the master job has brought the real cost of the same charge
//    (replacedEstimates)
//  - selling counts only rows ticked "Invoice" — that is what gets billed
//  - money collected for a handling agent is neither: its selling row (collect) and the cost row that owes it on
//    (collectedSellingId) are left out of revenue and cost (countsAsSale, countingRows)
//  - everything goes through CZK with the job's ČNB rates (fx job rates)
//  - an amount in a currency without a rate is NEVER taken at 1: the job's totals are then null
//    (a total that leaves something out is not shown), and the currency is reported. A cost of 0
//    needs no rate.
// Pure, so it is unit-tested.

import { toChargeCode } from "../../../lib/chargeCodes";
import { qtyOrOne, round2 as roundCents, toNumber } from "./invoiceCalc";
import type { ShipmentCostTotals, ShipmentListTotals } from "../interfaces/interfaces";

/** CZK per 1 unit of each currency; CZK itself is 1. */
export type CzkRates = Record<string, number>;

export interface CostBuyRow {
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  /** Its charge, the quote it was copied from and the master job line it is a share of (replacedEstimates) */
  category?: string;
  description?: string;
  sourceQuoteNumber?: string;
  sourceMasterJobRef?: string | null;
  /** The collectable it owes on to a handling agent: no cost of ours (countingRows) */
  collectedSellingId?: string | null;
}

export interface CostSellRow {
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
  /** Money collected for a handling agent: billed, and no revenue of ours (countsAsSale) */
  collect?: boolean;
}

/** Whether a selling row is revenue: ticked for Invoice, and not money we collect for a handling agent. */
export const countsAsSale = (r: { invoice: boolean; collect?: boolean }): boolean => r.invoice && !r.collect;

/** The totals without the job's id; see ShipmentCostTotals. */
export type JobCostTotals = Omit<ShipmentCostTotals, "shipmentId">;

/**
 * Whether an amount is filled in: not blank (null or empty text) - a 0 typed is filled in. A cost line's real cost
 * counts from then on, and its estimate is one to set a real cost against (Operations money's like for like).
 */
export const filledIn = (amount: string | null): boolean => amount !== null && amount.trim() !== "";

/** Whether a buying line's real cost counts: once its amount is filled in, even when the line comes to 0. */
export const realCounts = (r: Pick<CostBuyRow, "realAmount">): boolean => filledIn(r.realAmount);

/**
 * What a buying line counts at, in its own currency: its real cost once its amount is filled in, even when it comes
 * to 0 (an amount of 0, or a quantity of 0), and its estimate only while the real amount is blank. The one rule of
 * every buying figure: Costs Breakdown (web costsCalc), these totals, Operations money, a sailing's Earnings and the
 * Job Profit report.
 */
export function countedCost(r: CostBuyRow): { amount: number; currency: string } {
  return realCounts(r)
    ? { amount: toNumber(r.realAmount) * qtyOrOne(r.realQty), currency: r.realCurrency || "CZK" }
    : { amount: toNumber(r.estAmount) * qtyOrOne(r.estQty), currency: r.estCurrency || "CZK" };
}

/** What a cost is told apart by: its charge, and one without a code of its own ("other") by its description too. */
export function chargeKey(category: string | null | undefined, description: string | null | undefined): string {
  const code = toChargeCode(category ?? "");
  return code === "other" ? `other ${(description ?? "").trim().toLowerCase()}` : code;
}

/** Whether a master job's share brings its charge: with its real cost, a real one of 0 too. A credit is no cost come. */
export const bringsCharge = (r: Pick<CostBuyRow, "sourceMasterJobRef" | "realAmount">): boolean => !!r.sourceMasterJobRef && realCounts(r) && toNumber(r.realAmount) >= 0;

/**
 * The rows of one job that stay visible but no longer count: a quote's estimate, with no real cost of its own, whose
 * charge the master job has brought at its real cost (Council Outlay 17, R2; owner's decision D3, 30 Dec 2026). The
 * box's real cost is that very cost, come: both counted, the job carried it twice. The box's estimate replaces nothing,
 * and an estimate typed by hand stays. Of a charge the box has in several lines the job gets the ones still estimated
 * too from then on (lib/quoteStanding). repositories/replacedEstimate asks the same of the database.
 */
export function replacedEstimates<T extends CostBuyRow>(rows: readonly T[]): Set<T> {
  const brought = new Set(rows.filter(bringsCharge).map((r) => chargeKey(r.category, r.description)));
  brought.delete("");
  if (!brought.size) return new Set();
  return new Set(rows.filter((r) => !!r.sourceQuoteNumber && !r.sourceMasterJobRef && !realCounts(r) && brought.has(chargeKey(r.category, r.description))));
}

/** The rows of one job its costs are added up from: without replacedEstimates, and without what only owes a collectable on to its agent. */
export function countingRows<T extends CostBuyRow>(rows: readonly T[]): T[] {
  const replaced = replacedEstimates(rows);
  return rows.filter((r) => !replaced.has(r) && !r.collectedSellingId);
}

function rateOf(currency: string, rates: CzkRates): number | null {
  if (!currency || currency === "CZK") return 1;
  const r = rates[currency];
  return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export function jobCostTotals(
  buying: CostBuyRow[],
  selling: CostSellRow[],
  billingCurrency: string,
  rates: CzkRates,
  currency: string,
): JobCostTotals {
  const missing = new Set<string>();
  const czk = (value: number, cur: string): number | null => {
    const r = rateOf(cur, rates);
    if (r === null) {
      missing.add(cur);
      return null;
    }
    return value * r;
  };
  // Costs Breakdown values every row in the billing currency: without its rate nothing is known.
  if (rateOf(billingCurrency || "CZK", rates) === null) missing.add(billingCurrency);

  let cost = 0;
  for (const r of countingRows(buying)) {
    const { amount, currency: cur } = countedCost(r);
    // A cost of 0 needs no rate: a real cost of 0 in a currency without one leaves nothing out.
    if (!amount) continue;
    const v = czk(amount, cur);
    if (v !== null) cost += v;
  }
  let revenue = 0;
  for (const r of selling) {
    // An unticked row is checked for its rate too: Costs Breakdown leaves the whole job out then.
    const v = czk(toNumber(r.amount) * qtyOrOne(r.qty), r.currency || "CZK");
    if (v !== null && countsAsSale(r)) revenue += v;
  }

  const missingCurrencies = [...missing].sort();
  if (missingCurrencies.length) {
    return { revenueCzk: null, costCzk: null, profitCzk: null, revenue: null, cost: null, profit: null, missingCurrencies };
  }
  const shown = rateOf(currency || "CZK", rates);
  const inShown = (v: number) => (shown === null ? null : round2(v / shown));
  return {
    revenueCzk: round2(revenue),
    costCzk: round2(cost),
    profitCzk: round2(revenue - cost),
    revenue: inShown(revenue),
    cost: inShown(cost),
    profit: inShown(revenue - cost),
    missingCurrencies,
  };
}

/**
 * The three figures of a job's Quote card, to the haléř: selling, buying and profit in its own billing currency, each
 * row rounded before it is added up as the card's own calculation does (web costsCalc computeCosts) - jobCostTotals
 * above rounds the sums only, and could differ by a haléř. Null when nothing is entered (the card's "—"), and when a
 * line has no rate: a total that leaves a line out is not shown.
 */
export function quoteCardTotals(buying: CostBuyRow[], selling: CostSellRow[], billingCurrency: string, rates: CzkRates): Omit<ShipmentListTotals, "shipmentId"> {
  const currency = billingCurrency || "CZK";
  const billingRate = rateOf(currency, rates);
  const missing = new Set<string>();
  let leftOut = false;
  const inBilling = (value: number, cur: string): number => {
    const rate = rateOf(cur, rates);
    if (rate === null) missing.add(cur);
    if (billingRate === null) missing.add(currency);
    if (rate === null || billingRate === null) {
      leftOut = true;
      return 0;
    }
    return roundCents((value * rate) / billingRate);
  };

  let filled = false;
  let buyTotal = 0;
  for (const r of countingRows(buying)) {
    const { amount, currency: cur } = countedCost(r);
    if (realCounts(r) || filledIn(r.estAmount)) filled = true;
    if (amount) buyTotal += inBilling(amount, cur);
  }
  let sellTotal = 0;
  for (const r of selling) {
    // An unticked line needs its rate too: the card leaves the job's figures out then.
    const value = inBilling(toNumber(r.amount) * qtyOrOne(r.qty), r.currency || "CZK");
    if (!countsAsSale(r)) continue;
    if (filledIn(r.amount)) filled = true;
    sellTotal += value;
  }
  if (leftOut || !filled) return { currency, selling: null, buying: null, profit: null, missingCurrencies: leftOut ? [...missing].sort() : [] };
  const [sold, bought] = [roundCents(sellTotal), roundCents(buyTotal)];
  return { currency, selling: sold, buying: bought, profit: roundCents(sold - bought), missingCurrencies: [] };
}
