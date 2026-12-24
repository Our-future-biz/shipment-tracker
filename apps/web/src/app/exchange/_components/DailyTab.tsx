"use client";

import { useState } from "react";
import { Alert, Button, Spin, Switch, Tooltip } from "antd";
import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { formatDate } from "@/lib/date";
import { useFxDaily } from "@/hooks/useFx";
import { HINT } from "@/styles/ui";
import { dailySource, FIRST_MONTH, fmtQuoted, showsRoe, type DailyResponse, FX_AFTER_NUM, FX_KEY, FX_NUM, FX_TABLE_WRAP, FX_TD, FX_TH } from "./fxShared";

type Day = DailyResponse["days"][number];

const KIND: Record<Day["kind"], { label: string; cell: string }> = {
  fixing: { label: "ČNB fixing", cell: "bg-emerald-500" },
  weekend: { label: "Weekend — previous fixing applies", cell: "bg-slate-200" },
  no_fixing: { label: "Czech public holiday — previous fixing applies", cell: "bg-slate-300" },
  missing: { label: "Missing — not imported yet", cell: "bg-red-500" },
  pending: { label: "Waiting for today's fixing (pulled at 15:00)", cell: "bg-amber-300" },
  future: { label: "Future", cell: "bg-white border border-slate-200" },
};


export function DailyTab({ initialMonth }: { initialMonth: string }) {
  const [month, setMonth] = useState(initialMonth);
  const [all, setAll] = useState(false);
  const { data, isLoading, isError } = useFxDaily(month, all);

  const shift = (n: number) => setMonth(dayjs(`${month}-01`).add(n, "month").format("YYYY-MM"));
  const days = data?.days ?? [];
  const currencies = data?.currencies ?? [];
  // ČNB stopped publishing these (BGN after 2025-12-31): later days have no rate for them
  const retired = new Map((data?.retired ?? []).map((r) => [r.currency, r.lastFixingDate]));
  const chronological = [...days].reverse();
  const showRoe = showsRoe(days);

  return (
    <div className="flex flex-col gap-4 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="small" icon={<LeftOutlined />} onClick={() => shift(-1)} disabled={month <= FIRST_MONTH} aria-label="Previous month" />
          <span className="text-[14px] font-semibold text-slate-700 w-[110px] text-center">{dayjs(`${month}-01`).format("MMMM YYYY")}</span>
          <Button size="small" icon={<RightOutlined />} onClick={() => shift(1)} disabled={month >= initialMonth} aria-label="Next month" />
        </div>
        <label className="flex items-center gap-2 text-[13px] text-slate-600">
          <Switch size="small" checked={all} onChange={setAll} /> Show all ČNB currencies
        </label>
      </div>

      {/* One cell per day of the month, coloured by what ČNB published. */}
      <div className="flex flex-wrap gap-1">
        {chronological.map((d) => (
          <Tooltip key={d.date} title={`${formatDate(d.date)} — ${KIND[d.kind].label}`}>
            <div className={`w-6 h-6 rounded text-[10px] flex items-center justify-center ${KIND[d.kind].cell} ${d.kind === "fixing" || d.kind === "missing" ? "text-white" : "text-slate-500"}`}>
              {Number(d.date.slice(8))}
            </div>
          </Tooltip>
        ))}
      </div>

      {isError ? (
        <Alert type="error" showIcon message="Could not load the daily rates." />
      ) : isLoading ? (
        <div className="flex justify-center py-10"><Spin /></div>
      ) : (
        <div className={FX_TABLE_WRAP}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${FX_TH} ${FX_KEY}`}>Date</th>
                {currencies.map((c) => <th key={c} className={`${FX_TH} ${FX_NUM}`}>{c}</th>)}
                {!all && showRoe && currencies.map((c) => <th key={`roe-${c}`} className={`${FX_TH} ${FX_NUM}`}>{c} pricing</th>)}
                <th className={`${FX_TH} ${FX_AFTER_NUM}`}>Source</th>
              </tr>
            </thead>
            <tbody>
              {days.filter((d) => d.kind !== "future").map((d) => {
                const quiet = d.kind !== "fixing";
                return (
                  <tr key={d.date} className={quiet ? "bg-slate-50/60" : ""}>
                    <td className={`${FX_TD} ${FX_KEY}`}>
                      {formatDate(d.date)} <span className="text-slate-400 text-[13px]">{dayjs(d.date).format("ddd")}</span>
                    </td>
                    {currencies.map((c) => {
                      const r = d.rates.find((x) => x.currency === c);
                      const lastFixing = retired.get(c);
                      return (
                        <td key={c} className={`${FX_TD} ${FX_NUM} ${quiet ? "!text-slate-400" : "!text-slate-900"}`}>
                          {!r && lastFixing && d.date > lastFixing ? (
                            <Tooltip title={`No longer published by ČNB — last fixing ${formatDate(lastFixing)}`}>
                              <span className="text-slate-400 text-[13px]">not published</span>
                            </Tooltip>
                          ) : (
                            // per the units ČNB quotes (IDR per 1000), as the Overview and the Averages: per 1 unit
                            // a small currency would round to nothing at 3 decimals
                            fmtQuoted(r?.rate, r?.amount)
                          )}
                        </td>
                      );
                    })}
                    {!all && showRoe && currencies.map((c) => {
                      const r = d.rates.find((x) => x.currency === c);
                      return (
                        <td key={`roe-${c}`} className={`${FX_TD} ${FX_NUM} !text-slate-500`}>
                          {fmtQuoted(r ? (r.rate * d.roePct) / 100 : null, r?.amount)}
                        </td>
                      );
                    })}
                    <td
                      className={`${FX_TD} ${FX_AFTER_NUM} ${d.kind === "missing" ? "!text-red-600 font-semibold" : "!text-slate-500"}`}
                      title={d.kind === "missing" || d.kind === "pending" ? undefined : dailySource(d).title}
                    >
                      {d.kind === "missing" || d.kind === "pending" ? KIND[d.kind].label : dailySource(d).text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {retired.size > 0 && (
        <p className={`${HINT} m-0`}>
          No longer published by ČNB:{" "}
          {[...retired].map(([c, last]) => `${c} (last fixing ${formatDate(last)})`).join(", ")}. They have no rate after that day.
        </p>
      )}
      <p className={`${HINT} m-0`}>
        A fixing applies to its day and any following weekend or public holiday (ČNB rule). Rates are CZK per 1 unit, or per
        the 100 / 1000 units ČNB quotes a small currency for.
      </p>
    </div>
  );
}
