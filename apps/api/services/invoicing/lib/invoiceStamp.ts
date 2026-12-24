import { createHash } from "node:crypto";

// What the user agreed to before issuing. The preview carries a stamp of everything its window shows and the invoice
// prints, and issuing sends it back: anything changed since by a colleague, on the customer's card, or by midnight is
// refused by name, and never ends up on the tax document unseen (the total alone let another customer, tax date or
// VAT code of the same amount through).

/** The parts told apart, and how each is named to the user. */
const PARTS = {
  customer: "the customer",
  terms: "the payment terms",
  duzp: "the DUZP",
  dueDate: "the due date",
  issueDate: "the issue date",
  currency: "the currency",
  rate: "the exchange rate",
  lines: "the lines",
  vat: "the VAT rates",
  issuer: "our invoicing details",
  job: "the quote or the route",
} as const;

export type StampParts = Record<keyof typeof PARTS, unknown>;
const KEYS = Object.keys(PARTS) as (keyof typeof PARTS)[];

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex").slice(0, 12);

/** The stamp of a preview: one short hash per part. */
export const stampOf = (parts: StampParts): string => KEYS.map((k) => `${k}:${hash(parts[k])}`).join(";");

/** What differs between the stamp the user agreed to and the invoice as it would be issued now, by name; [] = nothing. */
export function changedSince(seen: string, now: string): string[] {
  if (seen === now) return [];
  const before = new Map(seen.split(";").map((p) => p.split(":") as [string, string]));
  const after = new Map(now.split(";").map((p) => p.split(":") as [string, string]));
  return KEYS.filter((k) => before.get(k) !== after.get(k)).map((k) => PARTS[k]);
}
