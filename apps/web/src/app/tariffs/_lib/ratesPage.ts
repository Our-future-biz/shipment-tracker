import { formatNumber } from "@/lib/number";

// Pure helpers of a version's table of prices, which is read a page at a time.

/** The page to show: the one asked for, or the last there is when a file read again has fewer rows. */
export const pageWithin = (page: number, total: number, pageSize: number) => Math.min(page, Math.max(1, Math.ceil(total / pageSize)));

/** "1,101–1,120 of 1,120" */
export const rangeText = (total: number, [from, to]: readonly [number, number]) => `${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(total)}`;

/** What an empty table says: that it loads, that it could not be read, or that there is nothing. */
export function emptyRowsText(state: { read: boolean; failed: boolean; filtered: boolean }, noun: "prices" | "rates"): string {
  if (!state.read) return state.failed ? `The ${noun} could not be loaded.` : "Loading…";
  if (state.filtered) return noun === "prices" ? "No rows match." : "No rates match.";
  return noun === "prices" ? "No rows were read." : "No rates were read.";
}
