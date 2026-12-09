import type { ExchangeRates } from "@/lib/exchangeRates";
import { roundCents } from "@/lib/money";
import { blockProfitOf, fclBlocks, priceFclBlock, usesFclPricing, withFclPricing } from "./fclPricing";
import { isTruckingLine } from "./roadQuote";
import { basisUnits, computeTotals, lineRate, perUnitBasis, withRate, type LivePricing } from "./salesQuote";
import type { CostLine, FclPricing, SalesQuoteData } from "./types";

// A discount on a quote after feedback ("we are 10 % too expensive"): a percentage off each selling
// charge, chosen charge by charge. A Sea FCL quote's selling is made from its buying and each
// charge's profit (fclPricing.ts), so there the discount is taken off the charge's profit - the
// buying stays, and the profit may go below nothing; any other quote's selling lines are lowered
// themselves. Trucking lines are priced by the trucking tariffs and left as they are. Pure: the page
// puts the patch on the quote like any other edit, the server then judges the margin as it always does.

/** One charge a discount can be put on. */
export interface DiscountCharge {
  /** "fcl:<index in the buying lines>" or "sell:<index in the selling lines>". */
  key: string;
  /** The container type of its block ("40' HC", "Per shipment"); "" outside the FCL layout. */
  group: string;
  /** The charge and its description. */
  label: string;
  /** What it sells for now as the quote shows it (the ROE % included), per unit where it is priced per unit; in `currency`. */
  amount: number;
  currency: string;
  /** The unit `amount` is per ("ctr", "W/M", "40' HC"); "" for the whole charge. */
  per: string;
}

/** The highest discount a charge can be given: all of its price. */
export const MAX_DISCOUNT_PERCENT = 100;

const labelOf = (line: CostLine) => [line.type, line.description].filter((part, i, all) => part && all.indexOf(part) === i).join(" - ");

// The quote as an open Sea FCL quote has it, the selling made from the buying and profit: what the page shows and edits.
const fclView = (data: SalesQuoteData, sheet: ExchangeRates, live?: LivePricing): SalesQuoteData | null => {
  const fcl = withFclPricing(data, sheet, live, { roundUp: true, open: true });
  return fcl && { ...data, ...fcl };
};

/** Whether the quote's selling is made from its buying and profit (Sea FCL) rather than typed. */
export const sellsFromProfit = (data: SalesQuoteData): boolean => usesFclPricing(data, false);

/**
 * The charges of a quote that can be discounted, in the order the quote shows them. Empty while a
 * rate a charge needs is missing, and for a charge that sells for nothing.
 */
export function discountCharges(data: SalesQuoteData, sheet: ExchangeRates, live?: LivePricing): DiscountCharge[] {
  const currency = data.currency || "EUR";
  if (sellsFromProfit(data)) {
    const view = fclView(data, sheet, live);
    if (!view) return [];
    return fclBlocks(view).flatMap((block) => {
      const priced = priceFclBlock(view, sheet, block, live);
      return priced.charges.flatMap((c) => {
        const amount = c.selling ?? 0;
        if (!c.takesProfit || c.buying === null || amount <= 0) return [];
        return [{ key: `fcl:${c.index}`, group: block.label, label: labelOf(view.buyingLines![c.index]!), amount, currency, per: block.perContainer ? "ctr" : "" }];
      });
    });
  }
  return (data.sellingLines ?? []).flatMap((line, i) => {
    const amount = Number(line.amount) || 0;
    if (isTruckingLine(line) || amount <= 0) return [];
    const perUnit = perUnitBasis(line.basis);
    return [{ key: `sell:${i}`, group: "", label: labelOf(line), amount: perUnit ? lineRate(line) : amount, currency: line.currency || currency, per: perUnit ? line.unit || "unit" : "" }];
  });
}

/** The percentages as the person typed them: a key of `discountCharges` and a number; blank and 0 mean no discount. */
export type DiscountPercents = Record<string, number | null | undefined>;

