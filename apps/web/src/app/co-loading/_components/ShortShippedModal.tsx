"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT } from "@/styles/ui";
import { NOTHING_SAID, reasonMissing, SHORT_REASONS, type Said } from "../_lib/agentRecord";
import { shortShippedWords } from "../_lib/loadState";
import { ReasonFields } from "./ReasonFields";

/** The sailing's Master Job, for those who may take shipments off it. */
export interface ShortShippedMasterJob {
  /** By its number; null while its read has not answered. */
  number: string | null;
  /** That read failed. */
  failed: boolean;
  /** How many of them are on it. */
  on?: { count: number; of: number };
}

// Marking shipments Short-shipped, always with the reason (Council Outlay 18, T6): the handling agent and our people both read it.
//
// While they are on the sailing's Master Job, or while that is not
// known yet (Test Council S1-01; shortShippedAsks): cargo left behind must not stay on the box's
// Master Job, or the box's ATD, Master B/L and dates reach it and it keeps a share of the box's
// costs. The tick takes it off, on by default, and takes back what the box gave it already - its
// departure too (Review R1-M1); unticked, only the mark is set and "Departed" will not write the
// Master Job's ATD while it is on it.
export function ShortShippedModal({
  open,
  onClose,
  what,
  masterJob = null,
  several = false,
  hint,
  marking,
  onMark,
}: {
  open: boolean;
  onClose: () => void;
  /** What is marked, in words: "CZLCL00000301", "2 shipments". */
  what: string;
  /** Null when none of them is on it, and in the agent's portal, which knows of none. */
  masterJob?: ShortShippedMasterJob | null;
  several?: boolean;
  /** Who reads the reason. */
  hint: string;
  marking: boolean;
  /** Marks them Short-shipped; with `leaveMasterJob`, off the Master Job too: undefined where it was not asked. A refusal is shown in the server's words. */
  onMark: (said: Said, leaveMasterJob?: boolean) => Promise<void>;
}) {
  const [leave, setLeave] = useState(true);
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  const words = masterJob && shortShippedWords({ several, masterJob: masterJob.number, failed: masterJob.failed, on: masterJob.on });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setLeave(true);
    setSaid(NOTHING_SAID);
    setError(null);
  }, [open]);

  const handleMark = async () => {
    const missing = reasonMissing(said);
    if (missing) return setError(missing);
    try {
      await onMark({ reason: said.reason, note: said.note.trim() }, words ? leave : undefined);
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
      subtitle={words?.subtitle ?? (several ? "They were left behind." : "It was left behind.")}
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
      <div className="flex flex-col gap-3 text-[13px] text-slate-700">
        <ReasonFields
          id="short-shipped"
          reasons={SHORT_REASONS}
          said={said}
          set={(next) => {
            setSaid(next);
            setError(null);
          }}
          label={several ? "Why they were left behind" : "Why it was left behind"}
        />
        <span className={HINT}>{hint}</span>
        {words && (
          <>
            <Checkbox checked={leave} onChange={(e) => setLeave(e.target.checked)}>
              {words.tick}
            </Checkbox>
            <span className={HINT}>{words.hint}</span>
          </>
        )}
        {error && (
          <p className="m-0 text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
