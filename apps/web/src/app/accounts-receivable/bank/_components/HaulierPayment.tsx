"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Alert, Checkbox } from "antd";
import { CheckOutlined } from "@ant-design/icons";
import { Pill } from "@/components/Pill";
import { useBankEntryActions, type BankHaulierDocument, type BankHaulierItem, type BankStatementEntry } from "@/hooks/useReceivableTools";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { payReasonsOf } from "@/lib/payReasons";
import { useToast } from "@/lib/toast";
import { BTN, BTN_PRIMARY, HINT, LABEL_TEXT, LINK, REF, TD, TEXTAREA, TH } from "@/styles/ui";
import { amountText } from "../../_lib/receivables";
import { FieldProblem } from "../../_components/ReceivableActions";
import { haulierCheck, haulierInvoicePath, haulierShownFirst, ignoreProblem, MIN_REASON } from "../_lib/bank";

// Money out that paid haulier invoices (Owl Council 4, step 8: payments read back). The documents that fit are ticked;
// a manager checks them and confirms, and Trucking notes the payment on its invoices on the day the bank booked it.
// What the payment stands against (another amount or account, a VAT or claim check) asks for a reason first.

const documentLink = (d: BankHaulierDocument) => (
  <Link href={haulierInvoicePath(d.id)} className={`${REF} ${LINK} whitespace-nowrap`}>
    {d.number}
  </Link>
);

const documentAmount = (d: BankHaulierDocument) => `${d.creditNote ? "−" : ""}${amountText(d.total, d.currency)}`;

/** What is known already: noted from this entry, by hand or from another entry, or paid without an approval. */
export function HaulierFacts({ haulier, currency }: { haulier: BankHaulierItem; currency: string }) {
  return (
    <>
      {haulier.noted.length > 0 && (
        <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1">
          <div>Noted as paid in Trucking{haulier.noted[0]?.paidBy ? ` by ${haulier.noted[0].paidBy}` : ""}</div>
          {haulier.noted.map((d) => (
            <div key={d.id} className="flex flex-wrap gap-2 items-center">
              {documentLink(d)}
              <span className="tabular-nums">{documentAmount(d)}</span>
              <span className="text-slate-500">
                {d.haulier}
                {d.creditNote && " · credit note taken off"}
              </span>
            </div>
          ))}
          <div className={HINT}>
            {haulier.noted.length > 1
              ? "Noted by mistake? Take the payment back on each of these documents: once none is left noted, this entry waits again."
              : "Noted by mistake? Take the payment back on the invoice: this entry then waits again."}
          </div>
        </div>
      )}
      {haulier.byHand.map((d) => (
          <div key={d.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
            {documentLink(d)} of {d.haulier} was noted as paid by hand on {formatDate(d.paidOn)}
            {d.paidBy && ` by ${d.paidBy}`}{haulier.state === "by_hand" ? ": nothing to confirm." : "."}
          </div>
        ))}
      {haulier.fromBank.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1">
          {haulier.fromBank.map((d) => (
            <div key={d.id}>
              {documentLink(d)} of {d.haulier}, {documentAmount(d)}, was noted as paid on {formatDate(d.paidOn)}
              {d.paidBy && ` by ${d.paidBy}`} from {d.paidFrom || "another bank statement"}, and this payment names it again.
            </div>
          ))}
          <div className={HINT}>Paid twice? Ask the haulier for the money back. If the earlier note was a mistake, take it back on the invoice: this entry is then proposed for it.</div>
        </div>
      )}
      {haulier.notApproved.length > 0 && (
        <Alert
          type="error"
          showIcon
          message="Paid before it was approved"
          description={
            <div className="flex flex-col gap-1">
              {haulier.notApproved.map((d) => (
                <div key={d.id}>
                  {documentLink(d)} of {d.haulier}, {amountText(d.total, currency)}, is not approved in Trucking. Approve it there first, then confirm this payment.
                </div>
              ))}
            </div>
          }
        />
      )}
    </>
  );
}

