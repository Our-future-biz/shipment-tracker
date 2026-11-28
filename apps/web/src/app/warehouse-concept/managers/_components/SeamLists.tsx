"use client";

import { useState } from "react";
import Link from "next/link";
import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { useGateOutOverrides, useMissingAfterCount } from "@/hooks/useWarehouseManagersLists";
import { businessToday, formatDateTime } from "@/lib/date";
import { EMPTY, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { Card } from "../../_components/tabs/shared";
import { monthLabel, monthOf, shiftMonth } from "../_lib/waiverMonth";

// Missing after count (Test Council S5-Q5, answer (c)): a line a finished stock count did not find was
// only listed on that count - it stayed on hand, releasable, and nobody was asked to look. Here is the
// list to work through: find the cargo (the next count that scans it takes it off the list), or confirm
// it gone on its stock line. Nothing is held by it.
export function MissingAfterCount({ linked }: { /** Rows link to their gate record (not for who sees only this page). */ linked: boolean }) {
  const { rows, isLoading, isError } = useMissingAfterCount();
  return (
    <Card title="Missing after a stock count" bodyClassName="p-0" extra={rows.length > 0 ? <span className="font-semibold text-slate-700">{rows.length}</span> : undefined}>
      {isError ? (
        <div className={EMPTY}>Could not load the list.</div>
      ) : isLoading ? (
        <div className={EMPTY}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className={EMPTY}>Nothing a finished count missed is still on hand.</div>
      ) : (
        <>
          <p className={`${HINT} m-0 px-4 pt-3`}>Expected by a finished count and never scanned, still on hand. Find it and count the place again, or correct its stock line. The cargo is not held by this list.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Job</th>
                  <th className={TH}>Customer</th>
                  <th className={`${TH} text-right`}>Colli</th>
                  <th className={TH}>Recorded at</th>
                  <th className={TH}>Missed by the count of</th>
                  <th className={TH}>Finished</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.lineId}>
                    <td className={`${TD} whitespace-nowrap`}>
                      {linked && r.movementId ? (
                        <Link href={`/warehouse-concept/gate-log/${r.movementId}`} className={`${LINK} ${REF}`}>
                          {r.job || "—"}
                        </Link>
                      ) : (
                        <span className={REF}>{r.job || "—"}</span>
                      )}
                    </td>
                    <td className={TD}>{r.customer || "—"}</td>
                    <td className={`${TD} text-right tabular-nums`}>{r.pieces}</td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>{r.location || "—"}</td>
                    <td className={`${TD} whitespace-nowrap`}>{r.zone ? `zone ${r.zone}` : "every location"}</td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>
                      {formatDateTime(r.finishedAt)}
                      {r.finishedBy ? ` · ${r.finishedBy}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// The month's gate-out overrides (Test Council S5-14): the export boxes a manager let out with something
// missing - the VGM not sent, a house with no export MRN or not cleared, a house off the box's sailing.
// The reason stayed in the box's history; here somebody reads them at the month end, as the waivers.
export function GateOutOverrides() {
  const thisMonth = monthOf(businessToday());
  const [month, setMonth] = useState(thisMonth);
  const { rows, isLoading, isError } = useGateOutOverrides(month);
  const step =
    "inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <Card
      title="Export boxes let out with something missing"
      bodyClassName="p-0"
      extra={
        <span className="flex items-center gap-2">
          {rows.length > 0 && <span className="font-semibold text-slate-700">{rows.length}</span>}
          <button type="button" className={step} aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
            <LeftOutlined />
          </button>
          <span className="min-w-[110px] text-center text-slate-700">{monthLabel(month)}</span>
          <button type="button" className={step} aria-label="Next month" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            <RightOutlined />
          </button>
        </span>
      }
    >
      {isError ? (
        <div className={EMPTY}>Could not load the list.</div>
      ) : isLoading ? (
        <div className={EMPTY}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className={EMPTY}>No export box left on a manager&apos;s word in {monthLabel(month)}.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>When</th>
                <th className={TH}>Container</th>
                <th className={TH}>What was missing</th>
                <th className={TH}>Why it left</th>
                <th className={TH}>By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.containerId}:${r.at}`}>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{formatDateTime(r.at)}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <Link href={`/warehouse-concept/containers/${r.containerId}`} className={`${LINK} ${REF}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td className={`${TD} break-words`}>{r.missing}</td>
                  <td className={`${TD} break-words`}>{r.reason}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
