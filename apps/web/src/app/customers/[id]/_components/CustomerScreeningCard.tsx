"use client";

import { useEffect, useState } from "react";
import { Button, Input, Radio } from "antd";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useCustomer } from "@/hooks/useCustomers";
import { useScreening } from "@/hooks/useScreening";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, BTN_SM, HINT, LABEL_TEXT, LINK } from "@/styles/ui";
import {
  SCREENING_LISTS_DEFAULT,
  SCREENING_LISTS_MAX,
  SCREENING_NOTE_MAX,
  SCREENING_RESULT_LABEL,
  SCREENING_RESULTS,
  SCREENING_STATE_LABEL,
  SCREENING_STATE_TONE,
  screeningProblem,
  screeningState,
  screeningValidUntil,
  type ScreeningResult,
} from "../../_lib/screening";

const SHOWN = 3;

// A company's sanctions screening (Owl Council 2, C9): who checked it against which lists, when, and
// what they found. The app checks no list: whoever checked records it here, and every screening is
// kept. One listed party holds a whole shared box, so a Co-Loading sailing carrying a company that is
// not screened, or that matched, is flagged on the sailing. Everyone records a screening; a company
// that matched is set back to clear by a manager only, with the reason.
export function CustomerScreeningCard({ customer }: { customer: interfaces.CustomerItem }) {
  const { canClearScreening: isManager } = useCustomer(customer.id);
  const { history, historyLoading, historyError } = useScreening(customer.id);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const last = customer.screening ?? null;
  const state = screeningState(last, businessToday());
  const until = screeningValidUntil(last);
  // The latest is already said above the list: the history starts with the one before it.
  const earlier = history.slice(1);
  const shown = all ? earlier : earlier.slice(0, SHOWN);

  return (
    <SectionCard
      title="Screening"
      extra={
        <button type="button" onClick={() => setOpen(true)} className={`${BTN} ${BTN_SM}`}>
          Record a screening
        </button>
      }
    >
      <div className="flex flex-col gap-2 text-[13px]">
        <span>
          <Pill tone={SCREENING_STATE_TONE[state]}>{SCREENING_STATE_LABEL[state]}</Pill>
        </span>
        {last ? (
          <div className="text-slate-700">
            <div>
              {SCREENING_RESULT_LABEL[last.result]} against {last.lists || "lists not named"}
            </div>
            {last.note && <div className="mt-0.5 [overflow-wrap:anywhere]">{last.note}</div>}
            <div className="text-[11px] text-slate-400">
              {last.by || "—"} · {businessDateTime(last.at)}
              {until && ` · counts until ${formatDate(until)}`}
            </div>
          </div>
        ) : (
          <p className={`${HINT} m-0`}>Nobody has screened this company yet. A Co-Loading sailing that carries it is flagged until somebody does.</p>
        )}
        {historyError && <span className="text-xs text-red-600">The earlier screenings could not be read.</span>}
        {!historyLoading && shown.length > 0 && (
          <div className="mt-1 border-t border-slate-100 pt-2">
            <span className={LABEL_TEXT}>Earlier</span>
            <ol aria-label="Earlier screenings" className="m-0 mt-1 flex list-none flex-col gap-2 p-0">
              {shown.map((entry) => (
                <li key={entry.id} className="text-[12px] text-slate-700">
                  {SCREENING_RESULT_LABEL[entry.result]} · {entry.lists}
                  {entry.note && <div className="[overflow-wrap:anywhere]">{entry.note}</div>}
                  <div className="text-[11px] text-slate-400">
                    {entry.by || "—"} · {businessDateTime(entry.at)}
                  </div>
                </li>
              ))}
            </ol>
            {earlier.length > SHOWN && (
              <button type="button" onClick={() => setAll((on) => !on)} className={`mt-2 cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold ${LINK}`}>
                {all ? "Show the latest only" : `Show all ${earlier.length}`}
              </button>
            )}
          </div>
        )}
      </div>
      <ScreeningModal open={open} onClose={() => setOpen(false)} customer={customer} isManager={isManager} />
    </SectionCard>
  );
}

function ScreeningModal({ open, onClose, customer, isManager }: { open: boolean; onClose: () => void; customer: interfaces.CustomerItem; isManager: boolean }) {
  const { record, saving } = useScreening(customer.id, { historyEnabled: false });
  const message = useMessages();
  const current = customer.screening?.result ?? "";
  const [result, setResult] = useState<ScreeningResult>("clear");
  const [lists, setLists] = useState(SCREENING_LISTS_DEFAULT);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setResult("clear");
    // The lists of the last screening, or the usual ones.
    setLists(customer.screening?.lists || SCREENING_LISTS_DEFAULT);
    setNote("");
    setError(null);
  }, [open, customer.screening?.lists]);
  const wasHit = current === "match" || current === "possible_match";

  const save = async () => {
    const problem = screeningProblem({ result, lists, note }, current, isManager);
    if (problem) return setError(problem);
    try {
      await record({ result, lists: lists.trim(), note: note.trim() || undefined });
      message.success(`Screening of ${customer.companyName} recorded`);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={saving ? () => undefined : onClose}
      title={`Record a screening of ${customer.companyName}`}
      subtitle="The app checks no list: record what you found when you checked the company. It is kept with your name and the time."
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
        <label className="flex flex-col gap-1.5">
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
        </label>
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
