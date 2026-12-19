"use client";

import { Pill } from "@/components/Pill";
import { emailBehind, nameOf } from "@/app/shipments/_lib/personNames";
import { usePeopleNames } from "@/app/shipments/_lib/usePeopleNames";
import { EMPTY } from "@/styles/ui";
import { modeLabel } from "../_lib/cockpitAddress";
import { teamFigure } from "../_lib/cockpitTeam";

// What the tabs of Shipments → Managers draw alike: a row's mode chip, a person, and a figure of a people
// table (the Team tab's and the Money tab's). The tags, signal tiles and chip are the cockpits' shared
// ones (components/cockpit/CockpitSignals).

export const dash = <span className={EMPTY}>—</span>;
export const NOBODY_TEXT = "text-red-600 font-medium";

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

// A job with no Freight Mode gets no chip.
export const modeChip = (r: { mode: string }) => {
  const label = modeLabel(r.mode);
  return label ? <Pill tone="slate">{label}</Pill> : null;
};

// A figure in a people table: "–" when it was not read, quiet when it is none, in its colour when it counts something.
export const figure = (value: number | null, hot = "text-slate-900") => (
  <span className={`tabular-nums ${value === null ? "text-slate-400" : value > 0 ? `font-semibold ${hot}` : "text-slate-400"}`} aria-label={value === null ? "Not known" : undefined}>
    {teamFigure(value)}
  </span>
);

/** A column's header with what it counts on hover. */
export const columnHead = (label: string, hint: string) => <span title={hint}>{label}</span>;
