"use client";

import { Radio } from "antd";
import type { NoticeLanguage } from "@/lib/customerDraft";
import { TD, TH } from "@/styles/ui";
import { scheduleWords, type Schedule } from "../_lib/schedule";

/** The language what is sent is written in (Council Outlay 19, S3, S5). */
export function LanguageSwitch({ value, onChange, label }: { value: NoticeLanguage; onChange: (language: NoticeLanguage) => void; label: string }) {
  return (
    <Radio.Group
      aria-label={label}
      size="small"
      optionType="button"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={[
        { value: "en", label: "English" },
        { value: "cs", label: "Čeština" },
      ]}
    />
  );
}

/** A schedule as it will be sent, in its own language. */
export function ScheduleTable({ schedule }: { schedule: Schedule }) {
  const words = scheduleWords(schedule).columns;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse" lang={schedule.language}>
        <thead>
          <tr>
            <th className={TH}>{words.sailing}</th>
            <th className={TH}>{words.cutoff}</th>
            {schedule.withDocuments && <th className={TH}>{words.documents}</th>}
            <th className={TH}>{words.departure}</th>
            <th className={TH}>{words.eta}</th>
            <th className={TH}>{words.atHub}</th>
          </tr>
        </thead>
        <tbody>
          {schedule.rows.map((r) => (
            <tr key={`${r.sailing}-${r.departure}`}>
              <td className={TD}>
                <span className="font-semibold">{r.sailing}</span>
                {/* The sailings take different routes: each says its own. */}
                {schedule.rowRoutes && r.route && <span className="block text-[12px] text-slate-500">{r.route}</span>}
              </td>
              <td className={`${TD} tabular-nums`}>{r.cutoff}</td>
              {schedule.withDocuments && <td className={`${TD} tabular-nums`}>{r.documents}</td>}
              <td className={`${TD} tabular-nums`}>{r.departure}</td>
              <td className={`${TD} tabular-nums`}>{r.eta}</td>
              <td className={`${TD} tabular-nums`}>{r.atHub}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
