"use client";

import { useId, useState } from "react";
import { useBankEntryActions, type BankStatementEntry } from "@/hooks/useReceivableTools";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { BTN, BTN_PRIMARY, LABEL_TEXT, TEXTAREA } from "@/styles/ui";
import { FieldProblem } from "../../_components/ReceivableActions";
import { ignoreProblem, MIN_REASON } from "../_lib/bank";

interface SetAsideProps {
  statementId: string;
  entry: BankStatementEntry;
  placeholder: string;
  label?: string;
  disabled?: boolean;
  /** The reason is being written: the form around it hides its own buttons */
  onOpenChange?: (open: boolean) => void;
}

/** "Set aside…" of one entry of a statement: a button that opens its reason, which the entry keeps. */
export function SetAside({ statementId, entry, placeholder, label = "Set aside…", disabled = false, onOpenChange }: SetAsideProps) {
  const actions = useBankEntryActions();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const problemId = `${useId()}-reason`;
  const short = reason.length > 0 && !!ignoreProblem(reason);
  const show = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  if (!open) {
    return (
      <button type="button" disabled={disabled || actions.pending} onClick={() => show(true)} className={`${BTN} self-start`}>
        {label}
      </button>
    );
  }
  const save = () => {
    if (ignoreProblem(reason)) return;
    actions.ignore
      .mutateAsync({ statementId, entry, reason: reason.trim() })
      .then(() => toast.success("Entry set aside"))
      .catch((e: unknown) => toast.error(apiErrorMessage(e)));
  };
  return (
    <div className="flex flex-col gap-2 w-full">
      <label className="block">
        <span className={`block ${LABEL_TEXT} mb-1`}>Why is it set aside?</span>
        <textarea
          rows={2}
          maxLength={1000}
          value={reason}
          autoFocus
          onChange={(e) => setReason(e.target.value)}
          aria-label="Why is it set aside?"
          aria-invalid={short || undefined}
          aria-describedby={problemId}
          placeholder={placeholder}
          className={`${TEXTAREA} w-full resize-y`}
        />
        <FieldProblem id={problemId} text={short ? `At least ${MIN_REASON} characters` : ""} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={actions.pending || !!ignoreProblem(reason)} onClick={save} aria-describedby={problemId} className={BTN_PRIMARY}>
          Set aside
        </button>
        <button type="button" onClick={() => show(false)} className={BTN}>
          Cancel
        </button>
      </div>
    </div>
  );
}
