"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Dropdown, Form, Input, Select, Tooltip } from "antd";
import { CheckOutlined, DownOutlined, LockOutlined } from "@ant-design/icons";
import { LINK_CLASS } from "@/components/linkClass";
import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import type { QuoteStatus, SettableQuoteStatus } from "../../../_lib/types";
import {
  QUOTE_STATUS_MAP,
  SETTABLE_QUOTE_STATUSES,
  LOST_REASONS,
  UNSENT_QUOTE_STATUSES,
  winProbClass,
} from "../../../_lib/types";
import { asData, businessToday, statusLines, validUntilAfter } from "../../../_lib/salesQuote";
import { DEFAULT_VALIDITY_DAYS, SENT_BY_OPTIONS, asksValidity, withSentBy, type StatusChange } from "../../../_lib/statusChange";
import { SalesDialog } from "../../../_components/SalesDialog";
import { ValidUntilField } from "../../../_components/ValidUntilField";
import { toolbarButtonClass } from "../../../_components/ToolbarButton";
import { CARD } from "@/styles/ui";
import { QuoteFigure } from "./QuotePriceTile";

interface Props {
  // The quote as the server returned it. Its status and what it may be set to are the server's -
  // nothing here works them out again.
  quote: interfaces.SalesQuoteItem;
  // Why the quote may not be sent or marked Ready to send now (its margin waits for a manager's
  // approval); null when nothing stops it. The server refuses those moves with the same words.
  sendBlocked: string | null;
  // Who may change the quote, when the signed-in user may not: no status is offered then.
  editBlocked: string | null;
  // What to know before the quote is made Ready to Send or Quoted with a validity, which stops
  // nothing (a Valid until later than a tariff its buying was priced from holds); null when there
  // is nothing. Absent: never asked.
  validityWarning?: (validUntil: string | null) => string | null;
  // Asks the server for the change. Resolves with why it was refused - a sentence that finishes
  // "QCZ… - …" - or with null once the quote is changed.
  onChange: (change: StatusChange) => Promise<string | null>;
  // Where a quote is opened: the revision a Replaced quote names is a link.
  hrefOf: (quoteNumber: string) => string;
  // The quote's price - buying, selling, profit (QuotePriceTile) - first in the strip of figures.
  price: ReactNode;
}

// The main forward flow shown as a chain of steps.
const FLOW: readonly QuoteStatus[] = ["draft", "ready_to_send", "quoted", "feedback", "revised", "won"];

const anyOf = new Intl.ListFormat("en", { type: "disjunction" });

// The band under the quote's header: where the quote stands in its lifecycle and the way to move
// it on, and under that the price and the win probability. The validity and the owner are in the
// summary at the top of the page (QuoteFacts).
// The moves the margin floor stops until a manager approves the margin.
const SENDING_STATUSES: readonly string[] = ["ready_to_send", "quoted"];

