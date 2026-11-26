"use client";

import { Input, Radio, Select } from "antd";
import { POD_CONDITIONS, POD_REMARK_KINDS, type PodCheckDraft } from "../../_lib/podCheck";

interface PodCheckFieldsProps {
  value: PodCheckDraft;
  onChange: (next: PodCheckDraft) => void;
  /** Our warehouse noted damaged or missing pieces: "Clean" is not offered. */
  cleanRefused?: boolean;
}

// How the POD came back (Owl Council 3, R9 · C2): clean, or with remarks - what they are about and
// what the POD says. Used when a user stamps POD received and when they check the haulier's POD.
export const PodCheckFields = ({ value, onChange, cleanRefused = false }: PodCheckFieldsProps) => (
  <div className="flex flex-col gap-3">
    <Radio.Group
      aria-label="How the POD came back"
      value={value.condition}
      onChange={(e) => onChange({ ...value, condition: e.target.value })}
      className="flex flex-col gap-2"
    >
      {POD_CONDITIONS.map((o) => (
        <Radio key={o.value} value={o.value} disabled={o.value === "CLEAN" && cleanRefused}>
          <span className="font-medium">{o.label}</span> <span className="text-[12px] text-slate-500">— {o.hint}</span>
        </Radio>
      ))}
    </Radio.Group>
    {value.condition === "REMARKS" && (
      <>
        <Select
          aria-label="What the remarks are about"
          placeholder="What the remarks are about"
          value={value.remarkKind ?? undefined}
          options={POD_REMARK_KINDS}
          onChange={(remarkKind) => onChange({ ...value, remarkKind })}
        />
        <Input.TextArea
          aria-label="What the POD says"
          placeholder="What the POD says (required)"
          rows={3}
          maxLength={1000}
          value={value.remarks}
          onChange={(e) => onChange({ ...value, remarks: e.target.value })}
        />
      </>
    )}
  </div>
);
