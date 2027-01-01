"use client";

import { Button, Checkbox, Spin } from "antd";
import { HandoverNoteCard } from "@/components/HandoverNoteCard";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingLog } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { CARD, HINT } from "@/styles/ui";
import { checklistCount, logEditing } from "../_lib/sailingLog";
import { AgentRecordCard } from "./AgentRecordCard";
import { CustomersToldCard } from "./CustomersToldCard";
import { RefreshFailed } from "./ReadFailed";
import { SailingTodoCard } from "./SailingTodoCard";

/** The dot before a history line, by what happened. */
const KIND_DOT: Record<string, string> = {
  created: "bg-slate-400",
  changed: "bg-indigo-400",
  stage: "bg-indigo-600",
  note: "bg-slate-400",
  check: "bg-emerald-500",
  linked: "bg-emerald-500",
  moved: "bg-amber-500",
  removed: "bg-red-400",
};

// A sailing's "Checklist and history" (Council Outlay 14, C5): the steps the box goes through, each
// ticked with who and when; a free note for whoever takes the box over; and one list of everything
// that happened to the sailing - its changes, its stages, every shipment that came on, moved on or
// left. For everyone; no money. Ticks and the note are read-only while the service is closed, or not read yet (null).
export function SailingLogTab({
  sailingId,
  service,
  serviceLoading,
  onReadService,
}: {
  sailingId: string;
  service: { closedAt?: string | null } | null;
  serviceLoading: boolean;
  onReadService: () => unknown;
}) {
  const { log, isLoading, refreshFailed, error, refetch, tick, note } = useSailingLog(sailingId);
  const message = useMessages();

  if (isLoading)
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  if (!log)
    return (
      <div className={`${CARD} px-5 py-8 text-center`}>
        <LoadFailed what="the checklist and the history" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      </div>
    );

  const setTick = async (step: string, on: boolean) => {
    try {
      await tick.mutateAsync({ step, done: on });
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const { readOnly, hint: readOnlyHint } = logEditing(service, serviceLoading);

  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="checklist and history" onRetry={refetch} />}
      {!service && !serviceLoading && (
        <p className="m-0 flex flex-wrap items-center gap-3 text-[13px] text-red-600" role="alert">
          <span>{readOnlyHint}</span>
          <Button size="small" onClick={() => void onReadService()}>
            Try again
          </Button>
        </p>
      )}
      <SailingTodoCard sailingId={sailingId} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 items-start">
        <SectionCard title="Checklist" extra={<CountChip count={checklistCount(log.checklist)} />}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {log.checklist.map((item) => (
              <li key={item.step} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <Checkbox checked={!!item.doneAt} disabled={readOnly || tick.isPending} onChange={(e) => void setTick(item.step, e.target.checked)}>
                  <span className={item.doneAt ? "text-slate-900" : "text-slate-700"}>{item.step}</span>
                </Checkbox>
                {item.doneAt && (
                  <span className="text-[12px] text-slate-500">
                    {item.doneByName || "Somebody"} · {businessDateTime(item.doneAt)}
                  </span>
                )}
                {item.offList && <span className="text-[12px] text-amber-700">no longer on the checklist</span>}
              </li>
            ))}
          </ul>
          <p className={`${HINT} m-0 mt-3`}>{readOnlyHint || "A tick keeps who made it and when. Managers set the steps in Co-Loading, Settings."}</p>
        </SectionCard>

        <HandoverNoteCard
          note={{ note: log.note, byName: log.noteByName, at: log.noteAt }}
          readOnly={readOnly}
          readOnlyHint={readOnlyHint}
          placeholder="What whoever takes this box over needs to know: who was promised what, what is still open."
          onSave={(request) => note.mutateAsync(request)}
          saving={note.isPending}
        />
      </div>

      <CustomersToldCard sailingId={sailingId} />

      <AgentRecordCard lines={log.agentRecord ?? []} toAgent={false} time={businessDateTime} />

      <SectionCard title="History" bodyClassName="p-0" extra={<CountChip count={log.history.length} />}>
        <ol className="m-0 list-none p-0">
          {log.history.map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="flex items-baseline gap-3 border-b border-slate-100 px-4 py-2 last:border-b-0">
              <span className={`mt-1.5 h-2 w-2 shrink-0 self-start rounded-full ${KIND_DOT[entry.kind] ?? "bg-slate-400"}`} aria-hidden />
              {/* On a phone who and when stand under the text: beside it they left it one word a line (CO31-1257). */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="min-w-0 break-words text-[13px] text-slate-800 sm:flex-1">{entry.text}</span>
                <span className="text-[12px] text-slate-500 tabular-nums sm:shrink-0 sm:whitespace-nowrap">
                  {entry.by ? `${entry.by} · ` : ""}
                  {businessDateTime(entry.at)}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
          The latest first: the sailing&apos;s changes and stages, its ticks and note, and every shipment that came on, moved on or left. A container&apos;s box costs are not here: managers
          see them on Earnings.
        </p>
      </SectionCard>
    </div>
  );
}
