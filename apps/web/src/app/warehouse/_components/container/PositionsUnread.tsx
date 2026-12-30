"use client";

import { LoadFailed } from "@/components/LoadFailed";
import type { useGateLog } from "@/hooks/useGateLog";
import { positionsUnknown } from "@/app/warehouse/_lib/containerPlan";

type PositionsRead = Pick<ReturnType<typeof useGateLog>, "movements" | "unread" | "isFetching" | "loadError" | "reload">;

/** Said where positions are picked for a container while their list is being read, or when it could not be (also again: it may be out of date). */
export function PositionsUnread({ read, none, className }: { read: PositionsRead; none: boolean; className: string }) {
  if (read.unread === "failed")
    return (
      <div className={className}>
        <LoadFailed what="the positions" error={read.loadError ?? (read.movements.length ? "this list may be out of date" : "no connection")} onRetry={read.reload} />
      </div>
    );
  return positionsUnknown(read, none) ? <div className={`${className} text-xs text-slate-400`}>Loading the positions…</div> : null;
}
