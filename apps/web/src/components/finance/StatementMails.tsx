"use client";

import { Pill } from "@/components/Pill";
import { useReceivableMail } from "@/hooks/useReceivables";
import { mailLine } from "@/lib/accountsReceivable";
import { apiErrorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import { HINT } from "@/styles/ui";

const SHOWN = 5;

interface StatementMailsProps {
  customerId: string;
  /** Only the statements of this currency; every one when left out */
  currency?: string;
}

/** The statements the app e-mailed to a customer, or tried to: when, to whom, by whom, and why one was not sent. */
export function StatementMails({ customerId, currency }: StatementMailsProps) {
  const query = useReceivableMail({ customerId });
  if (query.isLoading) return null;
  if (query.isError && !query.data) return <div className={HINT}>Could not read the statements sent by e-mail: {apiErrorMessage(query.error)}</div>;
  const mails = (query.data?.mails ?? []).filter((m) => m.kind === "statement" && (!currency || m.currency === currency));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[12px] font-semibold text-slate-700">Statements e-mailed</div>
      {!mails.length && <div className={HINT}>None yet.</div>}
      {mails.slice(0, SHOWN).map((m) => {
        const line = mailLine(m);
        return (
          <div key={m.id} className="text-[13px]">
            <span className={`font-semibold ${line.failed ? "text-red-700" : "text-slate-900"}`}>{line.title}</span>
            {line.failed && (
              <span className="ml-1.5">
                <Pill tone="red">Failed</Pill>
              </span>
            )}
            {line.detail && <span className="text-slate-700"> · {line.detail}</span>}
            <span className="text-[12px] text-slate-500 tabular-nums"> · {formatDateTime(m.at)}</span>
          </div>
        );
      })}
      {mails.length > SHOWN && <div className={HINT}>and {mails.length - SHOWN} older</div>}
    </div>
  );
}
