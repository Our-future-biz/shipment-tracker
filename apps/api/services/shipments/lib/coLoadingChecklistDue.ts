// When the steps of a sailing's checklist are due (Council Outlay 19, K13): so many days before or after its cut-off, its
// departure or its arrival. A step not ticked by then is overdue: an amber mark, never the bell. Pure.

import { addDays } from "../../../lib/businessDate";
import type { ChecklistDue } from "../interfaces/interfaces";

export const DUE_FROM = ["cutoff", "departure", "eta"] as const;
export type DueFrom = (typeof DUE_FROM)[number];
export const DUE_FROM_LABEL: Readonly<Record<DueFrom, string>> = { cutoff: "cut-off", departure: "departure", eta: "ETA" };
export const DUE_DAYS_MAX = 60;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isFrom = (v: string): v is DueFrom => DUE_FROM.includes(v as DueFrom);

/** The due days as a manager set them, made ready to keep: in the order of the steps, each for a step of the list, none twice. */
export function cleanDue(steps: readonly string[], due: readonly ChecklistDue[]): { due: ChecklistDue[] } | { error: string } {
  for (const d of due) {
    const step = d.step.trim();
    if (!steps.some((s) => same(s, step))) return { error: `"${step.slice(0, 60)}" has a due day and is not a step of the list.` };
    if (!Number.isInteger(d.days) || d.days < 0 || d.days > DUE_DAYS_MAX) return { error: `${step}: give the days as a whole number from 0 to ${DUE_DAYS_MAX}.` };
    if ((d.side !== "before" && d.side !== "after") || !isFrom(d.from)) return { error: `${step}: say whether it is due before or after the cut-off, the departure or the ETA.` };
    if (due.filter((o) => same(o.step, step)).length > 1) return { error: `"${step}" has two due days.` };
  }
  return {
    due: steps.flatMap((step) => {
      const d = due.find((o) => same(o.step, step));
      return d ? [{ step, days: d.days, side: d.days === 0 ? "before" : d.side, from: d.from }] : [];
    }),
  };
}

/** The due days a company set for its services of a direction; those of steps no longer on the list are left out. */
export function dueFor(setting: { checklistImportDue?: ChecklistDue[] | null; checklistExportDue?: ChecklistDue[] | null } | null, direction: string, steps: readonly string[]): ChecklistDue[] {
  const own = (direction === "export" ? setting?.checklistExportDue : setting?.checklistImportDue) ?? [];
  return own.filter((d) => steps.some((s) => same(s, d.step)));
}

/** "2 days before cut-off", "on the ETA". */
export function dueWords(d: Pick<ChecklistDue, "days" | "side" | "from">): string {
  const from = isFrom(d.from) ? DUE_FROM_LABEL[d.from] : d.from;
  return d.days === 0 ? `on the day of the ${from}` : `${d.days} ${d.days === 1 ? "day" : "days"} ${d.side} ${from}`;
}

/** The days of a sailing the steps are due from; null where not known: no step is due from it then. */
export interface DueDates {
  cutoffDate: string | null;
  departureDate: string | null;
  /** The ATA, else the carrier's ETA, else the one worked out from the service's transit days. */
  eta: string | null;
}

/** The day this step is due on, YYYY-MM-DD; null when it has none, or the sailing's own day is not known. */
export function dueDay(step: string, due: readonly ChecklistDue[], dates: DueDates): string | null {
  const d = due.find((o) => same(o.step, step));
  const from = !d ? null : d.from === "cutoff" ? dates.cutoffDate : d.from === "departure" ? dates.departureDate : dates.eta;
  return d && from ? addDays(from, d.side === "after" ? d.days : -d.days) : null;
}

/** The steps nobody ticked whose day has passed, in the order of the list. None once the box is emptied: its work is done. */
export function overdueSteps(items: readonly { step: string; doneAt: string | null; offList?: true }[], due: readonly ChecklistDue[], dates: DueDates, stage: string, today: string): string[] {
  if (stage === "devanned") return [];
  return items.filter((i) => !i.offList && i.doneAt === null).map((i) => ({ step: i.step, day: dueDay(i.step, due, dates) })).filter((i) => i.day !== null && i.day < today).map((i) => i.step);
}

/** A change of the due days in words, for the settings' history: what each changed step is due by now. Values as dueAsText keeps them. */
export function dueChangeWords(which: string, oldValue: string, newValue: string): string {
  const [was, now] = [oldValue, newValue].map((v) => new Map(v.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("\t")), l.slice(l.indexOf("\t") + 1)] as const)));
  const parts = [...[...now!].filter(([step, words]) => was!.get(step) !== words).map(([step, words]) => `${step} ${words}`), ...[...was!.keys()].filter((step) => !now!.has(step)).map((step) => `${step} with no due day`)];
  return `Due days for ${which} sailings: ${parts.join("; ") || "the order changed"}`;
}
export const dueAsText = (due: readonly ChecklistDue[]): string => due.map((d) => `${d.step}\t${dueWords(d)}`).join("\n");

/** A sailing's checklist with each step's due day, and those that are overdue. */
export function withDue<T extends { step: string; doneAt: string | null; offList?: true }>(items: readonly T[], due: readonly ChecklistDue[], dates: DueDates, stage: string, today: string): (T & { due?: { words: string; day: string | null }; overdue?: true })[] {
  const late = overdueSteps(items, due, dates, stage, today);
  return items.map((i) => {
    const d = i.offList ? undefined : due.find((o) => same(o.step, i.step));
    return d ? { ...i, due: { words: dueWords(d), day: dueDay(i.step, due, dates) }, ...(late.includes(i.step) ? { overdue: true as const } : {}) } : i;
  });
}

/** The days of a sailing as the steps are due from them: its arrival as the Master Job holds it, before the one worked out. */
export const dueDatesOf = (s: { cutoffDate: string | null; departureDate: string | null; etaPort?: string | null; masterJobArrival?: { estimatedArrival: string | null; actualArrival: string | null } | null }): DueDates => ({
  cutoffDate: s.cutoffDate,
  departureDate: s.departureDate,
  eta: s.masterJobArrival?.actualArrival ?? s.masterJobArrival?.estimatedArrival ?? s.etaPort ?? null,
});
