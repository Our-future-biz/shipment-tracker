"use client";

import { useState } from "react";
import type { Dayjs } from "dayjs";
import { DatePicker, Input, Modal, Select } from "antd";
import type { PromiseMoveRequest } from "@/hooks/useTruckingConsignments";
import { businessToday } from "@/lib/date";
import { PROMISE_CAUSE_HINT, PROMISE_CAUSE_OPTIONS, dayNotPast, type PromiseCause } from "../../_lib/promise";
import { TruckingField } from "../../_components/TruckingField";

interface PromiseMoveModalProps {
  consignmentRef: string;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onSave: (req: PromiseMoveRequest) => Promise<unknown>;
}

// Moves the promised day of LTL goods once the gate-in made it final: the first promise is kept, the customer is to be told.
export const PromiseMoveModal = ({ consignmentRef, onClose, onSave }: PromiseMoveModalProps) => {
  const [date, setDate] = useState<Dayjs | null>(null);
  const [reason, setReason] = useState("");
  const [cause, setCause] = useState<PromiseCause | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const ready = !!date && reason.trim().length >= 3;

  const handleOk = async () => {
    if (!date) return;
    setBusy(true);
    try {
      await onSave({ date: date.format("YYYY-MM-DD"), reason: reason.trim(), ...(cause ? { cause } : {}) });
      onClose();
    } catch {
      // Reported by the caller; what was typed stays for another try.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Move the promised day of ${consignmentRef}`} okText="Move the day" okButtonProps={{ disabled: !ready }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <div className="text-[13px] text-slate-600">The first promise is kept and on-time is measured against it. Needs attention then asks to tell the customer.</div>
        <TruckingField label="New promised day">
          <DatePicker aria-label="New promised day" format="DD.MM.YYYY" value={date} disabledDate={(d) => !dayNotPast(d.format("YYYY-MM-DD"), businessToday())} onChange={setDate} className="w-full" />
        </TruckingField>
        <TruckingField label="Why it moves">
          <Input aria-label="Why the promised day moves" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </TruckingField>
        <TruckingField label="Who asked for the move">
          <Select aria-label="Who asked for the move" allowClear placeholder="Choose — left empty it counts as ours" value={cause} options={PROMISE_CAUSE_OPTIONS} onChange={(v) => setCause(v)} />
        </TruckingField>
        {cause && <span className="text-[12px] text-slate-600">{PROMISE_CAUSE_HINT[cause]}</span>}
      </div>
    </Modal>
  );
};
