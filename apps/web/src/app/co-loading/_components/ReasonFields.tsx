"use client";

import { Input, Select } from "antd";
import { LABEL_TEXT } from "@/styles/ui";
import { NOTE_MAX, reasonOptions, type Said } from "../_lib/agentRecord";

// A reason of a short list with words beside it: why cargo was left behind, and why it waits.
export function ReasonFields({ id, reasons, said, set, label = "Reason" }: { id: string; reasons: Readonly<Record<string, string>>; said: Said; set: (said: Said) => void; label?: string }) {
  const other = said.reason === "other";
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-reason`} className={LABEL_TEXT}>
        {label}
      </label>
      <Select id={`${id}-reason`} placeholder="Pick the reason" value={said.reason || undefined} options={reasonOptions(reasons)} onChange={(reason: string) => set({ ...said, reason })} />
      <label htmlFor={`${id}-note`} className={`${LABEL_TEXT} mt-2`}>
        {other ? "In a few words" : "In a few words (optional)"}
      </label>
      <Input id={`${id}-note`} maxLength={NOTE_MAX} value={said.note} onChange={(e) => set({ ...said, note: e.target.value })} />
    </div>
  );
}
