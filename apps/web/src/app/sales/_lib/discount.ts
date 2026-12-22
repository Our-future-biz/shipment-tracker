import type { ExchangeRates } from "@/lib/exchangeRates";
import { roundCents } from "@/lib/money";
import { blockProfitOf, fclBlocks, fclProfitBlock, priceFclBlock, usesFclPricing, withFclPricing } from "./fclPricing";
import type { QuoteProblem } from "./quoteProblem";
import { isTruckingLine, shownMarginState, type RoadMargin } from "./roadQuote";
import { awaitsRate, basisUnits, computeTotals, lineRate, perUnitBasis, withRate, type LivePricing } from "./salesQuote";
import type { CostLine, FclPricing, SalesQuoteData } from "./types";

// A discount on a quote after feedback ("we are 10 % too expensive"): a percentage off each selling
// charge, chosen charge by charge. A Sea FCL quote's selling is made from its buying and each
// charge's profit (fclPricing.ts), so there the discount is taken off the charge's profit - the
// buying stays, and the profit may go below nothing; any other quote's selling lines are lowered
// themselves. Trucking lines are priced by the trucking tariffs and left as they are. The page puts
// the patch on the quote like any other edit, the server then judges the margin as it always does
// (applyDiscount, with the page's steps handed in).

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
    // A line set to its basis before Cargo details had the figure has no rate yet, only the total it keeps (awaitsRate).
    const perUnit = perUnitBasis(line.basis) && !awaitsRate(line);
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
    const off = (n: number) => roundCents(n * (1 - percent / 100));
    const amount = Number(line.amount) || 0;
    // Still waiting for its rate: the total it keeps comes down, and it stays without a rate or a
    // quantity until the cargo is weighed (a rate of 0 would make it nothing).
    if (awaitsRate(line)) return { ...line, amount: off(amount) };
    // A discount changes the rate, never the quantity the line already counts.
    if (perUnitBasis(line.basis)) return withRate(line, off(lineRate(line)), Number(line.qty) || basisUnits(data, line.basis, line.containerType, line.containerLines));
    if (typeof line.unitPrice !== "number") return { ...line, amount: off(amount) };
    // A lump sum that also says how it was counted (a surcharge: 3 × 12.35) keeps saying it right:
    // Costs Breakdown copies it as quantity × unit price. So its unit price comes down, and where
    // quantity × unit price made its amount, it still does (3 × 10.50 = 31.50, not 37.05 less 15 %).
    const qty = Number(line.qty) || 0;
    const unitPrice = off(line.unitPrice);
    const counted = qty > 0 && roundCents(qty * line.unitPrice) === roundCents(amount);
    return { ...line, unitPrice, amount: counted ? roundCents(qty * unitPrice) : off(amount) };
  });
  return { sellingLines };
}

/** What a discount makes of the quote, priced as the page prices it. */
export interface DiscountPreview {
  /** The quote's totals as they are. */
  before: ReturnType<typeof computeTotals>;
  /** And with the discount. */
  after: ReturnType<typeof computeTotals>;
  /**
   * Each charge's selling with the discount, by the key of `discountCharges`, as that lists it: a
   * Sea FCL charge as its block sells it, rounded up to full fives.
   */
  sellingOf: Record<string, number>;
  /**
   * Why the quote could not go out with the discount: a container type left without profit
   * (fclProfitBlock), which the server refuses to send whatever a manager approves. Null when it could.
   */
  blocked: string | null;
}

/** What the discount would make of the quote; null while it cannot be worked out. */
export function discountPreview(data: SalesQuoteData, percents: DiscountPercents, sheet: ExchangeRates, live?: LivePricing): DiscountPreview | null {
  const patch = discountPatch(data, percents, sheet, live);
  if (!patch) return null;
  const changed = { ...data, ...patch };
  const priced = sellsFromProfit(changed) ? fclView(changed, sheet, live) : changed;
  const current = sellsFromProfit(data) ? fclView(data, sheet, live) : data;
  if (!priced || !current) return null;
  // A charge the discount takes all of sells for nothing, so it is no longer listed.
  const after = new Map(discountCharges(changed, sheet, live).map((c) => [c.key, c.amount]));
  return {
    before: computeTotals(current, sheet, live),
    after: computeTotals(priced, sheet, live),
    sellingOf: Object.fromEntries(discountCharges(data, sheet, live).map((c) => [c.key, after.get(c.key) ?? 0])),
    // The page's send check (QuoteWorkflow sendBlocked) on the quote as the page prices it once the discount is on.
    blocked: fclProfitBlock(priced, sheet, live),
  };
}

