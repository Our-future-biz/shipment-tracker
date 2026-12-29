"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Tooltip } from "antd";
import { XIcon } from "@phosphor-icons/react";
import { Pill } from "@/components/Pill";
import { consignmentHref } from "@/lib/truckingLinks";
import { BTN, BTN_WRAPS, HINT, LABEL_TEXT } from "@/styles/ui";
import { showingLabel, tagsShown, type CockpitSignalFamily } from "./signals";

// What the managers' cockpits with signal tiles draw alike (Shipments → Managers and its Money tab,
// Trucking → Managers): a row's tags, a signal tile, and the chip that says what the cards are narrowed to.

/** The company's clock, wherever the manager sits: "14:05". */
export const PRAGUE_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** A row's tag as the server sends it. */
interface RowTag {
  text: string;
  urgent: boolean;
  kind?: string;
  /** The Trucking consignment it speaks of: the tag opens it (Council Outlay 16, D4) */
  consignmentId?: string;
  /** The shipment whose claims file it speaks of: the tag opens it */
  claimsOf?: string;
  /** More of it, on hover */
  title?: string;
}

/** Where a tag leads, when it speaks of one record. */
const tagLink = (t: RowTag) =>
  t.consignmentId ? { href: consignmentHref(t.consignmentId), title: "Open the consignment" } : t.claimsOf ? { href: `/shipments/${encodeURIComponent(t.claimsOf)}?tab=claim`, title: [t.title, "Open the job's claims"].filter(Boolean).join(" · ") } : null;

const TagPill = ({ tag }: { tag: RowTag }) => (
  <Pill tone={tag.urgent ? "red" : "amber"} className="max-w-full !whitespace-normal break-words">
    {tag.text}
  </Pill>
);

// A row can carry six or eight signals. A card's row shows the first few and how many more there
// are (their words on hover); the dialog shows them all. Narrowed to a signal, that signal's tags
// come first.
export const tagList = (r: { tags: readonly RowTag[] }, signal: CockpitSignalFamily | null, limit?: number) => {
  const { shown, more } = tagsShown(r.tags, signal, limit);
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((t, i) => {
        const link = tagLink(t);
        return link ? (
          <Link key={i} {...link} className="max-w-full hover:underline">
            <TagPill tag={t} />
          </Link>
        ) : (
          <TagPill key={i} tag={t} />
        );
      })}
      {more.length > 0 && (
        <Pill tone="slate" title={more.map((t) => t.text).join("\n")}>
          +{more.length} more
        </Pill>
      )}
    </div>
  );
};

// The tiles' box is the app's button, as CockpitTiles draws its own; a signal tile that is on
// wears the colours of a chip that is on (CHIP_ON). On a phone a long one wraps instead of running off the screen.
const SIGNAL_TILE = `${BTN} ${BTN_WRAPS} !text-slate-700 hover:!text-slate-900`;
const SIGNAL_TILE_ON = "!border-indigo-500 !bg-indigo-50 hover:!bg-indigo-50";

interface SignalTileProps {
  family: CockpitSignalFamily;
  /** The figure as shown ("12", "12+", "–", "…"). */
  value: string;
  /** Red figure: the tile counts something. */
  hot: boolean;
  /** The cards are narrowed to this family. */
  on: boolean;
  /** Narrows the cards to the family, or shows them whole again. */
  onToggle: () => void;
  /** Said on hover under the family's own hint: why the tile has no figure ("Could not be read right now"). */
  notKnown?: string;
  /** What one row is: "job", "consignment". */
  thing?: string;
}

// A signal tile narrows the two cards on its tab to the rows it counts. A zero stays on screen -
// "none" is an answer - but is not red.
export function SignalTile({ family, value, hot, on, onToggle, notKnown, thing = "job" }: SignalTileProps) {
  return (
    <Tooltip
      mouseEnterDelay={0.4}
      title={
        <>
          {family.hint}
          {family.note && <div>{family.note}</div>}
          {notKnown && <div>{notKnown}</div>}
          <div>{on ? `Click again to show every ${thing}.` : `Click to show only these ${thing}s on the cards.`}</div>
        </>
      }
    >
      <button type="button" aria-pressed={on} aria-label={`${family.label}: ${notKnown ? `${value} (${notKnown})` : value}`} onClick={onToggle} className={`${SIGNAL_TILE} ${on ? SIGNAL_TILE_ON : ""}`}>
        <span className="font-medium">{family.label}:</span>
        <span className={`font-bold tabular-nums ${hot ? "text-red-600" : "text-slate-900"}`}>{value}</span>
      </button>
    </Tooltip>
  );
}

/** `wide`: a name of two or three words on one line. */
export function TileGroup({ label, title, wide, children }: { label: string; title: string; wide?: boolean; children: ReactNode }) {
  return (
    <div role="group" aria-label={`${label}: ${title}`} className="flex flex-col sm:flex-row sm:items-start gap-x-3 gap-y-1">
      {/* As high as a tile, so the name sits on the first row's line. */}
      <span title={title} className={`${LABEL_TEXT} !text-slate-500 shrink-0 ${wide ? "sm:w-36" : "sm:w-14"} sm:h-8 flex items-center`}>
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// What the cards are narrowed to, and the way out: the chip of the Shipments list's own filters.
export function SignalChip({ signal, onClear, thing = "job" }: { signal: CockpitSignalFamily; onClear: () => void; thing?: string }) {
  return (
    <ShowingOnly label="Signal the cards are narrowed to">
      <FilterChip label={showingLabel(signal)} onClear={onClear} thing={thing} />
    </ShowingOnly>
  );
}

export function ShowingOnly({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className={HINT}>Showing only:</span>
      {children}
    </div>
  );
}

export function FilterChip({ label, onClear, thing = "job" }: { label: string; onClear: () => void; thing?: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 min-h-7 py-0.5 pl-2.5 pr-1 rounded-lg border border-indigo-200 bg-indigo-50 text-[12px] font-medium text-indigo-700">
      <span className="min-w-0 break-words">{label}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear filter ${label}`}
        title={`Show every ${thing}`}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded cursor-pointer text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <XIcon size={12} weight="bold" aria-hidden />
      </button>
    </span>
  );
}
