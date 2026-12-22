import { lineAmount, linesOf } from "../lib/quoteMargin";
import { isPlainObject } from "./quoteDocument.utils";

// What a quote needs to go to the customer as Quoted, however it goes there - the status, the e-mail's
// "Mark as sent", Export & close, in bulk or by the API: whom it is for, a price, and how long it holds.
// Asked only of a quote that has not gone out yet: one sent before without them can still be worked
// with. The web asks for the date in every one of those dialogs; the rest it shows in these words.

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const isPriced = (line: Record<string, unknown>) => lineAmount(line) >= 0.005 || Number(line.unitPrice) >= 0.005;

/** What the quote still lacks to be Quoted, as the page names it. */
export function missingForQuoted(data: unknown, validUntil: string | null): string[] {
  const d = isPlainObject(data) ? data : {};
  const missing: string[] = [];
  if (!text(d.customerName) && !text(d.customerId)) missing.push("customer");
  if (!linesOf(d.sellingLines).some(isPriced)) missing.push("selling price");
  if (!validUntil) missing.push("Valid until date");
  return missing;
}

/** Why the quote can't be made Quoted, naming all it lacks; null when it lacks nothing. */
export function quotedGateMessage(data: unknown, validUntil: string | null): string | null {
  const missing = missingForQuoted(data, validUntil);
  if (!missing.length) return null;
  const named = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} or ${missing.at(-1)}`;
  return `The quote has no ${named} yet — fill ${missing.length === 1 ? "it" : "them"} in before the quote goes to the customer`;
}
