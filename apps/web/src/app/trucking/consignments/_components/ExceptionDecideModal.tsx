"use client";

import { useState } from "react";
import { Input, Modal, Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import type { DeliveryException, ExceptionCause, ExceptionCurrency, ExceptionDecide, ExceptionDecision } from "@/hooks/useTruckingControl";
import { CAUSE_LABELS, DECISION_LABELS, EXCEPTION_KIND_LABELS, claimAgainstState, decideManagerOnly, decisionChoices, decisionState, haulierExtraProblem, secondManagerNote } from "../../_lib/exceptions";
import { CURRENCIES } from "../../_lib/hauliers";
import { TruckingField } from "../../_components/TruckingField";
import { HINT } from "@/styles/ui";

const CAUSE_OPTIONS = (Object.keys(CAUSE_LABELS) as ExceptionCause[]).map((k) => ({ value: k, label: CAUSE_LABELS[k] }));
const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));

interface ExceptionDecideModalProps {
  exception: DeliveryException;
  manager: boolean;
  internal: boolean;
  jobNumber: string;
  /** The full truck's trip the haulier may be paid extra on (Owl Council 3, R8); null = not offered */
  extraTrip: { ref: string; haulierName: string; currency: string } | null;
  /** Above how many CZK a cost absorbed or an extra waits for a second manager; null when the reader's is booked at once */
  secondManagerAboveCzk: number | null;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onDecide: (req: ExceptionDecide) => Promise<unknown>;
}

// Decides who bears an exception. A manager may charge the customer, claim from the haulier or
// absorb a cost; anyone else may only absorb it at no cost. The reason is kept.
export const ExceptionDecideModal = ({ exception, manager, internal, jobNumber, extraTrip, secondManagerAboveCzk, onClose, onDecide }: ExceptionDecideModalProps) => {
  const choices = decisionChoices(manager);
  const [decision, setDecision] = useState<ExceptionDecision>(choices.includes(exception.decision as (typeof choices)[number]) ? exception.decision : choices[0]!);
  const [cause, setCause] = useState<ExceptionCause>(exception.cause);
  // The stored amount, for everyone: a user's 0 would wipe a tariff's charge (a cost to absorb is a manager's).
  const [amount, setAmount] = useState<number | null>(exception.amount);
  const [currency, setCurrency] = useState<ExceptionCurrency>(exception.currency);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [haulierExtra, setHaulierExtra] = useState<number | null>(null);
  const base = decisionState(decision, amount, manager, reason);
  const extraProblem = extraTrip ? haulierExtraProblem(decision, haulierExtra) : null;
  // Whom a claim would go against, as the server will file it (Test Council S9-01): carried on the exception, named before the manager saves.
  const against = decision === "CLAIM_HAULIER" ? claimAgainstState(exception.claimAgainst) : null;
  const withExtra = base.allowed && extraProblem ? { allowed: false, reason: extraProblem } : base;
  // A plain user on an exception with an amount: a manager's decision, said up front (the server refuses it otherwise).
  const managerOnly = decideManagerOnly(manager, exception.amount);
  const state = managerOnly ? { allowed: false, reason: managerOnly } : withExtra.allowed && against && !against.allowed ? { allowed: false, reason: against.text } : withExtra;

  const second = secondManagerNote([...(decision === "ABSORB" ? [{ amount, currency: currency ?? "CZK" }] : []), ...(extraTrip ? [{ amount: haulierExtra, currency: extraTrip.currency }] : [])], secondManagerAboveCzk);

  const effect: Record<ExceptionDecision, string> = {
    CHARGE_CUSTOMER: internal ? "The amount is added to this consignment's internal charge." : `A selling line is added to job ${jobNumber}.`,
    CLAIM_HAULIER:
      "A claim against the haulier, filed in the job's claims file. While it is open there, the haulier's invoice waits; accepted, it is taken off the invoice (or given back on the haulier's credit note); rejected or withdrawn, the full price is paid.",
    ABSORB: "We bear it; nothing is charged or claimed.",
    PENDING: "",
  };

  const handleOk = async () => {
    setBusy(true);
    try {
      await onDecide({ decision, cause, amount, currency, reason: reason.trim(), ...(extraTrip && haulierExtra ? { haulierExtra } : {}) });
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`Decide: ${EXCEPTION_KIND_LABELS[exception.kind]}`}
      okText="Save decision"
      okButtonProps={{ disabled: !state.allowed }}
      confirmLoading={busy}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        {managerOnly && <p className="m-0 text-[13px] font-medium text-red-600">{managerOnly}</p>}
        <div className="grid grid-cols-2 gap-3">
          <TruckingField label="Decision">
            <Select aria-label="Decision" value={decision} disabled={!!managerOnly} options={choices.map((d) => ({ value: d, label: DECISION_LABELS[d] }))} onChange={setDecision} />
          </TruckingField>
          <TruckingField label="Cause">
            <Select aria-label="Cause" value={cause} disabled={!!managerOnly} options={CAUSE_OPTIONS} onChange={setCause} />
          </TruckingField>
          <TruckingField group label="Amount">
            <div className="flex gap-2">
              <DecimalInput aria-label="Amount" min={0} value={amount} disabled={!manager} onChange={(v) => setAmount(v ?? null)} className="flex-1" />
              <Select aria-label="Currency" value={currency} options={CURRENCY_OPTIONS} disabled={!manager} onChange={setCurrency} className="w-[84px]" />
            </div>
          </TruckingField>
        </div>
        <p className="m-0 text-[13px] text-slate-600">{effect[decision]}</p>
        {against && <p className={`m-0 text-[13px] ${against.allowed ? "font-medium text-slate-900" : "text-red-600"}`}>{against.text}</p>}
        {/* What we pay the haulier on top of its price for it (Owl Council 3, R8): added to what its invoice is matched against. */}
        {extraTrip && (
          <TruckingField label={`Pay ${extraTrip.haulierName} extra (${extraTrip.currency}, optional)`} hint={`Added to trip ${extraTrip.ref}'s price and the job's buying row; the haulier's invoice is matched against it`}>
            <DecimalInput aria-label="Pay the haulier extra" min={0} disabled={!!managerOnly} value={haulierExtra} onChange={(v) => setHaulierExtra(v ?? null)} className="w-full" />
          </TruckingField>
        )}
        {second && <p className="m-0 text-[13px] text-amber-700">{second}</p>}
        <TruckingField label="Reason">
          <Input.TextArea aria-label="Reason" disabled={!!managerOnly} autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </TruckingField>
        {!manager && !managerOnly && <p className={`m-0 ${HINT}`}>Charging the customer, claiming from the haulier or absorbing a cost above 0 is a manager&apos;s decision.</p>}
        {!state.allowed && !managerOnly && reason.trim().length >= 3 && state.reason !== against?.text && <p className="m-0 text-[12px] text-red-600">{state.reason}</p>}
      </div>
    </Modal>
  );
};
