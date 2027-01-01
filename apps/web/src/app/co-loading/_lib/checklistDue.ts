// The due day of each step of the sailings' checklist as the settings window holds it (Council Outlay 19, K13), and the day on
// a sailing in words. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";

/** A step's due day as typed; no days: none. */
export interface DueTyped {
  step: string;
  days: number | null;
  side: string;
  from: string;
}

/** From which day, and on which side of it, in one list. */
export const DUE_CHOICES: readonly { value: string; label: string }[] = [
  { value: "before:cutoff", label: "days before cut-off" },
  { value: "after:cutoff", label: "days after cut-off" },
  { value: "before:departure", label: "days before departure" },
  { value: "after:departure", label: "days after departure" },
  { value: "before:eta", label: "days before ETA" },
  { value: "after:eta", label: "days after ETA" },
];
export const DUE_DAYS_MAX = 60;
const START = { side: "before", from: "cutoff" };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One row per step typed, each with its due day or none. */
export const dueRows = (steps: readonly string[], due: readonly DueTyped[]): DueTyped[] => steps.map((step) => ({ days: null, ...START, ...due.find((d) => same(d.step, step)), step }));

/** One step's due day typed. */
export const withDueOf = (due: readonly DueTyped[], row: DueTyped): DueTyped[] => [...due.filter((d) => !same(d.step, row.step)), row];

/** The due days that are sent: of the steps on the list that have days. */
export const dueToSend = (steps: readonly string[], due: readonly DueTyped[]): interfaces.ChecklistDue[] =>
  dueRows(steps, due).flatMap((d, i, all) => (d.days === null || all.findIndex((o) => same(o.step, d.step)) !== i ? [] : [{ step: d.step, days: d.days, side: d.days === 0 ? "before" : d.side, from: d.from }]));

/** The due days once the steps are typed anew: a step renamed in its place keeps its day. */
export function dueAfterTyping(before: readonly string[], after: readonly string[], due: readonly DueTyped[]): DueTyped[] {
  if (before.length !== after.length) return [...due];
  return after.reduce<DueTyped[]>((now, step, i) => {
    const was = before[i]!;
    if (same(was, step) || after.some((s) => same(s, was)) || before.some((s) => same(s, step))) return now;
    const held = now.find((d) => same(d.step, was));
    return held ? [...now.filter((d) => d !== held && !same(d.step, step)), { ...held, step }] : now;
  }, [...due]);
}

/** Why a due day cannot be saved, or null. */
export function dueProblem(steps: readonly string[], due: readonly DueTyped[]): string | null {
  const bad = dueRows(steps, due).find((d) => d.days !== null && (!Number.isInteger(d.days) || d.days < 0 || d.days > DUE_DAYS_MAX));
  return bad ? `${bad.step}: give the days as a whole number from 0 to ${DUE_DAYS_MAX}.` : null;
}

/** When a step of a sailing is due: "due 12.01.2027 · 2 days before cut-off", or that its day is not known yet. */
export const dueOnSailing = (due: NonNullable<interfaces.SailingChecklistItem["due"]>): string => (due.day ? `due ${formatDate(due.day)} · ${due.words}` : `${due.words} (that day is not known yet)`);

/** The due days in words behind a checklist: " (due: VGM sent 2 days before cut-off)"; "" for none. */
export const dueListWords = (due: readonly interfaces.ChecklistDue[]): string =>
  due.length === 0 ? "" : ` (due: ${due.map((d) => `${d.step} ${d.days} ${(DUE_CHOICES.find((c) => c.value === `${d.side}:${d.from}`)?.label ?? "").replace(/^days/, d.days === 1 ? "day" : "days")}`).join(", ")})`;
