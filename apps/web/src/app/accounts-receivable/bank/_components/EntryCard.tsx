"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { Checkbox, Input, Select, Tooltip } from "antd";
import { CheckOutlined, CloseOutlined, PlusOutlined } from "@ant-design/icons";
import { Pill } from "@/components/Pill";
import { useBankEntryActions, type BankEntryCandidate, type BankStatementEntry } from "@/hooks/useReceivableTools";
import { arInvoiceHref } from "@/lib/accountsReceivable";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime, formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { BTN, BTN_PRIMARY, CARD, EMPTY, HINT, ICON_BTN_DANGER, LABEL_TEXT, LINK, REF, TD, TH } from "@/styles/ui";
import { amountText } from "../../_lib/receivables";
import { HaulierFacts, HaulierPaymentForm } from "./HaulierPayment";
import { FieldProblem } from "../../_components/ReceivableActions";
import {
  addAllocation,
  checkAllocations,
  entryStatusLabel,
  entryStatusTone,
  freeAmount,
  isHaulierOpen,
  isHaulierTwice,
  isOpenEntry,
  isOverpaid,
  isReturnOpen,
  notedAlreadyOf,
  notedAlreadyReason,
  prefillAllocations,
  withFreshFacts,
  type AllocationRow,
  type InvoiceChoice,
  type NotedPayment,
} from "../_lib/bank";
import { SetAside } from "./SetAside";

// One entry of a bank statement: what the bank says about it, and what was decided. Money in still to decide shows
// the invoices it may pay; a manager puts it on them (the best one is filled in, never confirmed by itself) and
// confirms, or sets it aside with a reason. Money out is greyed: it is never a customer's payment - unless it paid
// haulier invoices (HaulierPayment).

const choiceOf = (c: BankEntryCandidate): InvoiceChoice => ({ invoiceId: c.invoiceId, number: c.number, customer: c.customer, currency: c.currency, leftToPay: c.leftToPay, version: c.version });

const invoiceLink = (invoiceId: string, number: string) => (
  <Link href={arInvoiceHref(invoiceId)} className={`${REF} ${LINK} whitespace-nowrap`}>
    {number || "Invoice"}
  </Link>
);

function Facts({ entry }: { entry: BankStatementEntry }) {
  const symbols = [
    entry.variableSymbol && `VS ${entry.variableSymbol}`,
    entry.constantSymbol && `KS ${entry.constantSymbol}`,
    entry.specificSymbol && `SS ${entry.specificSymbol}`,
    entry.bankReference && `Bank reference ${entry.bankReference}`,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-start gap-x-8 gap-y-2">
      <div className="min-w-[150px]">
        <div className={`text-[16px] font-bold tabular-nums ${entry.credit ? "text-slate-900" : "text-slate-500"}`}>
          {entry.credit ? "" : "−"}
          {amountText(entry.amount, entry.currency)}
        </div>
        <div className="text-[12px] text-slate-500 tabular-nums">
          Booked {formatDate(entry.bookingDate) || "—"}
          {entry.valueDate && entry.valueDate !== entry.bookingDate ? ` · value ${formatDate(entry.valueDate)}` : ""}
        </div>
      </div>
      <div className="min-w-[180px] max-w-[280px]">
        <div className={LABEL_TEXT}>{entry.credit ? "Payer" : "Paid to"}</div>
        <div className="text-[13px] text-slate-700 truncate" title={entry.counterpartyName}>
          {entry.counterpartyName || <span className={EMPTY}>—</span>}
        </div>
        {entry.counterpartyAccount && <div className={`text-[12px] text-slate-500 ${REF} truncate`}>{entry.counterpartyAccount}</div>}
      </div>
      <div className="min-w-[200px] flex-1">
        <div className={LABEL_TEXT}>Message</div>
        <div className="text-[13px] text-slate-700 break-words">{entry.message || <span className={EMPTY}>—</span>}</div>
        {(symbols.length > 0 || entry.endToEndId) && (
          <div className={`text-[12px] text-slate-500 [overflow-wrap:anywhere] ${REF}`}>
            {symbols.join(" · ")}
            {entry.endToEndId ? `${symbols.length ? " · " : ""}End-to-end ${entry.endToEndId}` : ""}
          </div>
        )}
      </div>
      <div className="ml-auto">
        <Pill tone={entryStatusTone(entry)}>{entryStatusLabel(entry)}</Pill>
      </div>
    </div>
  );
}

