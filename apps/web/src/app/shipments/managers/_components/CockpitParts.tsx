"use client";

import { Pill } from "@/components/Pill";
import { EMPTY } from "@/styles/ui";
import { modeLabel } from "../_lib/cockpitAddress";

// What the tabs of Shipments → Managers draw alike: a row's mode chip. The tags and signal tiles, and a person
// and a figure of a people table, are the cockpits' shared ones (components/cockpit CockpitSignals, PeopleParts).

export const dash = <span className={EMPTY}>—</span>;

// A job with no Freight Mode gets no chip.
export const modeChip = (r: { mode: string }) => {
  const label = modeLabel(r.mode);
  return label ? <Pill tone="slate">{label}</Pill> : null;
};
