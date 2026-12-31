"use client";

import { Button, Input } from "antd";
import { HINT } from "@/styles/ui";
import { REFUSE_REASON_MAX, REFUSE_REASONS, type RefusedKind } from "../_lib/refuseReasons";

interface RefuseReasonProps {
  of: RefusedKind;
  value: string;
  onChange: (reason: string) => void;
  hint?: string;
  disabled?: boolean;
}

// Why something of the agent's is refused: one of the usual reasons with a click, or any words.
export function RefuseReason({ of, value, onChange, hint = "The agent sees the reason.", disabled }: RefuseReasonProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Usual reasons">
        {REFUSE_REASONS[of].map((reason) => (
          <Button key={reason} size="small" className="!h-auto !whitespace-normal !py-0.5 !text-left" type={value === reason ? "primary" : "default"} aria-pressed={value === reason} disabled={disabled} onClick={() => onChange(reason)}>
            {reason}
          </Button>
        ))}
      </div>
      <Input.TextArea aria-label="Why it is refused" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={REFUSE_REASON_MAX} placeholder="Or in your own words" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      <span className={HINT}>{hint}</span>
    </div>
  );
}
