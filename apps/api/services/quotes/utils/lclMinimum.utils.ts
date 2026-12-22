import { linesOf } from "../lib/quoteMargin";
import { isPlainObject } from "./quoteDocument.utils";

/** The least W/M a Sea LCL line per W/M is charged for (web sales/_lib/salesQuote.ts MIN_LCL_WM, which prices the lines so). */
export const MIN_LCL_WM = 1;

/**
 * Why a Sea LCL quote can't go out for a line still charged for less than the minimum W/M, or null. The
 * page prices such lines when the quote is opened, so only one nobody opened since the minimum came has
 * them (sent in bulk from the list): its price goes up, which is for somebody to see first.
 */
export function lclMinimumGateMessage(data: unknown): string | null {
  if (!isPlainObject(data) || data.serviceType !== "Sea LCL") return null;
  const below = [...linesOf(data.buyingLines), ...linesOf(data.sellingLines)].find((l) => l.basis === "wm" && Number(l.qty) > 0 && Number(l.qty) < MIN_LCL_WM);
  if (!below) return null;
  return `It is priced for ${Number(below.qty)} W/M, and Sea LCL is charged for ${MIN_LCL_WM} W/M at least — open the quote, which puts its prices right, and check them first`;
}
