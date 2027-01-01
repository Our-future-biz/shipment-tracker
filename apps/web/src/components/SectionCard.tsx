"use client";

import { useId, type ReactNode } from "react";
import { DownOutlined, UpOutlined } from "@ant-design/icons";
import { CARD, CARD_TITLE } from "@/styles/ui";

// What a card that folds and one that does not have in common: the frame, the indigo header bar
// and the type of the title.
// (styles/ui.ts: CARD, CARD_BAR, CARD_TITLE.)
const CARD_CLASS = `${CARD} min-w-0`;
const HEADER_CLASS = "px-4 flex max-md:flex-wrap items-center gap-x-2.5 gap-y-2 min-h-[42px] bg-indigo-50";
const TITLE_CLASS = CARD_TITLE;

interface SectionCardProps {
  title: string;
  extra?: ReactNode;
  // Centred in the header bar between the title and `extra`, e.g. a search box. Not for a folding card.
  middle?: ReactNode;
  // A slimmer header bar.
  dense?: boolean;
  /** `extra` takes a line of its own on every screen where the title would not fit beside it, and the title is never cut. Not for a folding card. */
  wrapHeader?: boolean;
  children: ReactNode;
  bodyClassName?: string;
  // Makes the card fold. Its header is then one button, so the card opens and closes with one
  // click or one key - and `extra`, which stands inside that button, holds no control of its own.
  fold?: {
    open: boolean;
    onToggle: () => void;
    // Before the title: the number of a step, a tick.
    leading?: ReactNode;
    // One grey line beside the title, which gives way where the header is narrow.
    subtitle?: string;
  };
}

// White card with the app's indigo section header, as used on the shipment detail tabs.
export function SectionCard({ title, extra, middle, dense, wrapHeader, children, bodyClassName = "p-4", fold }: SectionCardProps) {
  const bodyId = useId();

  if (!fold) {
    return (
      <section className={CARD_CLASS}>
        <div className={`${HEADER_CLASS} ${dense ? "py-2" : "py-2.5"} ${wrapHeader ? "flex-wrap" : ""} border-b border-indigo-100 rounded-t-xl`}>
          <h3 className={`min-w-0 ${wrapHeader ? "" : "truncate"} ${TITLE_CLASS}`} title={title}>
            {title}
          </h3>
          {/* On a phone it takes a line of its own, under the title and `extra`. */}
          {middle && <div className="flex-1 min-w-0 flex justify-center max-md:order-last max-md:basis-full">{middle}</div>}
          {extra && <div className={`ml-auto shrink-0 max-md:max-w-full flex max-md:flex-wrap items-center gap-2 ${wrapHeader ? "max-w-full flex-wrap" : ""}`}>{extra}</div>}
        </div>
        <div className={bodyClassName}>{children}</div>
      </section>
    );
  }

  return (
    <section className={CARD_CLASS}>
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={fold.open}
          aria-controls={bodyId}
          onClick={fold.onToggle}
          className={`w-full ${HEADER_CLASS} py-2.5 text-left cursor-pointer transition-colors hover:bg-indigo-100/70 ${
            fold.open ? "rounded-t-xl border-b border-indigo-100" : "rounded-xl"
          }`}
        >
          {fold.leading}
          <span className={`shrink-0 ${TITLE_CLASS}`}>{title}</span>
          <span className="flex-1 min-w-0 truncate text-[12px] font-normal text-slate-500">{fold.subtitle}</span>
          {extra && <span className="shrink-0 flex items-center gap-2">{extra}</span>}
          {/* The icon's own colour needs "!": antd gives icons `color: inherit` in unlayered CSS, which wins over a plain utility. */}
          {fold.open ? <UpOutlined className="shrink-0 text-[10px] !text-slate-500" /> : <DownOutlined className="shrink-0 text-[10px] !text-slate-500" />}
        </button>
      </h3>
      {/* A folded card keeps its content in the page but out of reach (inert): the Tab key goes
          through what is on screen only. */}
      <div id={bodyId} inert={!fold.open} className={`grid transition-[grid-template-rows] duration-300 ease-out ${fold.open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="min-h-0 min-w-0 overflow-clip">
          <div className={bodyClassName}>{children}</div>
        </div>
      </div>
    </section>
  );
}

interface CountChipProps {
  count: ReactNode;
}

// The count beside a card title, in the card's `extra`: how many rows the card holds ("12", "6 open").
export function CountChip({ count }: CountChipProps) {
  return (
    <span className="rounded-full bg-white border border-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 tabular-nums">
      {count}
    </span>
  );
}

interface PillTabsProps<K extends string> {
  tabs: readonly { key: K; label: string; title?: string }[];
  active: K;
  onChange: (key: K) => void;
}

// Row of pill-shaped sub-tabs. The key type follows the tabs, so a handler gets the exact key.
export function PillTabs<K extends string>({ tabs, active, onChange }: PillTabsProps<K>) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key}
            type="button"
            aria-pressed={on}
            title={t.title}
            onClick={() => onChange(t.key)}
            className={[
              "flex items-center h-8 px-3 rounded-lg border text-[13px] font-medium transition-colors cursor-pointer",
              on ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50",
            ].join(" ")}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
