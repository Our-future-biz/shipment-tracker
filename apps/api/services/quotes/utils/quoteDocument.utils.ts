// A sales quote is stored as one JSON document (quote.data). This file knows which of its keys
// belong to whom, and reads the few values the server has to understand. The document comes
// from browsers, so nothing about its shape is taken for granted.

import { isDeepStrictEqual } from "node:util";

/**
 * Keys only the server writes: the reference, the lifecycle (status, dates, validity, owner,
 * history), what the lifecycle keeps aside, and the rates a sent quote is priced with (`fx`, the
 * ČNB rates stamped on sending; `rates`, what older quotes stored from the retired weekly
 * sheet), and what a pricing from the trucking tariffs recorded and a manager's approval of its
 * margin (`roadPricing`, `marginApproval`), the revision that replaced a revised quote
 * (`replacedBy`), the warehouse's answer about pieces of 12.5 t or more (`warehouseInquiry`), and
 * the Won quote a Won revision was made from (`wonRevisionOf`).
 * A save of the document never changes them.
 */
export const PROTECTED_KEYS = [
  "reference",
  "quoteStatus",
  "substatus",
  "lostReason",
  "lostComment",
  "sentAt",
  "decidedAt",
  "validUntil",
  "validityDays",
  "winProbability",
  "timeline",
  "salesOwner",
  "lifecycleUnreadable",
  "timelineUnreadable",
  "fx",
  "rates",
  "roadPricing",
  "marginApproval",
  "replacedBy",
  "warehouseInquiry",
  "wonRevisionOf",
] as const;

/**
 * Whether a Won quote is the revision of a Won quote (`wonRevisionOf`, set by the server when it
 * is made): Won, yet its validity and its buying and selling stay open to change.
 */
export function isWonRevision(status: string, data: unknown): boolean {
  return status === "won" && isPlainObject(data) && typeof data.wonRevisionOf === "string" && data.wonRevisionOf !== "";
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The document without the keys only the server writes. */
export function stripProtected(doc: Record<string, unknown>): Record<string, unknown> {
  const protectedKeys: readonly string[] = PROTECTED_KEYS;
  return Object.fromEntries(Object.entries(doc).filter(([key]) => !protectedKeys.includes(key)));
}

/**
 * The document a quote starts with: the caller's fields without the keys only the server
 * writes, the reference the quote was given, and the lifecycle keys of its first state.
 * `method` says how the quote was entered and is "manual" unless the caller names another.
 */
export function newDocument(
  reference: string,
  fields: Record<string, unknown>,
  lifecycle: Record<string, unknown>,
): Record<string, unknown> {
  return { method: "manual", ...stripProtected(fields), reference, ...lifecycle };
}

/**
 * The keys a save takes from the stored document instead of the incoming one: those only the
 * server writes. Every other key of the document is the editor's to change.
 */
export function carryKeys(): string[] {
  return [...PROTECTED_KEYS];
}

/**
 * The keys a save of a closed quote takes from the stored document: all of them. Its details and
 * prices are what the customer was given, so whatever the editor sends - a key it changed, added
 * or left out - the document stays as stored. Changes are a revision of the quote.
 */
export function closedCarryKeys(stored: Record<string, unknown>, incoming: Record<string, unknown>): string[] {
  return [...new Set([...PROTECTED_KEYS, ...Object.keys(stored), ...Object.keys(incoming)])];
}

/**
 * Whether a save would change the stored document: any key the editor may change has another value, is
 * new or is left out. Values are compared as JSON ones, whatever order their keys come in.
 */
export function changesDocument(stored: Record<string, unknown>, incoming: Record<string, unknown>): boolean {
  return !isDeepStrictEqual(stripProtected(stored), stripProtected(incoming));
}

/**
 * Why the document's buying or selling lines cannot be stored, or null when they can: each side is a
 * list, and each line an object whose `type` (the charge's label) is text. The Sales page reads
 * every line's type, and a line without one sent straight to the API broke the quote's page.
 */
export function costLinesProblem(data: Record<string, unknown>): string | null {
  for (const [key, side] of [
    ["buyingLines", "buying"],
    ["sellingLines", "selling"],
  ] as const) {
    const value = data[key];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) return `${key} must be a list of ${side} lines`;
    const at = value.findIndex((line) => !isPlainObject(line) || typeof line.type !== "string");
    if (at >= 0) return `${side} line ${at + 1} has no type (the charge it is)`;
  }
  return null;
}
