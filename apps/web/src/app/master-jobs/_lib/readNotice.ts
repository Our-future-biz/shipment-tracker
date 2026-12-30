import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";

// The words beside what a carrier's notice says about a master job (Council Outlay 17, B4). Pure.

const GOES_TO: Record<interfaces.MasterJobReadItem["group"], string> = {
  vessel: "On the master job and all its shipments",
  date: "On the master job and all its shipments",
  actual: "The real date, on the master job and all its shipments: tick it once you are sure",
  milestone: "On the shipments in the container",
  lastFreeDay: "Sets the free time clock of the shipments in the container",
  event: "An event on the shipments",
  notKept: "",
};

/** After a refusal, the ticks beside the notice as it is now: what the person ticked and is still there as it was. What changed, or is new, is theirs to tick. */
export const ticksLeft = (ticked: ReadonlySet<string>, items: readonly Pick<interfaces.MasterJobReadItem, "key" | "refusal">[]): Set<string> =>
  new Set(items.flatMap((i) => (ticked.has(i.key) && !i.refusal ? [i.key] : [])));

/** What it is about, what it replaces and where it goes; a line each. */
export function readItemWords(item: interfaces.MasterJobReadItem): string[] {
  const replaced = /^\d{4}-\d{2}-\d{2}$/.test(item.replaces) ? formatDate(item.replaces) : item.replaces;
  return [[item.containers.join(", "), item.note].filter(Boolean).join(" · "), replaced && `Replaces ${replaced}`, item.refusal ? "" : GOES_TO[item.group]].filter(Boolean);
}
