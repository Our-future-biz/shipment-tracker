"use client";

import { useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { DatePicker, Input, Modal, Radio, Select } from "antd";
import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import type { DeliveryException, ExceptionNextStep } from "@/hooks/useTruckingControl";
import { NEXT_STEP_OPTIONS, nextStepHint, nextStepProblem, redeliveryMovesPromise, type NextStepKind } from "../../_lib/nextStep";
import { businessToday } from "@/lib/date";
import { PROMISE_CAUSE_HINT, PROMISE_CAUSE_OPTIONS, dayNotPast, type PromiseCause } from "../../_lib/promise";
import { TruckingField } from "../../_components/TruckingField";

interface NextStepModalProps {
  c: ConsignmentDetail;
  exception: DeliveryException;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onSave: (req: ExceptionNextStep) => Promise<unknown>;
}

// What happens to the goods after a failed delivery: one choice (Owl Council 4, step 8).
export const NextStepModal = ({ c, exception, onClose, onSave }: NextStepModalProps) => {
  const was = exception.nextStep;
  const [step, setStep] = useState<NextStepKind | null>(c.returned ? "RETURN" : (was?.step ?? null));
  // The company's calendar (Prague), not the browser's: a stored redelivery day already past there is not offered again.
  const today = businessToday();
  const [date, setDate] = useState<Dayjs | null>(was?.day && dayNotPast(was.day, today) ? dayjs(was.day) : null);
  const [note, setNote] = useState("");
  const [cause, setCause] = useState<PromiseCause | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const day = step === "REDELIVER" && date ? date.format("YYYY-MM-DD") : null;
  const moves = redeliveryMovesPromise(c, day);
  const problem = nextStepProblem(step, day, note);

  const handleOk = async () => {
    if (!step) return;
    setBusy(true);
    try {
      await onSave({ step, day, note: note.trim(), ...(moves && cause ? { cause } : {}) });
      onClose();
    } catch {
      // Reported by the caller; what was typed stays for another try.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`What next for ${c.ref}`} okText="Save" okButtonProps={{ disabled: !!problem }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <Radio.Group
          aria-label="What happens to the goods"
          className="flex flex-col gap-2"
          value={step}
          onChange={(e) => setStep(e.target.value as NextStepKind)}
          options={NEXT_STEP_OPTIONS.map((o) => ({ ...o, disabled: !!c.returned && o.value !== "RETURN" }))}
        />
        {c.returned && <div className="text-[12px] text-slate-600">The goods are on their way back to the sender. A manager undoes the return first to choose otherwise.</div>}
        {step && <div className="text-[12px] text-slate-600">{nextStepHint(step, c)}</div>}
        {step === "REDELIVER" && (
          <TruckingField label="Day of the redelivery">
            <DatePicker aria-label="Day of the redelivery" format="DD.MM.YYYY" value={date} disabledDate={(d) => !dayNotPast(d.format("YYYY-MM-DD"), today)} onChange={setDate} className="w-full" />
          </TruckingField>
        )}
        {moves && (
          <TruckingField label="Who asked for the new day">
            <Select aria-label="Who asked for the new day" allowClear placeholder="Choose — left empty it counts as ours" value={cause} options={PROMISE_CAUSE_OPTIONS.filter((o) => o.value !== "CORRECTION")} onChange={(v) => setCause(v)} />
            {cause && <span className="text-[12px] text-slate-600">{PROMISE_CAUSE_HINT[cause]}</span>}
          </TruckingField>
        )}
        {step && (
          <TruckingField label={step === "RETURN" ? "Why the goods go back" : "Note (optional)"}>
            <Input.TextArea aria-label={step === "RETURN" ? "Why the goods go back" : "Note"} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </TruckingField>
        )}
      </div>
    </Modal>
  );
};
