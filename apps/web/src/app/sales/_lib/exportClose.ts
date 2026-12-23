import { basisUnits, isWonRevision, perUnitBasis, type SalesQuote } from "./salesQuote";
import { PRICING_CLOSED_STATUSES, type QuoteStatus, type SalesQuoteData } from "./types";

// Export PDF closes a quote that has not gone out yet: it is marked as sent (Quoted) and its
// buying and selling can no longer be changed - new prices are a revision of it. A quote that
// went out, or is decided, is printed again as it is. The same wherever a PDF is exported: the
// quote's page, its preview and the Quotes list.

/** Whether exporting the PDF of a quote in this status (as stored) closes it first. */
export function exportClosesQuote(status: QuoteStatus): boolean {
  return !PRICING_CLOSED_STATUSES.includes(status);
}

/**
 * Why a quote that is printed again as it is may not be: only the revision of a Won quote is held, by
 * what holds its e-mail - its new prices (a margin below the floor that no manager approved) reach the
 * customer first with this print (SA30-2446). Any other quote that went out prints as it was sent.
 */
export function reprintBlock(quote: Pick<SalesQuote, "storedStatus" | "data" | "sendBlocked">): string | null {
  return isWonRevision(quote.storedStatus, quote.data) ? (quote.sendBlocked ?? null) : null;
}

const UNIT_NAMES = { wm: "W/M", kg: "chargeable kg", container: "containers" } as const;
// As close as the server's twin takes two quantities for the same.
const TOLERANCE = { wm: 0.002, kg: 0.11, container: 0 } as const;

/**
 * Why an open quote may not be exported from the Quotes list: a line is priced for another cargo than the
 * quote has now (a document was read into it), which only opening the quote puts right - 14.4 W/M went out
 * at the price of 7 (DR30-2215). Null when every line is in step. Twin of the server's
 * pricedCargoGateMessage (quotes/utils/pricedCargo.utils.ts), which refuses the sending from anywhere.
 */
export function pricedCargoBlock(data: SalesQuoteData): string | null {
  for (const line of [...(data.buyingLines ?? []), ...(data.sellingLines ?? [])]) {
    const { basis, qty } = line;
    if (!perUnitBasis(basis) || typeof qty !== "number" || !line.unitPrice) continue;
    const now = basisUnits(data, basis, line.containerType, line.containerLines);
    if (Math.abs(qty - now) <= TOLERANCE[basis]) continue;
    return `It is priced for ${qty} ${UNIT_NAMES[basis]}, and its cargo is ${now} ${UNIT_NAMES[basis]} now — open the quote, which puts its prices right, and check them first`;
  }
  return null;
}

export const EXPORT_CLOSE_TITLE = "Export and close the quote";
export const EXPORT_CLOSE_LABEL = "Export & close";

export function exportCloseDescription(quoteNumber: string): string {
  return `Exporting the PDF closes ${quoteNumber}: it is marked as sent (Quoted) and its buying and selling can no longer be changed. New prices will need a revision. Export and close it?`;
}

/** Said when the print window could not be opened on the click; nothing is closed then. */
export const PRINT_WINDOW_BLOCKED = "The browser blocked the print window. Allow pop-ups for this site and try again.";
