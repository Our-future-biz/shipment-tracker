import type { interfaces } from "@/lib/api/client";

// Why a master job's cost is on no shipment, in words (Council Outlay 17, M2 and M3). Pure.

type Why = interfaces.MasterJobResultLeftOver["why"];

export const LEFT_OVER_WHY: Record<Why, string> = {
  not_in_split: "Not in the split",
  not_processed: "Split not processed since",
  nobody: "No unbilled shipment to carry it",
  over: "The shipments carry more than it costs",
  deleted: "Cost deleted, still on a shipment",
};
