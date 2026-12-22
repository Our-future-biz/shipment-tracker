import type { CostLine, SalesQuoteData } from "./types";

// What a quote that has not gone out yet needs before it is e-mailed: whom it is for and a price.
// Twin of the server's quotedGateMessage (quotes quotedGate.utils), which refuses it as Quoted in the
// same words; by then the message to the customer would be written already. The Valid until date is
// not asked here: the e-mail's own dialog asks for it.

const isPriced = (line: CostLine) => Number(line.amount) >= 0.005 || Number(line.unitPrice) >= 0.005;

/** Why the quote is not e-mailed yet, naming what it lacks; null when it has a customer and a price. */
export function incompleteBlock(data: Pick<SalesQuoteData, "customerName" | "customerId" | "sellingLines">): string | null {
  const missing: string[] = [];
  if (!data.customerName?.trim() && !data.customerId?.trim()) missing.push("customer");
  if (!(data.sellingLines ?? []).some(isPriced)) missing.push("selling price");
  if (!missing.length) return null;
  return `The quote has no ${missing.join(" or ")} yet — fill ${missing.length === 1 ? "it" : "them"} in before the quote goes to the customer`;
}
