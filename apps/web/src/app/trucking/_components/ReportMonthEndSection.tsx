"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Select, Spin } from "antd";
import { useTruckingMonthEnd } from "@/hooks/useTruckingReports";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { EMPTY, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { formatMoney } from "../_lib/tariffs";
import { monthOptions, percentText, weekLabel } from "../_lib/monthEnd";
import { ReportCard } from "./ReportCard";

const czk = (n: number) => formatMoney(n, "CZK");

// Trucking's month-end (Owl Council 3, F1 · M6): what to accrue for the hauliers - done by the month's
// last day, no haulier invoice in - the PODs still out that keep jobs from being billed, and the trend of
// the last 13 weeks. The same haulier costs show in Accounts Payable → Expected, marked Trucking.
export const ReportMonthEndSection = () => {
  const today = businessToday();
  const options = monthOptions(today);
  const [month, setMonth] = useState(options[0]!.value);
  const { monthEnd: m, isLoading, error } = useTruckingMonthEnd(month);

  return (
    <>
      <ReportCard
        title="Month-end: haulier costs to accrue"
        extra={<Select aria-label="Month" size="small" value={month} options={options} onChange={setMonth} className="w-[160px]" />}
      >
        {error && <Alert type="error" showIcon message="The month-end could not be worked out" description={apiErrorMessage(error)} />}
        {!error && isLoading && <Spin className="block my-6" />}
        {m && (
          <div className="flex flex-col gap-3">
            <p className={`m-0 ${HINT}`}>
              Trips and partner deliveries done by {formatDate(m.monthEnd)} — delivered, or cancelled with a charge — whose haulier invoice is not in yet, at what the haulier will invoice.
            </p>
            {m.accruals.length === 0 ? (
              <p className={`m-0 text-[13px] ${EMPTY}`}>Nothing to accrue.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH}>Trip</th>
                      <th className={TH}>Haulier</th>
                      <th className={TH}>Done</th>
                      <th className={TH}>Consignment · job</th>
                      <th className={`${TH} !text-right`}>To accrue</th>
                      <th className={`${TH} !text-right`}>CZK</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.accruals.map((a) => (
                      <tr key={`${a.kind}:${a.id}`}>
                        <td className={`${TD} ${REF} font-semibold whitespace-nowrap`}>
                          {a.kind === "TRIP" ? (
                            <Link href={`/trucking/trips/${a.id}`} className={LINK}>
                              {a.ref}
                            </Link>
                          ) : (
                            a.ref
                          )}
                          {a.cancelled && <span className="ml-1 font-normal text-amber-700">cancelled</span>}
                        </td>
                        <td className={TD}>{a.haulierName || "—"}</td>
                        <td className={`${TD} tabular-nums whitespace-nowrap`}>{formatDate(a.doneOn)}</td>
                        <td className={TD}>
                          <span className={REF}>{a.consignmentRef}</span> · {a.jobNumber}
                          {a.internal && <span className={`ml-1 ${HINT}`}>(internal)</span>}
                        </td>
                        <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{formatMoney(a.amount, a.currency)}</td>
                        <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{czk(a.amountCzk)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {m.accruals.length > 0 && (
              <p className="m-0 text-[13px] text-slate-700">
                In all: <b>{m.accrualTotals.byCurrency.map((t) => formatMoney(t.amount, t.currency)).join(" + ")}</b>
                {m.accrualTotals.byCurrency.some((t) => t.currency !== "CZK") && <> · {czk(m.accrualTotals.czk)} at the rates of pricing</>}
              </p>
            )}
          </div>
        )}
      </ReportCard>

      {m && (
        <ReportCard title={`PODs still out by ${formatDate(m.monthEnd)}`}>
          {m.podsOut.length === 0 ? (
            <p className={`m-0 text-[13px] ${EMPTY}`}>Every delivered consignment has its POD.</p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className={`m-0 ${HINT}`}>Delivered, POD not in: the job cannot be billed{m.podsOut.some((p) => p.internal) ? ", and an internal one keeps the internal month open" : ""}.</p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                {m.podsOut.map((p) => (
                  <li key={p.id}>
                    <Link href={`/trucking/consignments/${p.id}`} className={`${LINK} ${REF} font-semibold`}>
                      {p.ref}
                    </Link>{" "}
                    · {p.jobNumber} · {p.customerName} · delivered {formatDate(p.deliveredOn)}
                    {p.internal && <span className={`ml-1 ${HINT}`}>(internal)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </ReportCard>
      )}

      {m && (
        <ReportCard title="Last 13 weeks">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Week of</th>
                  <th className={`${TH} !text-right`}>Delivered</th>
                  <th className={`${TH} !text-right`}>On time</th>
                  <th className={`${TH} !text-right`}>Sell</th>
                  <th className={`${TH} !text-right`}>Cost</th>
                  <th className={`${TH} !text-right`}>Margin</th>
                  <th className={`${TH} !text-right`}>Margin %</th>
                </tr>
              </thead>
              <tbody>
                {m.trend.map((w) => (
                  <tr key={w.week}>
                    <td className={`${TD} tabular-nums`}>{weekLabel(w.week)}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.delivered}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{percentText(w.onTimePercent)}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.sellCzk ? czk(w.sellCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.costCzk ? czk(w.costCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums ${w.marginCzk < 0 ? "text-red-600" : ""}`}>{w.sellCzk || w.costCzk ? czk(w.marginCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{percentText(w.marginPercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={`mb-0 mt-2 ${HINT}`}>By delivery week (Monday, Prague). Sell and cost of consignments with both; on time against the first promise, customer-caused failures left out.</p>
        </ReportCard>
      )}
    </>
  );
};
