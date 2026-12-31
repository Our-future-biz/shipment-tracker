import type { ReactNode } from "react";
import { HINT } from "@/styles/ui";

// How the agent portal's tables look on a phone (Council Outlay 18, H6): a card per row in place of columns that scroll sideways.

export function PhoneCards({ children }: { children: ReactNode }) {
  return <ul className="m-0 list-none p-0">{children}</ul>;
}

interface PhoneCardProps {
  /** Before the title: its tick. */
  tick?: ReactNode;
  title: ReactNode;
  marks?: ReactNode;
  /** One line each; an empty one is left out. */
  lines?: readonly ReactNode[];
  /** Large buttons, side by side under the lines. */
  actions?: ReactNode;
  picked?: boolean;
  dim?: boolean;
}

export function PhoneCard({ tick, title, marks, lines = [], actions, picked, dim }: PhoneCardProps) {
  return (
    <li className={`flex gap-3 border-b border-slate-100 px-4 py-3 text-[14px] ${picked ? "bg-indigo-50/60" : ""} ${dim ? "text-slate-400" : "text-slate-700"}`}>
      {/* The tick answers a touch around it too. */}
      {tick && <div className="shrink-0 [&_label]:-m-2 [&_label]:p-2">{tick}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 text-[15px] font-semibold [overflow-wrap:anywhere]">{title}</span>
          {marks}
        </div>
        {lines.map((line, i) => line && <div key={i} className="min-w-0 text-[13px] [overflow-wrap:anywhere]">{line}</div>)}
        {actions && <div className="mt-1.5 flex flex-wrap gap-2 [&>*]:flex-1">{actions}</div>}
      </div>
    </li>
  );
}

/** What is done with the ticked rows, always in reach of the thumb: fixed at the bottom of the screen, with room under the page for it. */
export function PhoneBar({ words, children }: { words: string; children: ReactNode }) {
  return (
    <>
      <div className="h-32" aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-2 border-t border-slate-200 bg-white px-4 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))] shadow-lg">
        <span className={HINT} role="status">
          {words}
        </span>
        <div className="flex flex-wrap gap-2 [&>*]:flex-1">{children}</div>
      </div>
    </>
  );
}
