"use client";

import { useState } from "react";
import { Spin } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { useCoLoadingHistory } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { HINT, LINK } from "@/styles/ui";
import { RefreshFailed } from "./ReadFailed";

// Who changed what, and when (owner's decision, 29 Dec 2026): a service's closings, edits and removed
// sailings, or - without a service - the company's Co-Loading settings. Shut until it is asked for.
export function ChangeHistory({ serviceId }: { serviceId: string | null }) {
  const [open, setOpen] = useState(false);
  const { history, isLoading, refreshFailed, error, refetch } = useCoLoadingHistory(serviceId, open);
  const what = serviceId === null ? "history of the settings" : "history of the service";
  return (
    <div>
      <button type="button" className={`${LINK} cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? `Hide the ${what}` : `Show the ${what}`}
      </button>
      {open && refreshFailed && <RefreshFailed what={what} onRetry={refetch} />}
      {open &&
        (isLoading ? (
          <div className="flex justify-center p-4">
            <Spin />
          </div>
        ) : !history ? (
          <LoadFailed what={`the ${what}`} error={apiErrorMessage(error)} onRetry={() => void refetch()} />
        ) : history.length === 0 ? (
          <p className={`${HINT} m-0 mt-2`}>Nothing was changed since this is kept.</p>
        ) : (
          <ul className="m-0 mt-2 flex max-h-[320px] list-none flex-col gap-1.5 overflow-y-auto p-0 text-[13px] text-slate-700">
            {history.map((entry) => (
              <li key={entry.id} className="[overflow-wrap:anywhere]">
                <span className="text-slate-500 tabular-nums">{businessDateTime(entry.at)}</span> · {entry.by || "Unknown user"} · {entry.text}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
