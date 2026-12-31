"use client";

import type { ReactNode } from "react";
import { Pill } from "@/components/Pill";
import type { AgentBoxCorrection } from "@/hooks/useCoLoadingServices";
import { CORRECTION_KINDS, correctionsInOrder } from "../_lib/agentBoxDetails";

interface BoxCorrectionsProps {
  corrections: readonly AgentBoxCorrection[];
  time: (iso: string) => string;
  /** The button on one that waits; none in the agent's portal. */
  action?: (c: AgentBoxCorrection) => ReactNode;
}

// The agent's corrections of a box that has left, with our answers: read by both sides.
export function BoxCorrections({ corrections, time, action }: BoxCorrectionsProps) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {correctionsInOrder(corrections).map((c) => (
        <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-slate-100 px-4 py-2.5">
          <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-slate-900">
              {CORRECTION_KINDS[c.kind] ?? "Correction"}
              <Pill tone={c.doneAt ? "green" : "amber"}>{c.doneAt ? "Done" : "Waiting"}</Pill>
            </span>
            <span className="whitespace-pre-line text-[13px] text-slate-800 [overflow-wrap:anywhere]">{c.text}</span>
            {c.doneAt && (
              <span className="text-[13px] text-slate-600 [overflow-wrap:anywhere]">
                Answer: {c.answer}
              </span>
            )}
            <span className="text-[12px] text-slate-500 tabular-nums">
              {[c.sentByName, time(c.sentAt)].filter(Boolean).join(" · ")}
              {c.doneAt && ` · answered ${[c.doneByName && `by ${c.doneByName}`, time(c.doneAt)].filter(Boolean).join(", ")}`}
            </span>
          </div>
          {!c.doneAt && action?.(c)}
        </li>
      ))}
    </ul>
  );
}
