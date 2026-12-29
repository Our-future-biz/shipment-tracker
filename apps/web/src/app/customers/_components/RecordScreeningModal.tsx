"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Radio } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import {
  initialScreeningResult,
  SCREENING_LISTS_DEFAULT,
  SCREENING_LISTS_MAX,
  SCREENING_NOTE_MAX,
  SCREENING_RESULT_LABEL,
  SCREENING_RESULTS,
  screeningProblem,
  screeningWasHit,
  type ScreeningResult,
} from "../_lib/screening";

/**
 * Recording a sanctions screening (Owl Council 2, C9): what it found, against which lists, and a
 * note. The app checks no list: whoever checked records it, kept with their name and the time. One
 * dialog for a company of the Customer Database and for a party typed by hand on a Co-Loading
 * sailing's shipments (Test Council S2-Q3). After a match or a possible match it opens with nothing
 * picked, and "Clear" is a manager's only, with the reason (Test Council S2-16); the server judges
 * the same on what is on record.
 */
export function RecordScreeningModal({
  open,
  onClose,
  title,
  subtitle,
  current,
  isManager,
  initialLists,
  saving,
  onRecord,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle: string;
  /** What is on record now ("" for none): after a match, clearing is a manager's. */
  current: string;
  isManager: boolean;
  /** The lists the last screening was checked against; the usual ones when none. */
  initialLists?: string;
  saving: boolean;
  /** Records it; a refusal throws, in the server's words, and the dialog stays open to say it. */
  onRecord: (params: { result: string; lists: string; note?: string }) => Promise<void>;
}) {
  const [result, setResult] = useState<ScreeningResult | null>(initialScreeningResult(current));
  const [lists, setLists] = useState(initialLists || SCREENING_LISTS_DEFAULT);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setResult(initialScreeningResult(current));
    setLists(initialLists || SCREENING_LISTS_DEFAULT);
    setNote("");
    setError(null);
  }, [open, current, initialLists]);
  const wasHit = screeningWasHit(current);

  const sending = useRef(false);
  const save = async () => {
    const problem = screeningProblem({ result: result ?? "", lists, note }, current, isManager);
    if (problem || !result) return setError(problem);
    // Two clicks at once both come before `saving` is drawn: the second would record the screening again.
    if (sending.current) return;
    sending.current = true;
    try {
      await onRecord({ result, lists: lists.trim(), note: note.trim() || undefined });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };

  return (
    <AppModal
      open={open}
      onClose={saving ? () => undefined : onClose}
      title={title}
      subtitle={subtitle}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="primary" loading={saving} onClick={save}>
            Record
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {/* A div, not a label: a click on a label's caption picks the group's first radio, "Clear". */}
        <div className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>What it found</span>
          <Radio.Group
            aria-label="What the screening found"
            value={result}
            onChange={(e) => {
              setResult(e.target.value);
              setError(null);
            }}
            options={SCREENING_RESULTS.map((r) => ({ value: r, label: SCREENING_RESULT_LABEL[r], disabled: r === "clear" && wasHit && !isManager }))}
          />
        </div>
        {wasHit && (
          <p className={`${HINT} m-0`}>
            Its last screening found {current === "match" ? "a match" : "a possible match"}.{" "}
            {isManager ? "Setting it back to clear needs the reason." : "Only a manager sets it back to clear."}
          </p>
        )}
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>Lists checked</span>
          <Input
            aria-label="Lists checked"
            maxLength={SCREENING_LISTS_MAX}
            value={lists}
            onChange={(e) => {
              setLists(e.target.value);
              setError(null);
            }}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>Note{result !== "clear" || wasHit ? "" : " (if any)"}</span>
          <Input.TextArea
            aria-label="Screening note"
            rows={2}
            maxLength={SCREENING_NOTE_MAX}
            placeholder={result === "clear" ? (wasHit ? "Why it is clear after all, e.g. a different company of the same name" : "e.g. Checked on the EU Sanctions Map") : "Who or what matched, and on which list"}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
