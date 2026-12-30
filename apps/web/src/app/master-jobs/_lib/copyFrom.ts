import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { formatDate } from "@/lib/date";
import { fold } from "@/lib/fold";

// Which master jobs the estimated costs are copied from (Council Outlay 17, M4). Pure.

type Lane = Pick<MasterJobItem, "id" | "shippingLine" | "pol" | "pod" | "freightMode" | "tradeDirection">;

const same = (a: string, b: string) => !!a.trim() && fold(a.trim()) === fold(b.trim());

/** Of the same shipping line, on the same route. */
export const onSameLane = (a: Lane, b: Lane): boolean => same(a.shippingLine, b.shippingLine) && same(a.pol, b.pol) && same(a.pod, b.pod);

/** A master job as it is offered: its number, line, route and ETD. */
export const copyFromLabel = (m: MasterJobItem): string =>
  [m.mczNumber, m.shippingLine, m.pol || m.pod ? `${m.pol || "?"} → ${m.pod || "?"}` : "", m.estimatedDeparture ? `ETD ${formatDate(m.estimatedDeparture)}` : ""].filter(Boolean).join(" · ");

/** The master jobs to copy from, in the order given: those of the same line and route, and the others. */
export function copyFromGroups(to: Lane, all: readonly MasterJobItem[]): { label: string; options: { value: string; label: string }[] }[] {
  const others = all.filter((m) => m.id !== to.id);
  const group = (label: string, of: MasterJobItem[]) => (of.length ? [{ label, options: of.map((m) => ({ value: m.id, label: copyFromLabel(m) })) }] : []);
  return [...group("Same line and route", others.filter((m) => onSameLane(to, m))), ...group("Other master jobs", others.filter((m) => !onSameLane(to, m)))];
}
