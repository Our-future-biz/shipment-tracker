"use client";

import { Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { DUE_CHOICES, dueRows, withDueOf, type DueTyped } from "../_lib/checklistDue";

interface ChecklistDueFieldsProps {
  direction: "import" | "export";
  /** The steps typed above. */
  steps: readonly string[];
  due: readonly DueTyped[];
  disabled: boolean;
  onChange: (due: DueTyped[]) => void;
}

// When each step of a checklist is due (Council Outlay 19, K13): so many days before or after the sailing's own day; no days, no due day.
export function ChecklistDueFields({ direction, steps, due, disabled, onChange }: ChecklistDueFieldsProps) {
  if (steps.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-[12px] font-medium text-slate-700">When each step is due</summary>
      <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
        {dueRows(steps, due).map((row, index) => (
          <li key={`${row.step}-${index}`} className="flex flex-col gap-1">
            <span className="text-[12px] text-slate-700 [overflow-wrap:anywhere]">{row.step}</span>
            <span className="flex items-center gap-2">
              <DecimalInput aria-label={`Days for ${row.step}, ${direction}`} controls={false} size="small" placeholder="–" disabled={disabled} value={row.days} onChange={(days) => onChange(withDueOf(due, { ...row, days }))} className="!w-[56px]" />
              <Select
                aria-label={`Before or after which day, for ${row.step}, ${direction}`}
                size="small"
                className="min-w-0 flex-1"
                disabled={disabled || row.days === null}
                value={`${row.side}:${row.from}`}
                options={DUE_CHOICES.map((c) => ({ ...c }))}
                onChange={(value: string) => {
                  const [side, from] = value.split(":") as [string, string];
                  onChange(withDueOf(due, { ...row, side, from }));
                }}
              />
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
