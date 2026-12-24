"use client";

import { useState } from "react";
import { Alert, Button, Spin, Switch } from "antd";
import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useFxAverages } from "@/hooks/useFx";
import { Pill } from "@/components/Pill";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { FIRST_MONTH, fmtAverage, type AveragesResponse, FX_AFTER_NUM, FX_KEY, FX_NUM, FX_TABLE_WRAP, FX_TD, FX_TH } from "./fxShared";

type Period = AveragesResponse["periods"][number];

function label(p: Period): string {
  if (p.type === "month") return dayjs(`${p.key}-01`).format("MMMM");
  if (p.type === "quarter") return p.key.slice(5);
  return `Year ${p.key}`;
}

export function AveragesTab({ initialYear }: { initialYear: number }) {
  const [year, setYear] = useState(initialYear);
  const [all, setAll] = useState(false);
  const { data, isLoading, isError } = useFxAverages(year, all);
  const currencies = data?.currencies ?? [];
  const groups: { title: string; type: Period["type"] }[] = [
    { title: "Months", type: "month" },
    { title: "Quarters", type: "quarter" },
    { title: "Year", type: "year" },
  ];

  return (
    <div className="flex flex-col gap-4 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="small" icon={<LeftOutlined />} onClick={() => setYear(year - 1)} disabled={year <= Number(FIRST_MONTH.slice(0, 4))} />
          <span className="text-[14px] font-semibold text-slate-700 w-[60px] text-center">{year}</span>
          <Button size="small" icon={<RightOutlined />} onClick={() => setYear(year + 1)} disabled={year >= initialYear} />
        </div>
        <label className="flex items-center gap-2 text-[13px] text-slate-600">
          <Switch size="small" checked={all} onChange={setAll} /> Show all ČNB currencies
        </label>
      </div>

      {isError ? (
        <Alert type="error" showIcon message="Could not load the period averages." />
      ) : isLoading ? (
        <div className="flex justify-center py-10"><Spin /></div>
      ) : (
        <div className={FX_TABLE_WRAP}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${FX_TH} ${FX_KEY}`}>Period</th>
                {currencies.map((c) => <th key={c} className={`${FX_TH} ${FX_NUM}`}>{c}</th>)}
                <th className={`${FX_TH} ${FX_NUM}`}>Fixing days</th>
                <th className={`${FX_TH} ${FX_AFTER_NUM}`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const rows = (data?.periods ?? []).filter((p) => p.type === g.type);
                if (!rows.length) return null;
                return [
                  <tr key={g.type}>
                    <td colSpan={currencies.length + 3} className={`px-4 pt-4 pb-1.5 border-b border-slate-200 ${LABEL_TEXT} !text-indigo-700`}>
                      {g.title}
                    </td>
                  </tr>,
                  ...rows.map((p) => (
                    <tr key={p.key}>
                      <td className={`${FX_TD} ${FX_KEY} ${p.type === "month" ? "" : "font-semibold"}`}>{label(p)}</td>
                      {currencies.map((c) => (
                        <td key={c} className={`${FX_TD} ${FX_NUM} !text-slate-900`}>
                          {fmtAverage(p.averages.find((a) => a.currency === c))}
                        </td>
                      ))}
                      <td className={`${FX_TD} ${FX_NUM} !text-slate-500`}>{p.averages[0]?.fixingDays ?? 0}</td>
                      <td className={`${FX_TD} ${FX_AFTER_NUM}`}>
                        {p.missingDays ? (
                          <Pill tone="red">{p.missingDays === 1 ? "1 day" : `${p.missingDays} days`} missing</Pill>
                        ) : p.final ? (
                          <Pill tone="slate">Final</Pill>
                        ) : (
                          <Pill tone="amber">Provisional</Pill>
                        )}
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0`}>
        Average of the ČNB fixing days in the period, shown per the units ČNB quotes (e.g. per 1000 IDR) to 3 decimals — the same
        method as ČNB&apos;s own published averages; reports convert with the unrounded rate.
        Quarters and years average all their fixing days, not the monthly averages. Reports use these rates without the ROE %.
      </p>
    </div>
  );
}
