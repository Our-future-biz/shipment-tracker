// The credit limit as the server takes it (customerUpdate: from 0 to 999,999,999,999.99). A figure out
// of range is said to be and Save waits; it is never clamped to the nearest limit, as the number field
// would - its clamp on Enter came after the save had already taken the figure from before. Pure.

export const CREDIT_LIMIT_MAX = 999_999_999_999.99;

/** Why this credit limit cannot be saved, or null. Empty is no limit, which always can. */
export function creditLimitProblem(limit: number | null): string | null {
  if (limit === null) return null;
  if (limit < 0) return "The credit limit cannot be below 0. Empty the field for no limit.";
  if (limit > CREDIT_LIMIT_MAX) return `The credit limit can be at most ${CREDIT_LIMIT_MAX.toLocaleString("en-US", { maximumFractionDigits: 2 })}.`;
  return null;
}
