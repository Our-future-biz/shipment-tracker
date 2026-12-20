"use client";

import { useState } from "react";
import Link from "next/link";
import { Segmented } from "antd";
import { Pill } from "@/components/Pill";
import { MarginAnswerModal } from "../../_components/MarginAnswerModal";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import { useSupplierApprovals } from "@/hooks/useSupplierApprovals";
import { useTruckingApprovalAnswers, type TruckingApprovalRow, type TruckingManagersApprovals } from "@/hooks/useTruckingApprovals";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { BTN, CARD, CARD_BAR, CARD_TITLE, EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { formatMoney } from "../../_lib/tariffs";
import { QUEUES, answerKindOf, queueFigure, statePill, stateText } from "../_lib/approvals";

const HEAD = `${TH} !px-4`;
// A word without a break (typed by hand) must not push the Answer column away.
const CELL = `${TD} !px-4 !py-3 !align-top [overflow-wrap:anywhere] max-lg:block max-lg:!border-0 max-lg:!py-1`;
// On a phone or a tablet each row is a block of its own, so its answer is on the screen (Owl Council 4, m10).
const TABLE = "w-full border-collapse text-[13px] max-lg:block";
const TABLE_HEAD = "max-lg:hidden";
const TABLE_BODY = "max-lg:block";
const ROW = "max-lg:block max-lg:border-0 max-lg:border-b max-lg:border-solid max-lg:border-slate-200 max-lg:py-2 max-lg:last:border-b-0";

/** As many answers as the server gives (MAX_EVENTS). */
const ANSWERED_MAX = 200;

interface TruckingApprovalsProps {
  approvals: TruckingManagersApprovals | null;
  isLoading: boolean;
  isError: boolean;
}

/** The answer being typed: which row, and for a company whether it is declined. */
interface Answering {
  row: TruckingApprovalRow;
  decline?: boolean;
}

// Trucking → Managers → Approvals (Council Outlay 16, step 4): everything in Trucking that waits for a manager, worked
// out from the records themselves. Margins, notices and new companies are answered here; any other row opens its record,
// where the whole of it is seen before it is approved (D14).
export function TruckingApprovals({ approvals, isLoading, isError }: TruckingApprovalsProps) {
  const [view, setView] = useState<"waiting" | "answered">("waiting");
  const [answering, setAnswering] = useState<Answering | null>(null);

  if (!approvals) return <p className={`m-0 ${isError ? "text-[13px] text-red-600" : HINT}`}>{isError ? "Could not load the approvals." : isLoading ? "Loading…" : ""}</p>;

  // What holds something first, then the queues with nothing in them, so an empty one never hides a full one.
  const queues = QUEUES.map((q) => ({ ...q, rows: approvals.queues[q.key] }));
  const filled = queues.filter((q) => q.rows === null || q.rows.length > 0);
  const empty = queues.filter((q) => q.rows?.length === 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div role="group" aria-label="Waiting or answered">
          <Segmented
            value={view}
            onChange={(v) => setView(v as typeof view)}
            options={[
              { value: "waiting", label: `Waiting (${approvals.waiting})` },
              { value: "answered", label: `Answered (${approvals.limits.answeredDays} days)` },
            ]}
          />
        </div>
        <span className={HINT}>
          {approvals.yours} of {approvals.waiting} yours to answer
        </span>
      </div>
      {approvals.notKnown.length > 0 && <p className="m-0 rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-800">Could not be read just now: {approvals.notKnown.join("; ")}.</p>}

      {view === "answered" ? (
        <AnsweredList approvals={approvals} />
      ) : (
        <>
          {filled.map((q) => (
            <section key={q.key} className={`${CARD} overflow-hidden`} aria-label={q.title}>
              <div className={`${CARD_BAR} flex-wrap justify-between`}>
                <div className="min-w-0">
                  <h2 className={`m-0 ${CARD_TITLE}`}>{q.title}</h2>
                  <div className={HINT}>{q.hint}</div>
                </div>
                <span className="text-[12px] text-slate-500 tabular-nums">{queueFigure(q.rows)}</span>
              </div>
              {q.rows ? <QueueTable rows={q.rows} onAnswer={setAnswering} /> : <p className={`${EMPTY_STATE} m-0 px-4 !text-red-600`}>This queue could not be read: it may hold something.</p>}
            </section>
          ))}
          {empty.length > 0 && <p className={`m-0 ${HINT}`}>Nothing waiting: {empty.map((q) => q.title).join(" · ")}</p>}
        </>
      )}
      {answering && <AnswerDialog {...answering} onClose={() => setAnswering(null)} />}
    </div>
  );
}

function QueueTable({ rows, onAnswer }: { rows: readonly TruckingApprovalRow[]; onAnswer: (a: Answering) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className={`${TABLE} lg:min-w-[860px]`}>
        <thead className={TABLE_HEAD}>
          <tr>
            <th className={`${HEAD} w-[210px]`}>Record</th>
            <th className={HEAD}>What waits</th>
            <th className={`${HEAD} w-[170px]`}>From</th>
            <th className={`${HEAD} w-[290px]`}>Answer</th>
          </tr>
        </thead>
        <tbody className={TABLE_BODY}>
          {rows.map((r) => {
            const pill = statePill(r);
            const text = stateText(r);
            return (
              <tr key={r.id} className={ROW}>
                <td className={CELL}>
                  <Link href={r.href} className={`${REF} font-bold ${LINK}`}>
                    {r.ref || "Open"}
                  </Link>
                  {r.who && <div className={HINT}>{r.who}</div>}
                </td>
                <td className={CELL}>
                  <div className="flex items-start gap-2 max-sm:flex-col max-sm:gap-1">
                    {r.level && <Pill tone={r.level === "urgent" ? "red" : "amber"}>{r.level === "urgent" ? "URGENT" : "ATTENTION"}</Pill>}
                    <div className="min-w-0">
                      {r.text}
                      {r.amount && <div className="font-semibold tabular-nums">{formatMoney(r.amount.value, r.amount.currency)}{r.amount.withVat && <span className={HINT}> with VAT</span>}</div>}
                      {r.note && (
                        <div className="mt-1 whitespace-pre-wrap text-slate-600">
                          “{r.note.text}” <span className={HINT}>— {r.note.byName || "the booker"}, {businessDateTime(r.note.at)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td className={CELL}>
                  {r.by || "—"}
                  {r.since && <div className={`${HINT} tabular-nums`}>{businessDateTime(r.since)}</div>}
                </td>
                <td className={CELL}>
                  <div className="flex flex-col items-start gap-1.5">
                    <Pill tone={pill.tone}>{pill.label}</Pill>
                    {text && <div className={HINT}>{text}</div>}
                    <AnswerButtons row={r} onAnswer={onAnswer} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AnswerButtons({ row, onAnswer }: { row: TruckingApprovalRow; onAnswer: (a: Answering) => void }) {
  const kind = answerKindOf(row);
  if (kind === "company") {
    return (
      <div className="flex gap-2">
        <button type="button" className={BTN} aria-label={`Approve ${row.ref}`} onClick={() => onAnswer({ row })}>
          Approve…
        </button>
        <button type="button" className={BTN} aria-label={`Decline ${row.ref}`} onClick={() => onAnswer({ row, decline: true })}>
          Decline…
        </button>
      </div>
    );
  }
  if (kind) {
    const label = kind === "margin" ? "Answer the margin…" : "Clear notice…";
    return (
      <div className="flex items-center gap-3">
        {/* Charges are recorded on the trip; the notice is cleared here when there are none. */}
        {kind === "notice" && row.href.startsWith("/trucking/trips/") && (
          <Link href={row.href} className={LINK} aria-label={`Open the trip of ${row.ref}`}>
            Open the trip
          </Link>
        )}
        <button type="button" className={BTN} aria-label={`${label} ${row.ref}`} onClick={() => onAnswer({ row })}>
          {label}
        </button>
      </div>
    );
  }
  return (
    <Link href={row.href} className={LINK} aria-label={`Open ${row.ref}`}>
      Open
    </Link>
  );
}

function AnswerDialog({ row, decline = false, onClose }: Answering & { onClose: () => void }) {
  const toast = useToast();
  const { approveMargin, refuseMargin, clearNotice } = useTruckingApprovalAnswers();
  const { decide } = useSupplierApprovals();
  const act = row.act;
  const kind = answerKindOf(row);
  if (!act || !kind) return null;
  // The dialog stays open with the text typed when the answer is refused.
  const say = (done: string, answer: Promise<unknown>) =>
    answer
      .then(() => toast.success(done))
      .catch((e) => {
        toast.error(apiErrorMessage(e));
        throw e;
      });
  if (kind === "margin" && row.margin) {
    return (
      <MarginAnswerModal
        name={row.ref}
        figures={row.margin}
        onClose={onClose}
        onAnswer={(answer, reason) => say(`Margin of ${row.ref} ${answer === "approve" ? "approved" : "refused"}`, (answer === "approve" ? approveMargin : refuseMargin)({ id: act.id, reason }))}
      />
    );
  }
  if (kind === "notice") {
    return (
      <TruckingTextModal
        title={`Clear the notice on ${row.ref}`}
        hint={`"${row.text}" leaves Needs attention. Say how it was dealt with; your name and the text are kept in the history.`}
        placeholder="How it was dealt with (required)"
        okText="Clear notice"
        onClose={onClose}
        onSubmit={(reason) => say(`Notice on ${row.ref} cleared`, clearNotice({ id: act.id, key: act.key, reason }))}
      />
    );
  }
  if (kind !== "company") return null;
  return (
    <TruckingTextModal
      title={`${decline ? "Decline" : "Approve"} ${row.ref}`}
      hint={decline ? "The company is deleted from the Customer Database, and the one who added it is told why." : "The company becomes a haulier like any other. Its haulier profile is then filled in and approved on its own."}
      placeholder={decline ? "Reason (required)" : "Comment (optional)"}
      okText={decline ? "Decline" : "Approve company"}
      danger={decline}
      minLength={decline ? 3 : 0}
      onClose={onClose}
      onSubmit={(comment) => say(`${row.ref} ${decline ? "declined" : "approved"}`, decide.mutateAsync({ id: act.id, decision: decline ? "decline" : "approve", comment: comment || undefined }))}
    />
  );
}

function AnsweredList({ approvals }: { approvals: TruckingManagersApprovals }) {
  const { answered, limits } = approvals;
  return (
    <section className={`${CARD} overflow-hidden`}>
      <div className={CARD_BAR}>
        <h2 className={`m-0 ${CARD_TITLE}`}>Answered in the last {limits.answeredDays} days</h2>
        <span className={HINT}>
          {answered && answered.length >= ANSWERED_MAX ? `The newest ${ANSWERED_MAX}; the rest is` : "Answers from before this list was kept are"} in each record&apos;s history, and counted on the Cockpit&apos;s Audit line
        </span>
      </div>
      {!answered?.length ? (
        <p className={`${EMPTY_STATE} m-0 px-4 ${answered ? "" : "!text-red-600"}`}>{answered ? `No answers in the last ${limits.answeredDays} days.` : "Could not load the answers."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${TABLE} lg:min-w-[720px]`}>
            <thead className={TABLE_HEAD}>
              <tr>
                <th className={HEAD}>Answer</th>
                <th className={HEAD}>Reason</th>
                <th className={`${HEAD} w-[200px]`}>By</th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY}>
              {answered.map((a) => (
                <tr key={a.id} className={ROW}>
                  <td className={CELL}>
                    <Link href={a.href} className={LINK}>
                      {a.title}
                    </Link>
                    {a.handlersNotTold && <div className="mt-0.5 text-[12px] text-amber-700">Handled By on the job was not told: who handles it could not be read then — tell them yourself.</div>}
                  </td>
                  <td className={`${CELL} whitespace-pre-wrap`}>{a.reason || "—"}</td>
                  <td className={CELL}>
                    {a.byName || "—"}
                    <div className={`${HINT} tabular-nums`}>{businessDateTime(a.at)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
