import type { FigureTotal } from "./houseFigures";
import { figure } from "./houseFigures";

// The shipments' totals against the Master B/L's own figures (Council Outlay 17, H1). Only a mark, never a stop (D16):
// the stripping count decides. Pure.

const MAX_DECIMALS = 2;
const rounded = (n: number) => Number(n.toFixed(MAX_DECIMALS));
const shown = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: MAX_DECIMALS });

export interface BillDifference {
  /** "+3", "-12.5", "0"; "" when the two can't be compared. */
  text: string;
  differs: boolean;
  /** What it means, or why there is none. */
  why: string;
}

/** `onBill`: the figure as typed on the Master B/L; `bill`: what that is called ("MBL"). */
export function billDifference(sum: FigureTotal, onBill: string | null | undefined, bill: string): BillDifference {
  const none = (why: string): BillDifference => ({ text: "", differs: false, why });
  const typed = (onBill ?? "").trim();
  if (!typed) return none(`Not filled in on ${bill} Details`);
  const its = figure(typed);
  if (its === null) return none(`"${typed}" on ${bill} Details is not one number`);
  if (sum.have === 0) return none("No shipment has it yet");
  // A sum with a gap in it says nothing of the difference.
  if (sum.have < sum.of) return none(`Only ${sum.have} of the ${sum.of} shipments have it`);
  const gap = rounded(sum.total - its);
  if (gap === 0) return { text: "0", differs: false, why: `The same as on the ${bill}` };
  return { text: `${gap > 0 ? "+" : "-"}${shown(Math.abs(gap))}`, differs: true, why: `The shipments have ${shown(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than the ${bill}` };
}
