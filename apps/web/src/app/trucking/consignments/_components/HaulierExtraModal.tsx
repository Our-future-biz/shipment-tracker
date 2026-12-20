"use client";

import { useState } from "react";
import { Input, Modal } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import type { DeliveryException } from "@/hooks/useTruckingControl";
import { extraChangeProblem, secondManagerNote } from "../../_lib/exceptions";
import { formatMoney } from "../../_lib/tariffs";
import { TruckingField } from "../../_components/TruckingField";

interface HaulierExtraModalProps {
  exception: DeliveryException;
  /** Above how many CZK a raise waits for a second manager; null when the reader's is booked at once */
  secondManagerAboveCzk: number | null;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onSave: (amount: number | null, reason: string) => Promise<unknown>;
}

// The extra a decided exception pays the haulier, put right or taken back (Test Council S11-06): an
// amount typed wrong used to stay on the trip's price and the job's expected cost until the haulier's
// invoice came. A manager's, with a reason, while that invoice is not approved.
export const HaulierExtraModal = ({ exception, secondManagerAboveCzk, onClose, onSave }: HaulierExtraModalProps) => {
  const extra = exception.haulierExtra!;
  const [amount, setAmount] = useState<number | null>(extra.amount);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = extraChangeProblem(extra.amount, amount, reason, !!exception.proposal);
  const second = amount !== null && amount > extra.amount ? secondManagerNote([{ amount, currency: extra.currency }], secondManagerAboveCzk) : null;
  const takesBack = !amount;

  const handleOk = async () => {
    if (problem) return;
    setBusy(true);
    try {
      await onSave(takesBack ? null : amount, reason.trim());
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title="Change the haulier's extra" okText={takesBack ? "Take the extra back" : "Save the extra"} okButtonProps={{ disabled: !!problem }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <p className="mt-0 text-[13px] text-slate-600">
        The haulier is paid {formatMoney(extra.amount, extra.currency)} extra on this exception. The trip&apos;s price, the job&apos;s buying estimate and what the haulier&apos;s invoice
        is matched against follow the change. Not possible once the trip&apos;s haulier invoice is approved.
      </p>
      <div className="flex flex-col gap-3">
        <TruckingField label={`The extra should be (${extra.currency}; 0 takes it back)`}>
          <DecimalInput aria-label="Haulier extra" min={0} value={amount} onChange={(v) => setAmount(v ?? null)} className="w-full" />
        </TruckingField>
        {exception.proposal && <p className="m-0 text-[13px] text-amber-700">A change waits for a second manager: {exception.proposal.text}. Saving here replaces it; {formatMoney(extra.amount, extra.currency)} takes it back.</p>}
        {second && <p className="m-0 text-[13px] text-amber-700">{second}</p>}
        <Input.TextArea aria-label="Reason" placeholder="Reason (required)" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        {problem && (amount !== extra.amount || reason) && <div className="text-[12px] text-red-600">{problem}</div>}
      </div>
    </Modal>
  );
};