/** A sentence for the manager and the history: "10 % off Ocean freight, 5 % off Documentation". */
export function discountSummary(charges: readonly DiscountCharge[], percents: DiscountPercents): string {
  const parts = discountedKeys(percents).flatMap(([key, percent]) => {
    const charge = charges.find((c) => c.key === key);
    return charge ? [`${percent} % off ${charge.group ? `${charge.group}: ` : ""}${charge.label}`] : [];
  });
  return parts.join("; ");
}

/** The page's part in applying a discount (QuoteWorkflow). */
export interface DiscountSteps {
  /** Puts a change on the page's quote, as any edit. */
  set: (patch: Partial<SalesQuoteData>) => void;
  /** Saves the quote now: why the server refused it, or null. */
  save: () => Promise<QuoteProblem | null>;
  /** The margin the server judged on the quote as saved (null: no floor applies to it), or why it could not be read. */
  readMargin: () => Promise<{ margin: Pick<RoadMargin, "belowFloor" | "approvalValid" | "needsApproval" | "sellingCzk" | "buyingCzk" | "problem"> | null } | { unread: string }>;
  /** Asks a manager to approve the margin: why that failed, or null. */
  ask: () => Promise<string | null>;
}

/** What came of applying a discount: why it was not saved, or what followed, in words that follow the quote's number. */
export type DiscountApplied =
  | { refused: string }
  | { outcome: "saved" | "no floor" | "not judged" | "within" | "asked" | "not asked"; tone: "success" | "warning"; message: string };

/**
 * Applies a discount: the percentages go onto the quote like any edit, are saved, and the server's
 * verdict on the margin decides what follows - within the guardrails the prices are ready, below them
 * a manager is asked at once (the same question "Ask for approval" sends). `base` is the quote as the
 * discount was chosen on it: the new prices are worked out from it, so applying again after a refused
 * save writes the same prices rather than taking the percentage off the discounted ones. A discount
 * that leaves a container type without profit is refused with nothing changed: no approval of the
 * margin would let that quote go out.
 */
export async function applyDiscount(base: SalesQuoteData, percents: DiscountPercents, sheet: ExchangeRates, live: LivePricing | undefined, steps: DiscountSteps): Promise<DiscountApplied> {
  const patch = discountPatch(base, percents, sheet, live);
  const preview = discountPreview(base, percents, sheet, live);
  if (!patch || !preview) return { refused: "A rate this quote needs is missing, so the discount can't be worked out" };
  if (preview.blocked) return { refused: preview.blocked };
  steps.set(patch);
  const problem = await steps.save();
  // The discounted prices stay on the page, unsaved, as any refused edit does (the banner at the top says so).
  if (problem) {
    return {
      refused:
        problem.kind === "conflict"
          ? `The discount is on the page but not saved - ${problem.reason}. Nothing more is saved from this page until the latest version is loaded (the banner at the top)`
          : `The discount is on the page but not saved - ${problem.reason}. Apply discount again to retry the save: the discount is not taken twice`,
    };
  }
  const read = await steps.readMargin();
  if ("unread" in read) return { outcome: "saved", tone: "warning", message: `discount saved, but its margin could not be read: ${read.unread}` };
  const { margin } = read;
  if (!margin) return { outcome: "no floor", tone: "success", message: "discount applied" };
  if (margin.problem) return { outcome: "not judged", tone: "warning", message: `discount applied, but the margin can't be judged yet: ${margin.problem}` };
  if (shownMarginState(margin) !== "needsApproval") return { outcome: "within", tone: "success", message: "discount applied, the margin is within the guardrails" };
  const notAsked = await steps.ask();
  if (notAsked) {
    return { outcome: "not asked", tone: "warning", message: `discount applied, below the margin floor, but the manager could not be asked: ${notAsked}. Use Ask for approval on the margin panel.` };
  }
  return { outcome: "asked", tone: "success", message: "discount applied; the margin is below the floor, so a manager was asked to approve it" };
}
