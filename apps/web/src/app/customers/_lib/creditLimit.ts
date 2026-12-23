// The credit limit as the server takes it (customerUpdate: from 0 to 999,999,999,999.99). A figure out
// of range is said to be and Save waits; it is never clamped to the nearest limit, as the number field
// would - its clamp on Enter came after the save had already taken the figure from before. Pure.

import { normalizeMoneyInput } from "./customerMoney";

export const CREDIT_LIMIT_MAX = 999_999_999_999.99;

/** Why this credit limit cannot be saved, or null. Empty is no limit, which always can. */
export function creditLimitProblem(limit: number | null): string | null {
  if (limit === null) return null;
  if (limit < 0) return "The credit limit cannot be below 0. Empty the field for no limit.";
  if (limit > CREDIT_LIMIT_MAX) return `The credit limit can be at most ${CREDIT_LIMIT_MAX.toLocaleString("en-US", { maximumFractionDigits: 2 })}.`;
  return null;
}

// Dots alone between groups of three: "1.250.000" can only be thousands, "12.500" is either.
const DOT_THOUSANDS = /^-?[1-9]\d{0,2}(\.\d{3}){2,}$/;
const ONE_DOT_GROUP = /^-?[1-9]\d{0,2}\.\d{3}$/;

const withoutSpaces = (text: string) => text.replace(/\s/g, "");

/** The typed limit as text the number field reads: as every amount (normalizeMoneyInput), and "1.250.000" as 1250000. */
export function creditLimitText(typed: string | undefined): string {
  const text = withoutSpaces(typed ?? "");
  return DOT_THOUSANDS.test(text) ? text.replace(/\./g, "") : normalizeMoneyInput(text);
}

/** For antd InputNumber's `parser`, typed as moneyInputParser is. */
export const creditLimitParser = (typed: string | undefined) => creditLimitText(typed) as unknown as number;

/** Text that is no number ("abc", "1.2.3"): it must not count as an emptied field, nor leave the figure typed before it. */
export function creditLimitNotANumber(typed: string): boolean {
  const text = withoutSpaces(typed);
  return text !== "" && (/[^\d.,-]/.test(text) || !/\d/.test(text) || Number.isNaN(Number(creditLimitText(text))));
}

/** What to say about a limit that reads two ways ("12.500": 12,500 or 12.5), or null. */
export function creditLimitAmbiguity(typed: string): string | null {
  const text = withoutSpaces(typed);
  if (!ONE_DOT_GROUP.test(text)) return null;
  const whole = text.replace(".", "");
  return `"${text}" can mean ${Number(whole).toLocaleString("en-US")} or ${Number(text)}. Type ${whole} or ${Number(text)}.`;
}
