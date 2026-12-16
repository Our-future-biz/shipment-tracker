import type { CostLine, SalesQuoteData } from "./types";
import { computeCargo, quoteCurrency } from "./salesQuote";

// Overweight on a Sea LCL quote: a shipment of over 2 t whose cargo is dense - under 2.2 cbm per
// ton - is charged an Overweight surcharge. The selling line is put to Pricing at 0 for Sales to
// price; leaving Pricing with it still at 0, or removing it, asks why, and the reason is kept on
// the quote. It is selling only: nobody bills it to us.

/** The weight over which a Sea LCL shipment can be overweight, in kg. */
export const OVERWEIGHT_KG = 2000;
/** The weight ratio under which it is: cbm per ton of cargo. */
export const OVERWEIGHT_RATIO = 2.2;
/** The selling line of the surcharge carries this pair id (it has no buying line). */
export const OVERWEIGHT_PAIR_ID = "overweight-surcharge";
export const OVERWEIGHT_DESCRIPTION = "Overweight surcharge";

/** Whether the quote is charged an Overweight surcharge: Sea LCL, over 2 t, under 2.2 cbm/t. */
export function isOverweight(data: SalesQuoteData): boolean {
  if (data.serviceType !== "Sea LCL") return false;
  const cargo = computeCargo(data);
  return cargo.grossWeight > OVERWEIGHT_KG && cargo.weightRatio !== null && cargo.weightRatio < OVERWEIGHT_RATIO;
}

const isSurcharge = (l: CostLine) => l.pairId === OVERWEIGHT_PAIR_ID;
const unpriced = (l: CostLine) => !(Number(l.amount) > 0);

/** The surcharge's selling line as it is put to Pricing: at 0, in the quote's currency. */
export function overweightLine(data: SalesQuoteData): CostLine {
  return {
    type: "Handling",
    chargeCode: "handling",
    description: OVERWEIGHT_DESCRIPTION,
    currency: quoteCurrency(data),
    amount: 0,
    value: 1,
    basis: "lumpsum",
    pairId: OVERWEIGHT_PAIR_ID,
  };
}

/**
 * The selling lines and the reason as the cargo has them: an overweight quote gets the surcharge
 * line at 0 - unless it has one, or it was removed with a reason; a priced surcharge needs no
 * reason. A quote no longer overweight loses the line while it is still at 0 (a priced one is
 * Sales' own to keep or remove), but keeps the reason: this runs on every keystroke, and typing
 * 1 000 kg over with 1 100 passes 1, 11 and 110 - each "not overweight" for a moment - which
 * dropped the reason and put the line back at 0 once the weight was whole again (SAL-0590). A
 * reason on a quote that is not overweight asks nothing and is printed nowhere; it goes as the
 * Cargo step is left or the status changes (staleOverweightReason). Null when nothing changes.
 */
export function withOverweight(data: SalesQuoteData): Pick<SalesQuoteData, "sellingLines" | "overweightReason"> | null {
  const selling = data.sellingLines ?? [];
  const line = selling.find(isSurcharge);
  if (isOverweight(data)) {
    if (!line) return data.overweightReason ? null : { sellingLines: [...selling, overweightLine(data)] };
    return data.overweightReason && !unpriced(line) ? { overweightReason: undefined } : null;
  }
  return line && unpriced(line) ? { sellingLines: selling.filter((l) => !isSurcharge(l)) } : null;
}

/**
 * The change that drops the reason of a quote no longer overweight, made as the Cargo step is left
 * or the status changes - when the heavy pieces of a lighter shipment go too (staleHeavyPieces) -
 * and not as the weight is typed. Kept on, it would stand for a later cargo that is overweight again
 * and keep that one's surcharge off without asking. Null when there is nothing to drop. The server
 * does the same as the status changes (quotes staleCargo.utils).
 */
export function staleOverweightReason(data: SalesQuoteData): Pick<SalesQuoteData, "overweightReason"> | null {
  return data.overweightReason && !isOverweight(data) ? { overweightReason: undefined } : null;
}

/** Whether leaving Pricing asks why there is no surcharge: overweight, its line still at 0, and no reason given. */
export function overweightUnexplained(data: SalesQuoteData): boolean {
  if (!isOverweight(data) || data.overweightReason) return false;
  const line = (data.sellingLines ?? []).find(isSurcharge);
  return !!line && unpriced(line);
}

/** Whether a selling line is the surcharge still at 0: the customer's quotation leaves it out. */
export const unpricedOverweight = (line: CostLine): boolean => isSurcharge(line) && unpriced(line);
