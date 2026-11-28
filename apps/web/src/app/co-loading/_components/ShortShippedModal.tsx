"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT } from "@/styles/ui";

// Marking shipments Short-shipped while they are on the sailing's Master Job (Test Council S1-01):
// cargo left behind must not stay on the box's Master Job, or the box's ATD, Master B/L and dates
// reach it and it keeps a share of the box's costs. The tick takes it off, on by default, and takes
// back what the box gave it already - its departure too (Review R1-M1); unticked, only the mark is
// set and "Departed" will not write the Master Job's ATD while it is on it.
export function ShortShippedModal({
  open,
  onClose,
  what,
  masterJob,
  several = false,
  marking,
  onMark,
}: {
  open: boolean;
  onClose: () => void;
  /** What is marked, in words: "CZLCL00000301", "2 shipments". */
  what: string;
  /** The sailing's Master Job, by its number. */
  masterJob: string;
  several?: boolean;
  marking: boolean;
  /** Marks them Short-shipped; with `leaveMasterJob`, off the Master Job too. A refusal is shown in the server's words. */
  onMark: (leaveMasterJob: boolean) => Promise<void>;
}) {
  const [leave, setLeave] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setLeave(true);
    setError(null);
  }, [open]);

  const handleMark = async () => {
    try {
      await onMark(leave);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={marking ? () => undefined : onClose}
      title={`Mark ${what} Short-shipped?`}
      subtitle={`${several ? "They are" : "It is"} on the sailing's Master Job ${masterJob}.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={marking}>
            Cancel
          </Button>
          <Button type="primary" loading={marking} onClick={handleMark}>
            Mark Short-shipped
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2 text-[13px] text-slate-700">
        <Checkbox checked={leave} onChange={(e) => setLeave(e.target.checked)}>
          Take {several ? "them" : "it"} off this sailing&apos;s Master Job
        </Checkbox>
        <span className={HINT}>
          Left behind, {several ? "they" : "it"} did not sail in this box. Taking {several ? "them" : "it"} off the Master Job takes back what the box gave {several ? "them" : "it"} - {several ? "their" : "its"} departure (ATD) too, and the box&apos;s vessel, dates, container and Master B/L where they are still the box&apos;s - and {several ? "their" : "its"} share of its costs. Unticked, the Master Job&apos;s actual departure is not written while {several ? "they are" : "it is"} on it.
        </span>
        {error && (
          <p className="m-0 text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
