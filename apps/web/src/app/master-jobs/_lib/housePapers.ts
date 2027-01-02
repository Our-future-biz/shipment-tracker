import type { MasterJobHousePaper, MasterJobHousePapers } from "@/hooks/useHousePapers";
import type { PillTone } from "@/components/Pill";

// The words of the papers grid (Council Outlay 17, H2). Pure.

export type PaperKey = "bill" | "invoice" | "packingList" | "customs";
export const PAPER_KEYS: readonly PaperKey[] = ["bill", "invoice", "packingList", "customs"];

/** A paper as its cell shows it; no `text`: a dash. */
export function paperCell(paper: MasterJobHousePaper | undefined, bill: string, houseBill = "House B/L"): { text: string; tone: PillTone; title: string | undefined } {
  const files = paper?.fileNames.join("\n");
  switch (paper?.state) {
    case "received":
      return { text: "Received", tone: "green", title: files };
    case "declined":
      return { text: "Declined", tone: "red", title: `Declined by customs, a new one is needed:\n${files}` };
    case "master":
      return { text: `Under the ${bill}`, tone: "slate", title: `It has no ${houseBill} number, so this one is its bill:\n${files}` };
    case "missing":
      return { text: "Missing", tone: "amber", title: undefined };
    case "not_needed":
      return { text: "", tone: "slate", title: "Not needed" };
    default:
      return { text: "", tone: "slate", title: undefined };
  }
}

/** "4 of 6": how many of the shipments that need the paper have it; "" when none needs it. */
export function papersReceived(houses: readonly MasterJobHousePapers[], key: PaperKey): { text: string; complete: boolean } {
  const needed = houses.filter((h) => h[key].state !== "not_needed");
  const have = needed.filter((h) => h[key].state === "received" || h[key].state === "master").length;
  return { text: needed.length === 0 ? "" : `${have} of ${needed.length}`, complete: have === needed.length };
}
