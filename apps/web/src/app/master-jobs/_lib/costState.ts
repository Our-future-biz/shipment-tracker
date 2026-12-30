import type { interfaces } from "@/lib/api/client";
import type { PillTone } from "@/components/Pill";

// How far a master job's costs are, in the words of its row on the list (Council Outlay 17, M1). Pure.

type State = interfaces.MasterJobCostState;

export const COST_STATES = ["Invoices missing", "Split not processed", "Changed since split", "Not all shared out", "No costs yet", "Complete"];

/** Each thing still open, else that there is none. */
export function costStateMarks(s: State): { text: string; tone: PillTone }[] {
  if (!s.costs && s.split !== "out_of_date") return [{ text: "No costs yet", tone: "slate" }];
  const open: { text: string; tone: PillTone }[] = [];
  if (s.invoicesMissing) open.push({ text: `Invoices missing ${s.invoicesMissing} of ${s.costs}`, tone: "amber" });
  if (s.split === "not_processed") open.push({ text: "Split not processed", tone: "amber" });
  if (s.split === "out_of_date") open.push({ text: "Changed since split", tone: "amber" });
  // Until the split is processed as it is now, what is on no shipment only waits for that.
  else if (s.split !== "not_processed" && s.notShared) open.push({ text: "Not all shared out", tone: "amber" });
  return open.length ? open : [{ text: "Complete", tone: "green" }];
}

/** "3 of 6 billed"; "" without a shipment. */
export const billedWords = (s: State): string => (s.shipments ? `${s.billed} of ${s.shipments} billed` : "");

export const costStateText = (s: State | undefined): string => (s ? [...costStateMarks(s).map((m) => m.text), billedWords(s)].filter(Boolean).join("; ") : "");

/** What is furthest from complete first. */
const rank = (s: State | undefined): number => {
  if (!s) return 9;
  const [first] = costStateMarks(s);
  return COST_STATES.findIndex((name) => first!.text.startsWith(name));
};
export const compareCostStates = (a: State | undefined, b: State | undefined): number => rank(a) - rank(b) || (b?.invoicesMissing ?? 0) - (a?.invoicesMissing ?? 0);
