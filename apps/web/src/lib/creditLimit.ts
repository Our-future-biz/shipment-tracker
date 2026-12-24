import { round2 } from "@/lib/money";

// How much of a credit limit is used, in the same per cent and colours wherever it is shown - the customer's card and
// Finance tab, and Accounts Receivable → By customer (the owner's decision, 23 Dec 2026): amber from 70 %, red from
// 90 %; the words "Over limit" only once more is owed than the limit.

export const LIMIT_AMBER_FROM_PCT = 70;
export const LIMIT_RED_FROM_PCT = 90;

/** More is owed than the limit allows, in whole cents; without a limit (0) nothing is over it. */
export const isAboveLimit = (owed: number, limit: number): boolean => limit > 0 && round2(owed) > round2(limit);

/**
 * The share of the limit in use as a whole per cent; null without a limit. 100 is said only when exactly the limit is
 * owed: a cent above it is 101, a cent below it 99, so the figure never contradicts "Over limit".
 */
export function limitUsedPercent(owed: number, limit: number): number | null {
  if (!(limit > 0)) return null;
  const pct = Math.round((owed / limit) * 100);
  if (isAboveLimit(owed, limit)) return Math.max(101, pct);
  return round2(owed) < round2(limit) ? Math.min(99, pct) : pct;
}

/** The colour of that per cent; undefined below the amber mark or without a limit. */
export function limitTone(pct: number | null): "amber" | "red" | undefined {
  if (pct === null) return undefined;
  if (pct >= LIMIT_RED_FROM_PCT) return "red";
  return pct >= LIMIT_AMBER_FROM_PCT ? "amber" : undefined;
}
