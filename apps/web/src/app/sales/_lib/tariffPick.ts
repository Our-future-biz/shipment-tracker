import { containerType } from "@/lib/cargo";
import { roundCents } from "@/lib/money";
import { uuid } from "@/lib/uuid";
import { offerBoxes, pricedCargoLines, type OfferBoxes, type ToQuoteCurrency } from "./tariffQuote";
import type { CostLine, PricedInputs, SalesQuoteData } from "./types";

// What the lines a picked tariff makes (railQuote, collectionQuote, oceanQuote) have in common: what
// they remember of the pick, the container lines they are charged for, and what surcharges keep of
// those they replace.

/** A weight or a size as pricedInputs keep it: a plain number to 3 decimals; "" when not known. */
export const inputNumber = (value: number | null): string => (value === null ? "" : String(Math.round(value * 1000) / 1000));

/** The line a tariff was picked on, priced for `inputs` on the day `pricedOn`: what the user said of its price before (that it holds, that it was changed by hand) goes. */
export function pickedLine(line: CostLine, inputs: PricedInputs, pricedOn: string): CostLine {
  const next: CostLine = { ...line, pricedInputs: inputs, pricedOn };
  delete next.pricedHeld;
  delete next.priceByHand;
  return next;
}

/**
 * The boxes an offer prices (offerBoxes): `prices[i]` is for the quote's container line `cargoLines[i]`.
 * An offer for some of the container lines only - the others were not ticked, or the tariff has no price
 * for them - names its own in every freight line, so the lines are known to be for these and are not
 * taken for the others later.
 */
export function pickedBoxes(quote: SalesQuoteData, prices: Parameters<typeof offerBoxes>[1], cargoLines: readonly number[]): OfferBoxes {
  if (pricedCargoLines(quote).every((i) => cargoLines.includes(i))) return offerBoxes(quote, prices, cargoLines);
  const containers = (quote.containers ?? []).map((c, i) => (cargoLines.includes(i) && !c.id ? { ...c, id: uuid() } : c));
  const { boxes } = offerBoxes({ ...quote, containers }, prices, cargoLines);
  const linesOfType = (type: string) => cargoLines.filter((i) => containerType(containers[i]?.type) === type).map((i) => containers[i]!.id!);
  return { boxes: boxes.map((b) => (b.only ? b : { ...b, only: linesOfType(b.type) })), containers };
}

/**
 * The surcharge lines of a new pick, each with what the user set on the charge it replaces - the same
 * surcharge first, else the same charge of the catalogue: its profit, its "All in" tick and its pairing
 * with a selling line. `replaced`: the lines the pick takes the place of.
 */
export function withChargeSettings(lines: readonly CostLine[], replaced: readonly CostLine[]): CostLine[] {
  const unused = replaced.filter((r) => r.basis !== "container");
  const take = (match: (r: CostLine) => boolean): CostLine | undefined => {
    const at = unused.findIndex(match);
    return at < 0 ? undefined : unused.splice(at, 1)[0];
  };
  const same = lines.map((l) => take((r) => r.chargeCode === l.chargeCode && r.description === l.description));
  return lines.map((l, i) => {
    const from = same[i] ?? (l.chargeCode === "other" ? undefined : take((r) => r.chargeCode === l.chargeCode));
    if (!from) return l;
    const next: CostLine = { ...l };
    if (from.chargeProfit) next.chargeProfit = from.chargeProfit;
    if (from.inAllIn !== undefined) next.inAllIn = from.inAllIn;
    if (from.pairId) next.pairId = from.pairId;
    return next;
  });
}

/**
 * What the buying lines of an offer come to in the quote's currency: each line converted and rounded
 * to cents by itself, as the quote's totals add them up - the whole converted at once is a cent off
 * them. `prices` are the freight's (boxes of one type at one price are one line), `charges` the other
 * lines. Null when a currency has no rate.
 */
export function linesInQuoteCurrency(
  prices: readonly { type: string; price: number; amount: number; currency: string }[],
  charges: readonly { amount: number; currency: string }[],
  quoteCurrency: string,
  toQuoteCurrency: ToQuoteCurrency,
): number | null {
  const freight = new Map<string, { amount: number; currency: string }>();
  for (const p of prices) {
    const key = `${containerType(p.type)}|${p.price}`;
    freight.set(key, { currency: p.currency, amount: (freight.get(key)?.amount ?? 0) + p.amount });
  }
  let sum = 0;
  for (const l of [...freight.values(), ...charges]) {
    const converted = l.currency === quoteCurrency ? l.amount : toQuoteCurrency(l.amount, l.currency);
    if (converted === null) return null;
    sum += roundCents(converted);
  }
  return roundCents(sum);
}
