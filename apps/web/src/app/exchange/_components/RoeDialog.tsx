"use client";

import { useRef, useState } from "react";
import { Alert, App, DatePicker, Input, Modal } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import dayjs from "dayjs";
import { apiErrorMessage } from "@/lib/api";
import { useSetRoe } from "@/hooks/useFx";
import { useToast } from "@/lib/toast";
import { LABEL_TEXT } from "@/styles/ui";
import { fmtPct, fmtQuoted, ROE_MAX, ROE_MIN, roePctError, type FxOverview } from "./fxShared";

interface Props {
  current: number;
  rates: FxOverview["rates"];
  today: string;
  onClose: () => void;
}

export function RoeDialog({ current, rates, today, onClose }: Props) {
  const toast = useToast();
  const { modal } = App.useApp();
  const setRoe = useSetRoe();
  // One back-dated confirm at a time, however often Save is clicked.
  const confirming = useRef(false);
  // Set at once: a second click comes before the save shows as pending.
  const saving = useRef(false);
  const [pct, setPct] = useState<number | null>(current);
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const backdated = effectiveFrom < today;

  const pctError = roePctError(pct);

  const save = () => {
    if (pct == null || saving.current) return;
    saving.current = true;
    setRoe.mutate(
      { pct, effectiveFrom, note: note.trim() },
      {
        onSuccess: () => {
          toast.success("ROE % saved");
          onClose();
        },
        onError: (e: unknown) => setError(`Could not save: ${apiErrorMessage(e)}`),
        onSettled: () => {
          saving.current = false;
        },
      },
    );
  };

  const handleSubmit = () => {
    if (confirming.current || saving.current) return;
    setError("");
    if (pctError) return setError(pctError);
    if (!note.trim()) return setError("Add a note saying why the % changes.");
    if (backdated) {
      confirming.current = true;
      modal.confirm({
        title: "Back-dated change",
        content: `The new % will count from ${dayjs(effectiveFrom).format("DD.MM.YYYY")}, a date in the past. Quotes and invoices already made keep their rates.`,
        okText: "Save anyway",
        onOk: save,
        afterClose: () => {
          confirming.current = false;
        },
      });
      return;
    }
    save();
  };

  return (
    <Modal
      open
      title="Change the company ROE %"
      okText="Save"
      onOk={handleSubmit}
      onCancel={onClose}
      confirmLoading={setRoe.isPending}
      destroyOnHidden
    >
      <div className="flex flex-col gap-4 pt-2">
        <Alert
          type="info"
          showIcon
          message="Applies to new quotes and draft lines priced in another currency. Sent quotes, issued invoices and closed jobs keep their rates. Profit, VAT and reports always use the pure ČNB rate."
        />
        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>ROE %</span>
            <DecimalInput
              value={pct}
              onChange={(v) => setPct(v)}
              min={ROE_MIN}
              max={ROE_MAX}
              keepOutOfRange
              status={pctError ? "error" : undefined}
              step={0.5}
              precision={3}
              suffix="%"
              className="!w-full"
            />
            {pctError && error !== pctError && <span className="text-[12px] text-red-600">{pctError}</span>}
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Effective from</span>
            <DatePicker
              value={dayjs(effectiveFrom)}
              onChange={(d) => d && setEffectiveFrom(d.format("YYYY-MM-DD"))}
              format="DD.MM.YYYY"
              allowClear={false}
              className="!w-full"
            />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className={LABEL_TEXT}>Note (why it changes)</span>
          <Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder="e.g. USD volatility, agreed with finance" />
        </label>
        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[13px]">
          <div className={`${LABEL_TEXT} mb-1`}>Preview{pct == null || pctError ? "" : ` at ${fmtPct(pct)}`}</div>
          {rates.map((r) => (
            <div key={r.currency} className="flex justify-between tabular-nums">
              <span>{r.currency}</span>
              <span>
                ČNB {fmtQuoted(r.rate, r.amount)} → pricing {fmtQuoted(r.rate == null || pct == null || pctError ? null : (r.rate * pct) / 100, r.amount)}
              </span>
            </div>
          ))}
        </div>
        {backdated && <div className="text-[13px] text-warn">This date is in the past — you will be asked to confirm.</div>}
        {error && <div className="text-[13px] text-red-600">{error}</div>}
      </div>
    </Modal>
  );
}
