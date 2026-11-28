"use client";

import { Input, Radio, Select } from "antd";
import { POD_CONDITIONS, POD_REMARK_KINDS, type PodCheckDraft } from "../../_lib/podCheck";

interface PodCheckFieldsProps {
  value: PodCheckDraft;
  onChange: (next: PodCheckDraft) => void;
  /** Our warehouse noted damaged or missing pieces: "Clean" is not offered. */
  cleanRefused?: boolean;
  /** A few words why are asked too (Test Council S6-Q1, S6-Q2): clean over the haulier's remarks, or no POD file. */
  reasonAsked?: { label: string; placeholder: string } | null;
}

// How the POD came back (Owl Council 3, R9 · C2): clean, or with remarks - what they are about and
// what the POD says. Used when a user stamps POD received and when they check the haulier's POD.
export const PodCheckFields = ({ value, onChange, cleanRefused = false, reasonAsked = null }: PodCheckFieldsProps) => (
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
    {reasonAsked && (
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-medium text-slate-700">{reasonAsked.label}</span>
        <Input.TextArea
          aria-label={reasonAsked.label}
          placeholder={reasonAsked.placeholder}
          rows={2}
          maxLength={500}
          value={value.reason ?? ""}
          onChange={(e) => onChange({ ...value, reason: e.target.value })}
        />
        <span className="text-[12px] text-slate-500">Kept in the consignment&apos;s history.</span>
      </label>
    )}
  </div>
);