/** The payments an entry became, each linked to its invoice. */
function Allocations({ entry }: { entry: BankStatementEntry }) {
  return entry.allocations.map((a) => (
    <div key={a.paymentId} className="flex flex-wrap gap-2 items-center">
      {invoiceLink(a.invoiceId, a.number)}
      <span className={`tabular-nums ${a.takenBack ? "line-through text-slate-400" : ""}`}>{amountText(a.amount, entry.currency)}</span>
      {a.refunded > 0 && <span className="text-slate-500">{amountText(a.refunded, entry.currency)} of it went back to the customer</span>}
      {a.takenBack && <span className="text-slate-500">taken back on the invoice</span>}
    </div>
  ));
}

/** What was decided: who and when, and the payments it became (linked to their invoices). */
function Decision({ entry }: { entry: BankStatementEntry }) {
  const when = entry.decidedAt ? businessDateTime(entry.decidedAt) : "";
  if (entry.status === "confirmed") {
    return (
      <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1">
        <div>
          Confirmed as paid by {entry.decidedBy || "a manager"}
          {when && ` on ${when}`}
        </div>
        <Allocations entry={entry} />
        {entry.unallocated > 0 && (
          <div className="text-amber-700">{amountText(entry.unallocated, entry.currency)} of the payment is on no invoice (an overpayment, or money for something else).</div>
        )}
      </div>
    );
  }
  if (entry.status === "ignored") {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1">
        <div className="[overflow-wrap:anywhere]">
          Set aside by {entry.decidedBy || "a manager"}
          {when && ` on ${when}`}
          {entry.decisionReason && `: “${entry.decisionReason}”`}
        </div>
        {entry.allocations.some((a) => !a.takenBack) && (
          <>
            <div>Only the rest of it was set aside. Still noted as paid from this entry:</div>
            <Allocations entry={entry} />
          </>
        )}
      </div>
    );
  }
  return null;
}

