import type { interfaces } from "@/lib/api/client";
import { businessDayOf, formatDate } from "@/lib/date";

const dayWords = (at: string | null) => formatDate(businessDayOf(at));

/** How far our warehouse is with a container of the sailing (Council Outlay 19, W6), for the Master Job card: "stripping, 6 of 9 shipments tallied". */
export function hubBoxWords(b: Pick<interfaces.MasterJobWarehouseBox, "status" | "gateInAt" | "gateOutAt" | "houses" | "housesDone">): string {
  if (b.gateOutAt) return `gone out ${dayWords(b.gateOutAt)}`;
  const of = (done: string) => `${b.housesDone} of ${b.houses} ${b.houses === 1 ? "shipment" : "shipments"} ${done}`;
  switch (b.status) {
    case "Arrived":
      return ["arrived", dayWords(b.gateInAt), "not stripped yet"].filter(Boolean).join(", ");
    case "Stripping":
    case "Stripped":
      return `${b.status.toLowerCase()}, ${of("tallied")}`;
    case "Stuffing":
      return `stuffing, ${of("stuffed")}`;
    case "Planning":
      return [b.gateInAt ? `arrived, ${dayWords(b.gateInAt)}` : "planned", "stuffing not started"].join(", ");
    default:
      return b.status.toLowerCase();
  }
}
