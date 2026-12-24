"use client";

import { useState } from "react";
import { Button, Spin } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import { useInvoiceProfileChanges } from "@/hooks/useInvoiceProfile";
import { LoadFailed } from "@/components/LoadFailed";
import { HINT } from "@/styles/ui";

/** Read at first, and with each "Show older changes"; the server gives at most MOST. */
const STEP = 50;
const MOST = 500;

/** Who changed the invoicing details, when, and from what to what: above all the bank accounts customers pay to. */
export function InvoiceProfileChanges() {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(STEP);
  const { data, error, isFetching, isPlaceholderData, refetch } = useInvoiceProfileChanges(open, limit);
  const changes = data?.changes ?? [];
  return (
    <div className="mt-2 border-t border-slate-200 pt-2">
      <Button type="text" size="small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Hide changes" : "Show changes"}
      </Button>
      {open && (
        <div className="mt-2 max-h-[320px] overflow-y-auto">
          {error ? (
            <LoadFailed what="the changes" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
          ) : !data && isFetching ? (
            <Spin size="small" />
          ) : changes.length === 0 ? (
            <span className={HINT}>No changes recorded yet.</span>
          ) : (
            <>
              <ul className="m-0 p-0 list-none flex flex-col gap-3">
                {changes.map((c) => (
                  <li key={c.id} className="text-[13px]">
                    <div className="font-medium text-slate-900">
                      {formatDateTime(c.at)} · {c.by || "Unknown user"}
                    </div>
                    {c.changes.map((x) => (
                      <div key={x.field} className="text-slate-600 break-words">
                        {x.field}: {x.from || "(empty)"} → {x.to || "(empty)"}
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
              {data?.more && (
                <div className="mt-3">
                  {limit < MOST ? (
                    <Button size="small" loading={isPlaceholderData} onClick={() => setLimit((l) => Math.min(l + STEP, MOST))}>Show older changes</Button>
                  ) : (
                    <span className={HINT}>The newest {MOST} changes are shown; older ones exist.</span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