function CandidatesTable({ entry, chosen, onAdd }: { entry: BankStatementEntry; chosen?: ReadonlySet<string>; onAdd?: (c: BankEntryCandidate) => void }) {
  if (!entry.candidates.length) {
    return <div className={HINT}>No owed invoice in {entry.currency} names this payment&apos;s variable symbol or carries its invoice number in the message.</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {onAdd && <th className={TH} aria-label="Choose" />}
            <th className={TH}>Invoice</th>
            <th className={TH}>Customer</th>
            <th className={TH}>Job</th>
            <th className={TH}>Due</th>
            <th className={`${TH} !text-right`}>Left to pay</th>
            <th className={TH}>Why proposed</th>
            <th className={`${TH} !text-right`}>Score</th>
          </tr>
        </thead>
        <tbody>
          {entry.candidates.map((c) => {
            const taken = !!chosen?.has(c.invoiceId);
            return (
              <tr key={c.invoiceId}>
                {onAdd && (
                  <td className={`${TD} w-[1%]`}>
                    <button type="button" disabled={taken} onClick={() => onAdd(c)} className={`${BTN} !h-7 !px-2 !text-[12px]`}>
                      {taken ? <CheckOutlined /> : <PlusOutlined />}
                      {taken ? "Chosen" : "Choose"}
                    </button>
                  </td>
                )}
                <td className={TD}>{invoiceLink(c.invoiceId, c.number)}</td>
                <td className={TD}>
                  <span className="block max-w-[220px] truncate" title={c.customer}>
                    {c.customer || "—"}
                  </span>
                </td>
                <td className={`${TD} ${REF}`}>{c.jobNumber || "—"}</td>
                <td className={`${TD} tabular-nums whitespace-nowrap`}>{formatDate(c.dueDate) || "—"}</td>
                <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{amountText(c.leftToPay, c.currency)}</td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1">
                    {c.reasons.map((r) => (
                      <Pill key={r} tone="slate">
                        {r}
                      </Pill>
                    ))}
                  </div>
                </td>
                <td className={`${TD} text-right tabular-nums`}>{c.score}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const AMBER_BOX = "rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1";

/** The payment seems to be noted already (by hand, or from the same entry listed twice): said before it is counted twice. */
function NotedAlready({ noted }: { noted: readonly NotedPayment[] }) {
  return (
    <>
      <div className="font-medium">This payment seems to be noted already. Confirming it too would count the money twice.</div>
      {noted.map((n, i) => (
        <div key={`${n.invoiceId}:${i}`} className="flex flex-wrap gap-x-2 items-center">
          {invoiceLink(n.invoiceId, n.number)}
          <span className="tabular-nums">{amountText(n.amount, n.currency)}</span>
          <span className="text-slate-500">
            paid on {formatDate(n.paidOn) || "—"}
            {n.from === "hand" ? ", noted by hand" : ", from the same entry listed again on this statement"}
            {n.by && ` by ${n.by}`}
          </span>
        </div>
      ))}
    </>
  );
}

/** An owed invoice is named, but the bank booked the payment before it could be paid: it can't be put on it here. */
function TooEarly({ entry }: { entry: BankStatementEntry }) {
  return (
    <div className={AMBER_BOX}>
      {(entry.bookedTooEarly ?? []).map((b) => (
        <div key={b.invoiceId}>
          {invoiceLink(b.invoiceId, b.number)} is named, but the bank booked this on {formatDate(entry.bookingDate ?? entry.valueDate)}, before that invoice could be paid (
          {formatDate(b.payableFrom)}). Note the payment on the invoice by hand from that day on, then set this entry aside.
        </div>
      ))}
    </div>
  );
}

/** A customer's payment that came back: the payment it may be is taken back on its invoice, as reversed. */
function Returned({ entry }: { entry: BankStatementEntry }) {
  const back = entry.returned;
  if (!back) return null;
  return (
    <div className={back.done ? "rounded-lg border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1" : AMBER_BOX}>
      <div>
        {back.done
          ? "The bank sent a customer's payment back, and it was taken back on its invoice."
          : back.payments.length
            ? "The bank sent a customer's payment back. Open the invoice it had paid and take that payment back as reversed, on this day: until then the invoice counts as paid."
            : "The bank sent a payment back, and no payment of this amount is noted on an invoice. If a customer's payment came back, take it back on its invoice; then set this entry aside."}
      </div>
      {back.payments.map((p, i) => (
        <div key={`${p.invoiceId}:${i}`} className="flex flex-wrap gap-x-2 items-center">
          {invoiceLink(p.invoiceId, p.number)}
          <span className="tabular-nums">{amountText(p.amount, entry.currency)}</span>
          <span className="text-slate-500">
            paid on {formatDate(p.paidOn)}
            {p.takenBack && ", taken back as reversed"}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The manager's decision on an open entry: the invoices it pays and their amounts, or set aside with a reason. */
function DecideForm({
  statementId,
  entry,
  owed,
  owedLoading,
  today,
}: {
  statementId: string;
  entry: BankStatementEntry;
  owed: readonly InvoiceChoice[];
  owedLoading: boolean;
  today: string;
}) {
  const actions = useBankEntryActions();
  const toast = useToast();
  // The rest of a confirmed payment: the invoices proposed when it was read are of no use any more.
  const forRest = entry.status === "confirmed";
  const candidates = useMemo(() => (forRest ? [] : entry.candidates), [forRest, entry.candidates]);
  // The best candidate filled in with min(what is free on the payment, its left to pay): a proposal the manager confirms or changes, never confirmed by itself.
  const [rows, setRows] = useState<AllocationRow[]>(() => prefillAllocations(entry, candidates.map(choiceOf)));
  // A reopened entry is decided again only for the part still free; the rest stays on the invoices it was put on.
  const free = freeAmount(entry);
  const [aside, setAside] = useState(false);
  // The payments noted already: known when the statement was read, or named by the server's refusal of the confirm.
  const [refusedFor, setRefusedFor] = useState<NotedPayment[] | null>(null);
  // An older server sends neither notedAlready nor bookedTooEarly (web deployed first).
  const noted = refusedFor ?? entry.notedAlready ?? [];
  const [another, setAnother] = useState(false);

  // Each chosen invoice as it is now: the candidates read with the statement, else the owed invoices.
  const fresh = useMemo(() => {
    const m = new Map<string, InvoiceChoice>();
    for (const o of owed) m.set(o.invoiceId, o);
    for (const c of candidates) m.set(c.invoiceId, { ...choiceOf(c), payableFrom: m.get(c.invoiceId)?.payableFrom });
    return m;
  }, [owed, candidates]);
  const current = withFreshFacts(rows, fresh);
  const paidOn = entry.bookingDate ?? entry.valueDate;
  const check = checkAllocations({ ...entry, day: paidOn, today }, current);
  const chosen = new Set(rows.map((r) => r.invoiceId));
  const others = owed.filter((o) => o.currency === entry.currency && !chosen.has(o.invoiceId));
  // The form's problems, linked to their fields and the buttons they hold back, in polite live regions.
  const ids = useId();
  const problemId = `${ids}-problem`;
  // Why Confirm is disabled, as text beside it: the entry's missing day, else the allocation's problem.
  const confirmProblem = !paidOn ? "This entry has no booking day: note its payment on the invoice by hand." : check.problem || (noted.length && !another ? "Say that this is another payment, or set the entry aside" : "");

  const add = (choice: InvoiceChoice) => setRows((now) => addAllocation(now, entry, choice));
  const setAmount = (invoiceId: string, amountText: string) => setRows((now) => now.map((r) => (r.invoiceId === invoiceId ? { ...r, amountText } : r)));
  const remove = (invoiceId: string) => setRows((now) => now.filter((r) => r.invoiceId !== invoiceId));

  const confirm = () => {
    if (confirmProblem) return;
    const n = check.items.length;
    actions.confirm
      .mutateAsync({ statementId, entry, items: check.items, anotherPayment: noted.length > 0 && another })
      .then(() => toast.success(`Noted ${amountText(check.total, entry.currency)} paid on ${n} ${n === 1 ? "invoice" : "invoices"}`))
      .catch((e: unknown) => {
        // Asked, not failed: the page shows the payment noted already and what to do.
        const found = notedAlreadyOf(e);
        if (!found) return toast.error(apiErrorMessage(e));
        setAnother(false);
        setRefusedFor(found);
      });
  };
  const asideAsNoted = () =>
    actions.ignore
      .mutateAsync({ statementId, entry, reason: notedAlreadyReason(noted) })
      .then(() => toast.success("Entry set aside"))
      .catch((e: unknown) => toast.error(apiErrorMessage(e)));

  return (
    <div className="flex flex-col gap-3">
      {noted.length > 0 && (
        <div className={AMBER_BOX} role="status">
          <NotedAlready noted={noted} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-1">
            <button type="button" disabled={actions.pending} onClick={() => void asideAsNoted()} className={BTN}>
              Set aside: noted already
            </button>
            <Checkbox checked={another} onChange={(e) => setAnother(e.target.checked)}>
              This is another payment: note it too
            </Checkbox>
          </div>
        </div>
      )}
      {!forRest && (entry.bookedTooEarly?.length ? <TooEarly entry={entry} /> : <CandidatesTable entry={entry} chosen={chosen} onAdd={(c) => add(choiceOf(c))} />)}

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className={LABEL_TEXT}>{forRest ? "The rest pays" : "This payment pays"}</span>
          <Select<string>
            showSearch
            value={null}
            placeholder={owedLoading ? "Loading the invoices owed…" : `Another invoice in ${entry.currency}…`}
            aria-label="Another invoice"
            loading={owedLoading}
            optionFilterProp="label"
            popupMatchSelectWidth={420}
            className="!w-80"
            options={others.map((o) => ({ value: o.invoiceId, label: `${o.number} · ${o.customer} · ${amountText(o.leftToPay, o.currency)} left` }))}
            onChange={(id) => {
              const o = others.find((x) => x.invoiceId === id);
              if (o) add(o);
            }}
            notFoundContent={owedLoading ? "Loading…" : `No other invoice owed in ${entry.currency}`}
          />
        </div>
        {current.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Invoice</th>
                  <th className={TH}>Customer</th>
                  <th className={`${TH} !text-right`}>Left to pay</th>
                  <th className={`${TH} !text-right`}>Amount paid</th>
                  <th className={TH} aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {current.map((r) => (
                  <tr key={r.invoiceId}>
                    <td className={TD}>{invoiceLink(r.invoiceId, r.number)}</td>
                    <td className={TD}>
                      <span className="block max-w-[260px] truncate" title={r.customer}>
                        {r.customer || "—"}
                      </span>
                    </td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{amountText(r.leftToPay, r.currency)}</td>
                    <td className={`${TD} text-right`}>
                      <Input
                        value={r.amountText}
                        onChange={(e) => setAmount(r.invoiceId, e.target.value)}
                        inputMode="decimal"
                        aria-label={`Amount paid on ${r.number}`}
                        aria-describedby={confirmProblem ? problemId : undefined}
                        suffix={<span className="text-slate-400">{r.currency}</span>}
                        className="!w-40 text-right tabular-nums"
                      />
                    </td>
                    <td className={`${TD} w-[1%]`}>
                      <Tooltip title="Take this invoice out">
                        <button type="button" aria-label={`Take ${r.number} out`} onClick={() => remove(r.invoiceId)} className={ICON_BTN_DANGER}>
                          <CloseOutlined />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="text-[13px] text-slate-700 tabular-nums">
          Together <strong>{amountText(check.total, entry.currency)}</strong> of the payment&apos;s {amountText(free, entry.currency)}
          {(entry.reopened || forRest) && " still free"}
          {check.rest > 0 && current.length > 0 && <span className="text-amber-700"> · {amountText(check.rest, entry.currency)} on no invoice (an overpayment, or money for something else)</span>}
        </div>
        <FieldProblem id={problemId} tone="error" text={confirmProblem} className="!text-[13px]" />
        {paidOn && <div className={HINT}>Noted as paid on {formatDate(paidOn)}, the day the bank booked it, with the bank&apos;s reference of this entry{entry.bankReference ? "" : " (it gave none)"}.</div>}

        <div className="flex flex-wrap gap-2">
          {!aside && (
            <button type="button" disabled={actions.pending || !!confirmProblem} onClick={confirm} aria-describedby={confirmProblem ? problemId : undefined} className={BTN_PRIMARY}>
              <CheckOutlined />
              {actions.confirm.isPending
                ? "Confirming…"
                : `Confirm as paid${check.items.length ? ` (${amountText(check.total, entry.currency)} on ${check.items.length} ${check.items.length === 1 ? "invoice" : "invoices"})` : ""}`}
            </button>
          )}
          <SetAside
            statementId={statementId}
            entry={entry}
            label={forRest ? "Set the rest aside…" : undefined}
            disabled={actions.pending}
            onOpenChange={setAside}
            placeholder={forRest ? "An overpayment refunded to the customer, money for something else…" : "Not a customer's payment, noted by hand already, a refund to us…"}
          />
        </div>
      </div>
    </div>
  );
}

export function EntryCard({
  statementId,
  entry,
  canAct,
  owed,
  owedLoading,
  onOpenStatement,
  today,
}: {
  statementId: string;
  entry: BankStatementEntry;
  canAct: boolean;
  owed: readonly InvoiceChoice[];
  owedLoading: boolean;
  onOpenStatement: (id: string) => void;
  today: string;
}) {
  const actions = useBankEntryActions();
  const toast = useToast();
  // The rest of an overpaid entry: its form is opened when asked for.
  const [resting, setResting] = useState(false);
  const reopen = () =>
    actions.reopen
      .mutateAsync({ statementId, entry })
      .then(() => toast.success("The entry is no longer set aside"))
      .catch((e: unknown) => toast.error(apiErrorMessage(e)));
  const haulier = entry.haulier && entry.haulier.state !== "none" ? entry.haulier : null;
  const out = (!entry.credit || entry.status === "not_incoming") && !haulier && !entry.returned;
  const haulierOpen = isHaulierOpen(entry);
  const twice = isHaulierTwice(entry);
  const returnOpen = isReturnOpen(entry);
  const open = isOpenEntry(entry);
  const elsewhere = entry.firstReadIn;
  return (
    <div className={`${CARD} px-4 py-3 flex flex-col gap-3 ${out ? "!bg-slate-50 opacity-70" : ""}`}>
      <Facts entry={entry} />
      {elsewhere && (
        <div className={HINT}>
          Also in{" "}
          <button type="button" onClick={() => onOpenStatement(elsewhere.statementId)} className={`bg-transparent border-0 p-0 cursor-pointer ${LINK}`}>
            {elsewhere.fileName || "another statement"}
          </button>
          , read first: {open || haulierOpen || twice || returnOpen ? "decide it there." : haulier || entry.credit ? "it was decided there." : "it is kept there."}
        </div>
      )}
      {entry.repeated && (
        <div className={HINT}>The statement lists this entry more than once under the same bank reference: check in the bank that it is really two payments before you confirm both.</div>
      )}
      <Decision entry={entry} />
      {entry.status === "ignored" && !elsewhere && canAct && (
        <button type="button" disabled={actions.pending} onClick={() => void reopen()} className={`${BTN} self-start`}>
          Undo set aside
        </button>
      )}
      {isOverpaid(entry) &&
        !elsewhere &&
        canAct &&
        (resting ? (
          <DecideForm key={entry.version} statementId={statementId} entry={entry} owed={owed} owedLoading={owedLoading} today={today} />
        ) : (
          <button type="button" onClick={() => setResting(true)} className={`${BTN} self-start`}>
            Decide the rest…
          </button>
        ))}
      <Returned entry={entry} />
      {haulier && <HaulierFacts haulier={haulier} currency={entry.currency} />}
      {haulier && haulierOpen && !elsewhere && canAct && <HaulierPaymentForm key={haulier.candidates.map((c) => `${c.id}:${c.version}`).join()} statementId={statementId} entry={entry} haulier={haulier} today={today} />}
      {(twice || returnOpen) && !elsewhere && canAct && (
        <SetAside statementId={statementId} entry={entry} placeholder={twice ? "The haulier sends the money back, paid for something else…" : "Our own refund, the payment was never noted…"} />
      )}
      {entry.reopened && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[13px] text-slate-700 flex flex-col gap-1">
          <div>
            Open again: a payment noted from this entry was taken back on its invoice, so {amountText(entry.unallocated, entry.currency)} is free to
            confirm again or set aside.
          </div>
          <Allocations entry={entry} />
        </div>
      )}
      {open && !elsewhere && canAct && <DecideForm key={entry.version} statementId={statementId} entry={entry} owed={owed} owedLoading={owedLoading} today={today} />}
      {open && (elsewhere || !canAct) && <CandidatesTable entry={entry} />}
    </div>
  );
}
