"use client";

import { Spin } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingBoxCostChanges, useSailingLog, useSailingRemoved, type CoLoadingSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime, formatDate } from "@/lib/date";
import { CARD, EMPTY_STATE } from "@/styles/ui";
import { boxCostChangesOnly, changeWords } from "../_lib/earnings";
import { AgentRecordCard } from "./AgentRecordCard";
import { CustomersToldCard } from "./CustomersToldCard";
import { SailingHistoryCard } from "./SailingHistoryCard";
import { SailingTodoCard } from "./SailingTodoCard";
import { TakenOffList } from "./TakenOffList";

// The page of a cancelled sailing (Council Outlay 19, K14): why, what is still to do - customers to tell, things to put right
// by hand - and the record of it. Nothing else of it can be changed.
export function CancelledSailing({ sailing, isManager }: { /** Managers and admins: they see money. */ isManager: boolean; sailing: CoLoadingSailing & { cancellation: NonNullable<CoLoadingSailing["cancellation"]> } }) {
  const { log, isLoading, error, refetch } = useSailingLog(sailing.id);
  const { removed, isError: removedFailed, error: removedError, refetch: readRemoved } = useSailingRemoved(sailing.id);
  const costs = useSailingBoxCostChanges(sailing.id, isManager);
  const costChanges = boxCostChangesOnly(costs.changes);
  const { at, byName, reason } = sailing.cancellation;
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800" role="status">
        <span className="font-semibold">
          Cancelled by {byName || "somebody"} on {businessDateTime(at)}:
        </span>{" "}
        <span className="[overflow-wrap:anywhere]">{reason}</span>
      </div>
      <SailingTodoCard sailingId={sailing.id} />
      <CustomersToldCard sailingId={sailing.id} cancelled />
      <SectionCard title="Its shipments" extra={<CountChip count={removed.length} />}>
        {removedFailed ? (
          <LoadFailed what="its shipments" error={apiErrorMessage(removedError)} onRetry={() => void readRemoved()} />
        ) : removed.length === 0 ? (
          <p className={`${EMPTY_STATE} m-0 !py-2`}>No shipment was on it.</p>
        ) : (
          <TakenOffList removed={removed} />
        )}
      </SectionCard>
      {/* Its box costs count in no month any more; what they were stays to be read (Council Outlay 19, K14). */}
      {isManager && (costs.isError || costChanges.length > 0) && (
        <SectionCard title="Its box costs" extra={<CountChip count={costChanges.length} />}>
          {costs.isError ? (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              The record of its box costs could not be read - {apiErrorMessage(costs.error)}.
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] text-slate-700">
              {costChanges.map((c) => (
                <li key={c.id}>
                  <span className="text-slate-500 tabular-nums">{businessDateTime(c.changedAt)}</span> · {c.changedByName || "Unknown user"} · {changeWords(c, sailing.containerCount > 1, formatDate)}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
      {isLoading ? (
        <div className="flex justify-center p-10">
          <Spin />
        </div>
      ) : log ? (
        <>
          <AgentRecordCard lines={log.agentRecord ?? []} toAgent={false} time={businessDateTime} />
          <SailingHistoryCard history={log.history} />
        </>
      ) : (
        <div className={`${CARD} px-5 py-6 text-center`}>
          <LoadFailed what="its history" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
        </div>
      )}
    </div>
  );
}
