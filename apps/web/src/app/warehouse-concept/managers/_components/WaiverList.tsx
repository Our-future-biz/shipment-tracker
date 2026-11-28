"use client";

import { useState } from "react";
import Link from "next/link";
import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { useWarehouseWaivers } from "@/hooks/useWarehouseWaivers";
import { businessToday, formatDateTime } from "@/lib/date";
import { formatNumber } from "@/lib/number";
import { EMPTY, HINT, LINK, TD, TH } from "@/styles/ui";
import { Card } from "../../_components/tabs/shared";
import { monthLabel, monthOf, shiftMonth, waiverCountText } from "../_lib/waiverMonth";

// The month's waivers (Owl Council 2, F6): every "Storage settled" or "Charges" line a manager
// waived at the release - what, how much, why and who. A waiver used to be a silent tick; here it
// is a list somebody reads at the month end. A waiver taken back - its line set back to Pending, to
// correct the amount or because the customer pays after all - stays on the list struck through and
// outside the count and the total (Test Council S4-04: it was counted, and a corrected one twice).
export function WaiverList({ linked }: { /** Rows link to their gate record (not for who sees only this page). */ linked: boolean }) {
  const thisMonth = monthOf(businessToday());
  const [month, setMonth] = useState(thisMonth);
  const { list, isLoading, isError } = useWarehouseWaivers(month);
  const rows = list?.rows ?? [];
  // Money as the app writes it: the currency after the amount.
  const money = (n: number) => `${formatNumber(n, n % 1 ? 2 : 0, "0")} CZK`;
  const step =
    "inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <Card
      title="Waivers"
      bodyClassName="p-0"
      extra={
        <span className="flex items-center gap-2">
          {list && rows.length > 0 && (
            <span className="font-semibold text-slate-700">
              {waiverCountText(list.standing, rows.length)} · {money(list.totalCzk)}
            </span>
          )}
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
        <div className={EMPTY}>Could not load the waivers.</div>
      ) : isLoading ? (
        <div className={EMPTY}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className={EMPTY}>No storage or charges waived in {monthLabel(month)}.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>When</th>
                <th className={TH}>Position</th>
                <th className={TH}>Customer</th>
                <th className={TH}>Line</th>
                <th className={`${TH} text-right`}>Waived</th>
                <th className={TH}>Why</th>
                <th className={TH}>By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.movementId}:${r.at}:${r.gate}`} className={r.takenBack ? "text-slate-400" : undefined}>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{formatDateTime(r.at)}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {linked ? (
                      <Link href={`/warehouse-concept/gate-log/${r.movementId}`} className={LINK}>
                        {r.ref}
                      </Link>
                    ) : (
                      r.ref
                    )}
                    {r.jobNumber && <span className={`${HINT} ml-1.5`}>{r.jobNumber}</span>}
                  </td>
                  <td className={TD}>{r.customer || "—"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.gate}</td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums font-semibold`}>{r.takenBack ? <s>{money(r.amountCzk)}</s> : money(r.amountCzk)}</td>
                  <td className={`${TD} break-words`}>
                    {r.reason}
                    {r.takenBack && (
                      <div className={HINT}>
                        Taken back{r.takenBackBy ? ` by ${r.takenBackBy}` : ""}
                        {r.takenBackAt ? ` · ${formatDateTime(r.takenBackAt)}` : ""} — not in the total
                      </div>
                    )}
                  </td>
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
