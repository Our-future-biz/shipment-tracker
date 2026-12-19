"use client";

import { usePeopleNames } from "@/hooks/usePeopleNames";
import { emailBehind, nameOf } from "@/lib/personNames";
import { teamFigure } from "./people";

// What the people tables and the hand-over of Shipments → Managers and Trucking → Managers draw alike: a person, and a
// figure of a table with its column's head.

const NOBODY_TEXT = "text-red-600 font-medium";

/**
 * A person a job names (Handled By, Holiday Cover) as people know them: the user's name, the
 * e-mail kept on hover (user council x4). An e-mail no user has reads as it is; nobody reads
 * "Nobody" in red.
 */
export function PersonText({ value }: { value: string }) {
  const names = usePeopleNames();
  if (!value) return <span className={NOBODY_TEXT}>Nobody</span>;
  return <span title={emailBehind(value, names) || undefined}>{nameOf(value, names)}</span>;
}

// A figure in a people table: "–" when it was not read, quiet when it is none, in its colour when it counts something.
export const figure = (value: number | null, hot = "text-slate-900") => (
  <span className={`tabular-nums ${value === null ? "text-slate-400" : value > 0 ? `font-semibold ${hot}` : "text-slate-400"}`} aria-label={value === null ? "Not known" : undefined}>
    {teamFigure(value)}
  </span>
);

/** A column's header with what it counts on hover. */
export const columnHead = (label: string, hint: string) => <span title={hint}>{label}</span>;