/** Why a set of percentages cannot be applied, in words; null when it can. */
export function discountProblem(percents: DiscountPercents): string | null {
  const values = Object.values(percents).map((v) => Number(v) || 0);
  if (values.some((v) => v < 0 || v > MAX_DISCOUNT_PERCENT)) return `A discount is between 0 and ${MAX_DISCOUNT_PERCENT} %`;
  if (!values.some((v) => v > 0)) return "Enter a discount for at least one charge";
  return null;
}

/** The charges that get a discount, with the percentage each gets. */
export const discountedKeys = (percents: DiscountPercents): [string, number][] =>
  Object.entries(percents).flatMap(([key, v]) => (Number(v) > 0 ? [[key, Number(v)] as [string, number]] : []));

/**
 * What the discount changes of the quote: a Sea FCL quote's buying lines (each discounted charge's
 * profit, as a sum) and its profit setting, any other quote's selling lines. Null while a rate it
 * needs is missing. The page's own edit then makes the selling of the first kind, as for any change.
 */
export function discountPatch(data: SalesQuoteData, percents: DiscountPercents, sheet: ExchangeRates, live?: LivePricing): Partial<SalesQuoteData> | null {
  const chosen = discountedKeys(percents);
  if (sellsFromProfit(data)) {
    const view = fclView(data, sheet, live);
    if (!view) return null;
    const buyingLines = [...(view.buyingLines ?? [])];
    const blocks: FclPricing["blocks"] = { ...view.fclPricing?.blocks };
    for (const block of fclBlocks(view)) {
      const priced = priceFclBlock(view, sheet, block, live);
      for (const c of priced.charges) {
        const percent = chosen.find(([key]) => key === `fcl:${c.index}`)?.[1];
        if (!percent || !c.takesProfit || c.buying === null) continue;
        // The selling before the ROE % is buying + profit; the discount comes off it, out of the profit.
        const profit = roundCents(c.profit - ((c.buying + c.profit) * percent) / 100);
        buyingLines[c.index] = { ...buyingLines[c.index]!, chargeProfit: { mode: "sum", value: profit } };
        blocks[block.key] = { ...blockProfitOf(view, block.key), perCharge: true };
      }
    }
    return { buyingLines, fclPricing: { ...view.fclPricing, blocks } };
  }
  const sellingLines = (data.sellingLines ?? []).map((line, i) => {
    const percent = chosen.find(([key]) => key === `sell:${i}`)?.[1];
    if (!percent || isTruckingLine(line)) return line;
    const rate = roundCents(lineRate(line) * (1 - percent / 100));
    // A discount changes the rate, never the quantity the line already counts.
    const discounted = withRate(line, rate, Number(line.qty) || basisUnits(data, line.basis, line.containerType));
    // A lump sum that also says how it was counted (a surcharge: 2 × 25.00) keeps saying it right:
    // Costs Breakdown copies it as quantity × unit price.
    if (!perUnitBasis(line.basis) && typeof line.unitPrice === "number") discounted.unitPrice = roundCents(line.unitPrice * (1 - percent / 100));
    return discounted;
  });
  return { sellingLines };
}

/** The quote's totals as they are, and as they would be with the discount; null while it cannot be worked out. */
export function discountPreview(
  data: SalesQuoteData,
  percents: DiscountPercents,
  sheet: ExchangeRates,
  live?: LivePricing,
): { before: ReturnType<typeof computeTotals>; after: ReturnType<typeof computeTotals> } | null {
  const patch = discountPatch(data, percents, sheet, live);
  if (!patch) return null;
  const changed = { ...data, ...patch };
  const priced = sellsFromProfit(changed) ? fclView(changed, sheet, live) : changed;
  const current = sellsFromProfit(data) ? fclView(data, sheet, live) : data;
  if (!priced || !current) return null;
  return { before: computeTotals(current, sheet, live), after: computeTotals(priced, sheet, live) };
}

/** A sentence for the manager and the history: "10 % off Ocean freight, 5 % off Documentation". */
export function discountSummary(charges: readonly DiscountCharge[], percents: DiscountPercents): string {
  const parts = discountedKeys(percents).flatMap(([key, percent]) => {
    const charge = charges.find((c) => c.key === key);
    return charge ? [`${percent} % off ${charge.group ? `${charge.group}: ` : ""}${charge.label}`] : [];
  });
  return parts.join("; ");
}
