"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { NO_MRN_REASON_MAX, noMrnWords } from "../_lib/customs";

interface NoMrnModalProps {
  onClose: () => void;
  /** The shipments with no export MRN that are to be marked Loaded; empty while the dialog is closed. */
  jobNumbers: readonly string[];
  marking: boolean;
  onMark: (reason: string) => Promise<void>;
}

// Export cargo marked Loaded with no MRN (Council Outlay 19, C5): anybody goes on, once they said why. The sailing's history keeps it.
export function NoMrnModal({ onClose, jobNumbers, marking, onMark }: NoMrnModalProps) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const open = jobNumbers.length > 0;
  useEffect(() => {
    setReason("");
    setError(null);
  }, [open]);
  const save = async () => {
    if (!reason.trim()) return setError("Say why it is loaded all the same.");
    try {
      await onMark(reason.trim());
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  return (
    <AppModal
      open={open}
      onClose={marking ? () => undefined : onClose}
      title="Loaded without an export MRN?"
      subtitle={open ? noMrnWords(jobNumbers) : ""}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={marking}>
            Cancel
          </Button>
          <Button type="primary" loading={marking} onClick={() => void save()}>
            Mark Loaded
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="no-mrn-reason" className={LABEL_TEXT}>
          Why it is loaded all the same
        </label>
        <Input.TextArea
          id="no-mrn-reason"
          rows={3}
          maxLength={NO_MRN_REASON_MAX}
          placeholder="e.g. MRN promised by the customs agent this afternoon"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(null);
          }}
        />
        <span className={HINT}>Export cargo leaves the country on its MRN. The sailing&apos;s history keeps what you write, with your name.</span>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
