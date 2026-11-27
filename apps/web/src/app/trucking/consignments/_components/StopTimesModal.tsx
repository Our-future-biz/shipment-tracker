"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, DatePicker, Modal } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { HINT } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { stopTimesProblem, waitingText } from "../../_lib/stopTimes";

interface StopTimesModalProps {
  title: string;
  arrival: string | null;
  departure: string | null;
  freeMinutes: number;
  onClose: () => void;
  onSave: (times: { arrival: string | null; departure: string | null }) => Promise<unknown>;
}

const TimeInput = ({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) => (
  <DatePicker
    aria-label={label}
    showTime={{ format: "HH:mm" }}
    format="DD.MM.YYYY HH:mm"
    value={value ? dayjs(value) : null}
    onChange={(d) => onChange(d ? d.second(0).millisecond(0).toISOString() : null)}
    className="w-full"
  />
);

// When the truck arrived at a stop and left it, as the driver or the place told it (Owl Council 3, R8):
// the waiting over the free time follows, for a waiting-time exception and the haulier's extra.
export const StopTimesModal = ({ title, arrival: a0, departure: d0, freeMinutes, onClose, onSave }: StopTimesModalProps) => {
  const [arrival, setArrival] = useState<string | null>(a0);
  const [departure, setDeparture] = useState<string | null>(d0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = stopTimesProblem(arrival, departure);
  const waited = waitingText({ actualArrival: arrival, actualDeparture: departure }, freeMinutes);

  const handleOk = async () => {
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ arrival, departure });
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={title} okText="Save times" okButtonProps={{ disabled: !!problem }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <TruckingField label="Arrived">
            <TimeInput label="Arrived" value={arrival} onChange={setArrival} />
          </TruckingField>
          <TruckingField label="Left">
            <TimeInput label="Left" value={departure} onChange={setDeparture} />
          </TruckingField>
        </div>
        {waited && <p className="m-0 text-[13px] text-slate-700">{waited}</p>}
        <p className={`m-0 ${HINT}`}>Waiting over the free time is raised as a waiting-time exception: there the customer is charged and the haulier paid extra.</p>
        {problem && (arrival || departure) && <Alert type="info" showIcon message={problem} />}
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
};
