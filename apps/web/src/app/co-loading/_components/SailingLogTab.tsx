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
import { dueOnSailing } from "../_lib/checklistDue";
import { checklistCount, logEditing } from "../_lib/sailingLog";
import { AgentRecordCard } from "./AgentRecordCard";
import { CustomersToldCard } from "./CustomersToldCard";
import { RefreshFailed } from "./ReadFailed";
import { SailingHistoryCard } from "./SailingHistoryCard";
import { SailingTodoCard } from "./SailingTodoCard";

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
                {item.due && !item.doneAt && (
                  <span className={`text-[12px] ${item.overdue ? "font-medium text-amber-700" : "text-slate-500"}`}>
                    {item.overdue ? "overdue · " : ""}
                    {dueOnSailing(item.due)}
                  </span>
                )}
                {item.offList && <span className="text-[12px] text-amber-700">no longer on the checklist</span>}
              </li>
            ))}
          </ul>
          <p className={`${HINT} m-0 mt-3`}>{readOnlyHint || "A tick keeps who made it and when. Managers set the steps and their due days in Co-Loading, Settings."}</p>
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

      <SailingHistoryCard history={log.history} />
    </div>
  );
}
