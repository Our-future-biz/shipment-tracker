import { isPlainObject } from "./quoteDocument.utils";

// A quote's Shipping terms - what the rate offer includes, excludes and is subject to - come from a
// Terms & Conditions template of Sales Settings, never typed: the quote is not made Ready to Send,
// sent or Won before one is chosen (the margin and warehouse gates' moves).

export const SHIPPING_TERMS_FIRST = "Choose the Shipping terms template first (Shipping terms step): the quote can't be sent without it";

/** What to do when there is no template to choose: a company starts with none for some freight modes (SHP-0306). */
const termsMissing = (mode: string) => `If there is none for ${mode} yet, a manager adds one in Sales Settings, Terms & Conditions`;

/** Why the quote can't move on for its Shipping terms; null once a template is chosen. */
export function shippingTermsGateMessage(data: unknown): string | null {
  const name = isPlainObject(data) ? data.shippingTerms : undefined;
  if (typeof name === "string" && name.trim()) return null;
  const mode = isPlainObject(data) && typeof data.serviceType === "string" ? data.serviceType.trim() : "";
  return `${SHIPPING_TERMS_FIRST}. ${termsMissing(mode || "its freight mode")}`;
}

/**
 * Why the quote can't move on when its template is no longer among the company's (`names`): deleted, or
 * renamed, so its texts are nobody's any more. Null while it is there, or before one is chosen.
 */
export function deletedTermsGateMessage(data: unknown, names: readonly string[]): string | null {
  const raw = isPlainObject(data) ? data.shippingTerms : undefined;
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || names.some((n) => n.trim().toLowerCase() === name.toLowerCase())) return null;
  return `The Shipping terms template ${name} is no longer in Sales Settings (deleted or renamed) — choose another one in the Shipping terms step before the quote goes out`;
}
