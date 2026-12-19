import type { TruckingManagersResult } from "@/hooks/useTruckingManagersResult";
import { formatMoney } from "../../_lib/tariffs";

// The result line of Trucking → Managers (Owl Council 4, K28): how the last 7 days went. The figures are Reports' own.

/** The Reports tab on the same seven days, which are its default. */
export const RESULT_HREF = "/trucking?tab=reports";

export interface ResultFigure {
  key: string;
  label: string;
  value: string;
  /** Drawn red */
  bad?: boolean;
  hint: string;
}

const percent = (v: number | null) => (v === null ? "not measured" : `${v} %`);

/** What the line says, in order. A loss is red; a figure with nothing to measure says so and is never a 0. */
export function resultFigures(r: TruckingManagersResult): ResultFigure[] {
  const margin = r.marginCzk === null ? "not measured" : `${formatMoney(r.marginCzk, "CZK")}${r.marginPercent === null ? "" : ` (${r.marginPercent} %)`}`;
  const { consignments, marginCzk } = r.belowFloor;
  return [
    { key: "delivered", label: "Delivered", value: String(r.delivered), hint: "Consignments delivered in these days" },
    { key: "margin", label: "Margin", value: margin, bad: (r.marginCzk ?? 0) < 0, hint: "Of the Road consignments delivered, as in Reports; internal billing left out" },
    { key: "onTime", label: "On time", value: percent(r.onTimePercent), hint: "Against the first promised day, as in Reports" },
    { key: "firstAttempt", label: "First attempt", value: percent(r.firstAttemptPercent), hint: "Delivered without a failed delivery before, as in Reports" },
    {
      key: "belowFloor",
      label: "Approved below the floor",
      value: consignments ? `${consignments}, together ${formatMoney(marginCzk, "CZK")}` : "0",
      bad: consignments > 0 && marginCzk < 0,
      hint: "Consignments whose margin a manager approved in these days, with their margins as last approved; delivered or not",
    },
  ];
}
