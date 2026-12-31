"use client";

import { CountChip, SectionCard } from "@/components/SectionCard";
import type { AgentRecordLine } from "@/hooks/useCoLoadingServices";
import { HINT } from "@/styles/ui";
import { recordBy } from "../_lib/agentRecord";

// Who did what between us and the handling agent on one sailing (Council Outlay 18, T2), read by both sides: the agent in its
// portal, our people in the sailing's history. `toAgent`: read in the portal, where our people are not named.
export function AgentRecordCard({ lines, toAgent, time }: { lines: readonly AgentRecordLine[]; toAgent: boolean; time: (iso: string) => string }) {
  if (lines.length === 0) return null;
  return (
    <SectionCard title={toAgent ? "What was done" : "With the handling agent"} bodyClassName="p-0" extra={<CountChip count={lines.length} />}>
      <ol className="m-0 max-h-[480px] list-none overflow-auto p-0">
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline gap-3 border-b border-slate-100 px-4 py-2">
            <span className={`mt-1.5 h-2 w-2 shrink-0 self-start rounded-full ${line.side === "ours" ? "bg-indigo-500" : "bg-amber-500"}`} aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
              <span className="min-w-0 text-[13px] text-slate-800 [overflow-wrap:anywhere] sm:flex-1">{line.text}</span>
              <span className="text-[12px] text-slate-500 tabular-nums sm:shrink-0 sm:whitespace-nowrap">
                {recordBy(line, toAgent)} · {time(line.at)}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className={`${HINT} m-0 px-4 py-2.5`}>{toAgent ? "What you did and what we did on this sailing, the latest first, in Prague time. It is kept for good." : "What the agent did and what it was told, the latest first. The agent reads the same in its portal, without our names and internal reasons."}</p>
    </SectionCard>
  );
}