export function HaulierPaymentForm({ statementId, entry, haulier }: { statementId: string; entry: BankStatementEntry; haulier: BankHaulierItem }) {
  const actions = useBankEntryActions();
  const toast = useToast();
  const [chosen, setChosen] = useState<string[]>(haulier.suggested);
  const [refused, setRefused] = useState<string[] | null>(null);
  const [why, setWhy] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [aside, setAside] = useState(false);
  const [asideReason, setAsideReason] = useState("");
  const ids = useId();
  const check = haulierCheck(entry.amount, haulier.candidates, chosen);
  const day = entry.bookingDate ?? entry.valueDate;
  const problem = !day ? "This entry has no booking day: note its payment on the haulier invoice by hand." : check.problem;
  const whyShort = !!refused && why.trim().length < MIN_REASON;

  // What fits is shown; the haulier's other documents only when asked for (or when nothing fits better than they do).
  const first = haulierShownFirst(haulier);
  const shown = showAll ? haulier.candidates : haulier.candidates.filter((d) => first.has(d.id) || chosen.includes(d.id));
  const hidden = haulier.candidates.length - shown.length;

  const toggle = (id: string) => {
    setChosen((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
    // Worked out again by the server for the new choice.
    setRefused(null);
  };
  const confirm = () => {
    if (problem || whyShort) return;
    actions.payHauliers
      .mutateAsync({ statementId, entry, items: check.items, ...(refused ? { reason: why.trim() } : {}) })
      .then(() => toast.success(`Noted as paid on ${check.items.length} haulier ${check.items.length === 1 ? "document" : "documents"}`))
      .catch((e: unknown) => {
        const reasons = payReasonsOf(e);
        // Not a failure: the page shows what stands against it and asks for the reason.
        if (reasons) setRefused(reasons);
        else toast.error(apiErrorMessage(e));
      });
  };
  const setEntryAside = () => {
    if (ignoreProblem(asideReason)) return;
    actions.ignore
      .mutateAsync({ statementId, entry, reason: asideReason.trim() })
      .then(() => toast.success("Entry set aside"))
      .catch((e: unknown) => toast.error(apiErrorMessage(e)));
  };

  return (
    <div className="flex flex-col gap-3">
      {shown.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH} aria-label="Choose" />
                <th className={TH}>Haulier invoice</th>
                <th className={TH}>Haulier</th>
                <th className={TH}>Due</th>
                <th className={`${TH} !text-right`}>With VAT</th>
                <th className={TH}>Why proposed</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id}>
                  <td className={`${TD} w-[1%]`}>
                    <Checkbox checked={chosen.includes(d.id)} onChange={() => toggle(d.id)} aria-label={`This payment pays ${d.number}`} />
                  </td>
                  <td className={TD}>
                    {documentLink(d)}
                    {d.creditNote && <span className="ml-2 text-slate-500">credit note</span>}
                  </td>
                  <td className={TD}>
                    <span className="block max-w-[220px] truncate" title={d.haulier}>
                      {d.haulier}
                    </span>
                  </td>
                  <td className={`${TD} tabular-nums whitespace-nowrap`}>{formatDate(d.dueDate) || "—"}</td>
                  <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{documentAmount(d)}</td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1">
                      {d.reasons.map((r) => (
                        <Pill key={r} tone="slate">
                          {r}
                        </Pill>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hidden > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className={`self-start bg-transparent border-0 p-0 cursor-pointer text-[13px] ${LINK}`}>
          Show {hidden} other unpaid {hidden === 1 ? "document" : "documents"} of the haulier
        </button>
      )}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-3">
        {haulier.candidates.length > 0 && (
          <>
            <div className="text-[13px] text-slate-700 tabular-nums">
              Chosen <strong>{amountText(check.total, entry.currency)}</strong> of the payment&apos;s {amountText(entry.amount, entry.currency)}
              {check.items.length > 0 && check.off !== 0 && (
                <span className="text-amber-700">
                  {" "}
                  · {amountText(Math.abs(check.off), entry.currency)} {check.off < 0 ? "less" : "more"} was paid than the invoices come to
                </span>
              )}
            </div>
            <FieldProblem id={`${ids}-problem`} tone="error" text={problem} className="!text-[13px]" />
            {day && <div className={HINT}>Noted in Trucking as paid on {formatDate(day)}, the day the bank booked it. Each invoice chosen is then paid in full.</div>}
          </>
        )}
        {refused && (
          <Alert
            type="error"
            showIcon
            message="Check this before it is noted"
            description={
              <div className="flex flex-col gap-2">
                <ul className="m-0 pl-5">
                  {refused.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <span>The money went already: note it with the reason, which the invoice&apos;s history keeps.</span>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                  aria-label="Why it is noted all the same"
                  placeholder="Why it is noted all the same (required)"
                  className={`${TEXTAREA} w-full resize-y`}
                />
              </div>
            }
          />
        )}
        {aside ? (
          <div className="flex flex-col gap-2">
            <label className="block">
              <span className={`block ${LABEL_TEXT} mb-1`}>Why is it set aside?</span>
              <textarea
                rows={2}
                maxLength={1000}
                value={asideReason}
                autoFocus
                onChange={(e) => setAsideReason(e.target.value)}
                aria-label="Why is it set aside?"
                placeholder="Not a haulier's invoice, a deposit, paid for something else…"
                className={`${TEXTAREA} w-full resize-y`}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={actions.pending || !!ignoreProblem(asideReason)} onClick={setEntryAside} className={BTN_PRIMARY}>
                Set aside
              </button>
              <button type="button" onClick={() => setAside(false)} className={BTN}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {haulier.candidates.length > 0 && (
              <button type="button" disabled={actions.pending || !!problem || whyShort} onClick={confirm} aria-describedby={problem ? `${ids}-problem` : undefined} className={BTN_PRIMARY}>
                <CheckOutlined />
                {actions.payHauliers.isPending ? "Noting…" : refused ? "Note the payment anyway" : "Confirm as paid"}
              </button>
            )}
            <button type="button" disabled={actions.pending} onClick={() => setAside(true)} className={BTN}>
              Set aside…
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
