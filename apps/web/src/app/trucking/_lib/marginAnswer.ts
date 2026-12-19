import type { TruckingApprovalMargin, TruckingApprovalStanding } from "@/hooks/useTruckingApprovals";
import { businessDateTime } from "@/lib/date";
import { formatMoney } from "./tariffs";

// What a margin below the floor is answered by, and what whoever booked it reads meanwhile (Owl Council 4, step 4).

export interface MarginFigure {
  label: string;
  value: string;
  /** The one that is below the floor */
  low?: true;
}

const czk = (v: number | null) => (v === null ? "not known" : formatMoney(v, "CZK"));

export function marginFigures(m: TruckingApprovalMargin): MarginFigure[] {
  return [
    { label: "Sell", value: czk(m.sellCzk) },
    { label: m.buyReal ? "Buy (invoiced)" : "Buy", value: czk(m.buyCzk) },
    { label: "Margin", value: `${czk(m.marginCzk)}${m.marginPercent === null ? "" : ` (${m.marginPercent} %)`}`, low: true },
    { label: "Floor at this price", value: czk(m.floorCzk) },
    { label: "Haulier", value: m.haulier || "No trip yet" },
  ];
}

const NAMES_SHOWN = 4;

/** Since when it waits and who may answer it. */
export function standingText({ since, canAnswer, nobodyHere }: TruckingApprovalStanding): string {
  const waits = `Waiting for a manager since ${businessDateTime(since)}.`;
  if (nobodyHere) return `${waits} No manager at work today may answer it; the admins see it in their bell.`;
  if (!canAnswer) return `${waits} Who may answer it could not be read.`;
  const rest = canAnswer.length - NAMES_SHOWN;
  return `${waits} May answer today: ${canAnswer.slice(0, NAMES_SHOWN).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}.`;
}
