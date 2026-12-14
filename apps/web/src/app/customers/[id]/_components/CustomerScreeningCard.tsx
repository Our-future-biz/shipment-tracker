"use client";

import { useState } from "react";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useCustomer } from "@/hooks/useCustomers";
import { useScreening } from "@/hooks/useScreening";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, BTN_SM, HINT, LABEL_TEXT, LINK } from "@/styles/ui";
import { RecordScreeningModal } from "../../_components/RecordScreeningModal";
import { SCREENING_RESULT_LABEL, SCREENING_STATE_LABEL, SCREENING_STATE_TONE, screeningState, screeningValidUntil } from "../../_lib/screening";

const SHOWN = 3;

// A company's sanctions screening (Owl Council 2, C9): who checked it against which lists, when, and
// what they found. The app checks no list: whoever checked records it here, and every screening is
// kept. One listed party holds a whole shared box, so a Co-Loading sailing carrying a company that is
// not screened, or that matched, is flagged on the sailing. Everyone records a screening; a company
// that matched is set back to clear by a manager only, with the reason.
export function CustomerScreeningCard({ customer }: { customer: interfaces.CustomerItem }) {
  const { canClearScreening: isManager } = useCustomer(customer.id);
  const { history, historyLoading, historyError, record, saving } = useScreening(customer.id);
  const message = useMessages();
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
        {/* Lists typed as one long word break inside the card instead of running out of it, as the note does (CDB#19). */}
        {last ? (
          <div className="text-slate-700 [overflow-wrap:anywhere]">
            <div>
              {SCREENING_RESULT_LABEL[last.result]} against {last.lists || "lists not named"}
            </div>
            {last.note && <div className="mt-0.5 [overflow-wrap:anywhere]">{last.note}</div>}
            {/* Renamed, or given another VAT number or country, since (Test Council S2-14, Review money minor 11): the screening was of the old details. */}
            {last.changedSince && <div className="mt-0.5 text-amber-700">The company&apos;s name, VAT number or country was changed after this screening: screen it again.</div>}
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
                <li key={entry.id} className="text-[12px] text-slate-700 [overflow-wrap:anywhere]">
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
      <RecordScreeningModal
        open={open}
        onClose={() => setOpen(false)}
        title={`Record a screening of ${customer.companyName}`}
        subtitle="The app checks no list: record what you found when you checked the company. It is kept with your name and the time."
        current={customer.screening?.result ?? ""}
        isManager={isManager}
        initialLists={customer.screening?.lists}
        saving={saving}
        onRecord={async (params) => {
          await record(params);
          message.success(`Screening of ${customer.companyName} recorded`);
        }}
      />
    </SectionCard>
  );
}