export function LifecycleBar({ quote, sendBlocked, editBlocked, validityWarning, onChange, hrefOf, price }: Props) {
  const data = asData(quote.data);
  // The status that counts: Expired for a Quoted or Feedback quote whose validity has passed.
  const current = quote.effectiveStatus;
  const def = QUOTE_STATUS_MAP[current];
  const expired = current === "expired";
  const currentIndex = FLOW.indexOf(current);
  // The statuses the history shows the quote in: the one each status line names, and the one it
  // says the quote left.
  const history = statusLines(data);
  const visited = new Set(history.flatMap((entry) => [entry.status, entry.from]));
  // The revision that took a Replaced quote's place: the server names it on the quote.
  const revision = current === "replaced" ? (data.replacedBy ?? null) : null;
  // Whether the quote has a step of the chain behind it. Only steps it really took are ticked: a
  // quote that went from Quoted straight to Won never was in Feedback or Revised, and one that
  // was sent again after a revision still has both behind it.
  const isDone = (key: string, i: number) => {
    // Won is where the chain ends: a quote that got there has that step behind it as well. No
    // other quote has - a Won in the history of a quote that is not Won was taken back when its
    // shipment was removed, and a tick at the end of the chain would still say "won".
    if (key === "won") return current === "won";
    if (key === current) return false;
    // A quote from before the history was kept has no status line to go by: every step left of
    // where it stands counts.
    if (!history.length) return i < currentIndex;
    // Every quote starts as a Draft, and old quotes got no line for it.
    return key === "draft" || visited.has(key);
  };
  // A quote that expired by its date is still stored as Quoted or Feedback, with that status's
  // probability; what is shown goes with the status that is shown. A Replaced quote is out of play -
  // its revision is - whatever an older document stored for the status it was revised from (SAL#27).
  const winProb = current === "replaced" ? 0 : ((current === quote.status ? data.winProbability : undefined) ?? def?.winProbability ?? 0);
  // What the server lets the quote be set to now, in its order. Revised is not among them here: a
  // revision is a new quote, made only when the user clicks Revise in the quote's toolbar.
  const targets = quote.allowedTransitions.flatMap((key) => (key === "revised" ? [] : (SETTABLE_QUOTE_STATUSES.find((status) => status === key) ?? [])));
  const revisable = quote.allowedTransitions.includes("revised");
  const targetLabels = targets.map((key) => QUOTE_STATUS_MAP[key]?.label ?? key);
  // Expired because its validity date has passed - and so back in play once that date is moved.
  // A quote the old bulk menu stored as Expired is not.
  const expiredByDate = expired && quote.status !== "expired";
  // The quote is with the customer: a contact with them can be recorded, and is due after three days.

  // Sending keeps a validity that still holds. Days are asked for exactly when the server would
  // use them: the quote has no validity date, or the one it has is past - by the same calendar
  // day the server goes by.
  const today = businessToday();
  const askValidity = asksValidity(quote.validUntil, today);

  const [target, setTarget] = useState<SettableQuoteStatus | null>(null);
  const [validUntil, setValidUntil] = useState<string>("");
  const [lostCategory, setLostCategory] = useState<string>(Object.keys(LOST_REASONS)[0] ?? "Pricing");
  const [lostReason, setLostReason] = useState<string>("");
  const [comment, setComment] = useState<string>("");
  // How a quote not sent yet reached the customer, asked as it is set to Quoted here by hand.
  const [sentBy, setSentBy] = useState<string | null>(null);
  // The request is on its way: the dialog waits for the server's answer.
  const [applying, setApplying] = useState(false);
  // Why the server refused the change asked for in the open dialog.
  const [refusal, setRefusal] = useState<string | null>(null);
  // The "Followed up" dialog is open.

  const openTransition = (next: SettableQuoteStatus) => {
    setTarget(next);
    setComment("");
    setSentBy(null);
    setRefusal(null);
    if (next === "quoted") setValidUntil(validUntilAfter(today, DEFAULT_VALIDITY_DAYS) ?? today);
    if (next === "lost") {
      const firstCat = Object.keys(LOST_REASONS)[0] ?? "Pricing";
      setLostCategory(firstCat);
      setLostReason(LOST_REASONS[firstCat]?.[0] ?? "");
    }
  };

  // The dialog closes once the server has made the change; a refusal is shown in it, with the
  // choices still there.
  const applyTransition = async () => {
    if (!target) return;
    setApplying(true);
    setRefusal(null);
    const refused = await onChange({
      status: target,
      comment: asksSentBy ? withSentBy(comment, sentBy) : comment,
      validUntil: target === "quoted" && askValidity ? validUntil : undefined,
      lostReason: target === "lost" ? `${lostCategory}: ${lostReason}` : undefined,
    });
    setApplying(false);
    if (refused) setRefusal(refused);
    else setTarget(null);
  };

  // Set to Quoted by hand while the quote as it stands never went out: how the customer got it is
  // asked, never required (User Council S21).
  const asksSentBy = target === "quoted" && UNSENT_QUOTE_STATUSES.includes(current);

  // The status the quote already has is not offered: there is nothing to say anew about it.
  // A move the margin floor stops is still offered - the server has the last word - with the reason beside it.
  const nextItems = targets.flatMap((key, i) => {
    if (key === current || editBlocked) return [];
    const blocked = sendBlocked && SENDING_STATUSES.includes(key);
    const label = blocked ? (
      <Tooltip title={sendBlocked} placement="left">
        <span>{targetLabels[i]} <span className="text-[11px] text-red-600">· can&apos;t be sent yet</span></span>
      </Tooltip>
    ) : (
      targetLabels[i]
    );
    return [{ key, label, onClick: () => openTransition(key) }];
  });
  // Of the validity a move to Ready to Send or Quoted goes with: the date chosen in the dialog for
  // Quoted, else the one the quote keeps.
  const sendingWarning =
    target && SENDING_STATUSES.includes(target) ? (validityWarning?.(target === "quoted" && askValidity ? validUntil : quote.validUntil) ?? null) : null;

  return (
    <div className="bg-white border-b border-slate-200 px-6 py-3.5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {current === "lost" || current === "replaced" || expired ? (
          // A quote that left the chain: one line says where it is and, for Expired, the ways out.
          <div className="flex-[1_1_560px] min-w-0 flex items-center gap-2 text-[13px]">
            <span className={`w-2 h-2 rounded-full shrink-0 ${def?.tone.dot ?? ""}`} />
            <span className={`shrink-0 font-medium ${def?.tone.text ?? ""}`}>
              {def?.label}
            </span>
            {current === "replaced" ? (
              <span className="text-slate-500">
                — kept as it was sent.{" "}
                {revision ? (
                  <>
                    Replaced by its revision{" "}
                    <Link href={hrefOf(revision)} className={`font-medium ${LINK_CLASS}`}>
                      {revision}
                    </Link>
                    .
                  </>
                ) : (
                  "Replaced by its revision."
                )}
              </span>
            ) : expired ? (
              // The ways out of Expired, as the server allows them.
              <span className="text-slate-500">
                — {expiredByDate && `its validity ended on ${formatDate(quote.validUntil)}. `}
                {editBlocked ?? (
                  <>
                    Change its status to {anyOf.format(targetLabels)}
                    {revisable && ", or revise it with Revise above - a later Valid until is set on the revision"}.
                  </>
                )}
              </span>
            ) : (
              <span className="text-slate-500">— quote is closed</span>
            )}
          </div>
        ) : (
          <ol aria-label="Quote lifecycle" className="flex-[1_1_560px] min-w-0 flex items-center m-0 p-0 list-none overflow-x-auto">
            {FLOW.map((key, i) => {
              const isCurrent = key === current;
              const done = isDone(key, i);
              const last = i === FLOW.length - 1;
              const circle = done
                ? "bg-indigo-600 text-white"
                : isCurrent
                  ? "bg-white border-2 border-indigo-600 text-indigo-600"
                  : "bg-white border-2 border-slate-200 text-slate-400";
              const label = isCurrent ? "font-semibold text-slate-900" : done ? "font-medium text-slate-700" : "text-slate-500";
              return (
                <li key={key} aria-current={isCurrent ? "step" : undefined} className={`flex items-center ${last ? "shrink-0" : "flex-[1_0_auto]"}`}>
                  <span className={`shrink-0 flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-semibold ${circle}`}>
                    {done ? <CheckOutlined /> : i + 1}
                  </span>
                  <span className={`ml-2 text-xs whitespace-nowrap ${label}`}>{QUOTE_STATUS_MAP[key]?.label}</span>
                  {!last && <span aria-hidden className={`flex-1 min-w-3 h-0.5 mx-3 ${done ? "bg-indigo-600" : "bg-slate-200"}`} />}
                </li>
              );
            })}
          </ol>
        )}

        <Tooltip title={editBlocked}>
          <span>
            <Dropdown menu={{ items: nextItems }} disabled={nextItems.length === 0} trigger={["click"]}>
              <button type="button" disabled={nextItems.length === 0} className={toolbarButtonClass()}>
                Change status <DownOutlined className="text-[10px]" />
              </button>
            </Dropdown>
          </span>
        </Tooltip>
      </div>

      {/* The figures are set off from the lifecycle by a line across the whole band. */}
      <div aria-hidden className="-mx-6 mt-3.5 border-t border-slate-200" />

      {/* The price, then the win probability: one white strip of figures, a line between them,
          from the left as the facts of the summary above. */}
      <div className={`mt-3.5 ${CARD} grid grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-slate-200`}>
        {price}
        <QuoteFigure
          label="Win probability"
          value={
            // The bar beside the figure, so every figure of the strip is one line high.
            <span className="flex items-center gap-3">
              {winProb}%
              <span
                role="progressbar"
                aria-label="Win probability"
                aria-valuenow={winProb}
                aria-valuemin={0}
                aria-valuemax={100}
                className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"
              >
                <span className={`block h-full rounded-full transition-all ${winProbClass(winProb)}`} style={{ width: `${winProb}%` }} />
              </span>
            </span>
          }
        />
      </div>

      {/* The dialog of a status change, in the frame of every Sales dialog. While the request is on
          its way it can only be waited for; a refusal is shown in it, with the choices still there. */}
      <SalesDialog
        open={!!target}
        onClose={() => setTarget(null)}
        busy={applying}
        title={target ? `Move to ${QUOTE_STATUS_MAP[target]?.label ?? target}` : ""}
        footer={
          <>
            <Button disabled={applying} onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button type="primary" loading={applying} onClick={applyTransition}>
              Change status
            </Button>
          </>
        }
      >
        {!refusal && sendBlocked && target && SENDING_STATUSES.includes(target) && (
          <div className="mb-4">
            <Alert type="warning" showIcon message={sendBlocked} />
          </div>
        )}
        {refusal && (
          <div className="mb-4">
            <Alert type="error" showIcon message={`${quote.quoteNumber} - ${refusal}`} />
          </div>
        )}
        {sendingWarning && (
          <div className="mb-4">
            <Alert type="warning" showIcon message={sendingWarning} />
          </div>
        )}
        <Form layout="vertical" disabled={applying}>
          {/* The quote has one validity date. It is asked for only while the quote has none that
              still holds, so this dialog and Shipping terms never say different things. */}
          {target === "quoted" &&
            (askValidity ? (
              <ValidUntilField value={validUntil} onChange={setValidUntil} today={today} passed={quote.validUntil} />
            ) : (
              // A validity that still holds is not this dialog's to change: shown locked, not as a field.
              <Form.Item label="Validity" extra="To change it, set Valid until under Shipping terms before you confirm.">
                <div className="flex items-center gap-2 h-8 px-3 rounded-lg bg-slate-100 text-[13px] text-slate-500">
                  <span className="min-w-0 flex-1 truncate">Valid until {formatDate(quote.validUntil)}</span>
                  <LockOutlined className="!text-slate-400" title="Set under Shipping terms" />
                </div>
              </Form.Item>
            ))}
          {asksSentBy && (
            <Form.Item
              label="How did the customer get it?"
              extra={
                sentBy
                  ? "Kept in the quote's history with the comment."
                  : "Quoted means the customer has the quote. The app sends nothing by itself: E-mail and Export PDF are in the quote's toolbar."
              }
            >
              <Select
                aria-label="How did the customer get it?"
                allowClear
                placeholder="Not said"
                value={sentBy ?? undefined}
                onChange={(v?: string) => setSentBy(v ?? null)}
                options={SENT_BY_OPTIONS.map((o) => ({ value: o, label: o }))}
              />
            </Form.Item>
          )}
          {target === "lost" && (
            <>
              <Form.Item label="Reason category">
                <Select
                  aria-label="Reason category"
                  value={lostCategory}
                  onChange={(c) => {
                    setLostCategory(c);
                    setLostReason(LOST_REASONS[c]?.[0] ?? "");
                  }}
                  options={Object.keys(LOST_REASONS).map((c) => ({ value: c, label: c }))}
                />
              </Form.Item>
              <Form.Item label="Reason">
                <Select
                  aria-label="Reason"
                  value={lostReason}
                  onChange={setLostReason}
                  options={(LOST_REASONS[lostCategory] ?? []).map((r) => ({ value: r, label: r }))}
                />
              </Form.Item>
            </>
          )}
          <Form.Item label="Comment (optional)" className="!mb-0">
            <Input.TextArea aria-label="Comment (optional)" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Form.Item>
        </Form>
      </SalesDialog>
    </div>
  );
}
