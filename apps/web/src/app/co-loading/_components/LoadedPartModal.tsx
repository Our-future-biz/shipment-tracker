"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { partMissing } from "../_lib/agentRecord";

interface LoadedPartModalProps {
  onClose: () => void;
  /** The one shipment, and all its colli; null while the dialog is closed. */
  shipment: { jobNumber: string; colli: number } | null;
  marking: boolean;
  onMark: (loadedColli: number) => Promise<void>;
}

// A shipment of which not all went in the box (Council Outlay 18, T6): it is Loaded, with "6 of 10 colli" beside it. A remark only.
export function LoadedPartModal({ onClose, shipment, marking, onMark }: LoadedPartModalProps) {
  const [loaded, setLoaded] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = shipment?.jobNumber;
  useEffect(() => {
    setLoaded(null);
    setError(null);
  }, [job]);
  const colli = shipment?.colli ?? 0;
  const save = async () => {
    const missing = partMissing(loaded, colli);
    if (missing) return setError(missing);
    try {
      await onMark(loaded!);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  return (
    <AppModal
      open={shipment !== null}
      onClose={marking ? () => undefined : onClose}
      title="Loaded in part"
      subtitle={`${job ?? ""} has ${colli.toLocaleString("en-US")} colli`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={marking}>
            Cancel
          </Button>
          <Button type="primary" loading={marking} onClick={() => void save()}>
            Mark Loaded
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="loaded-part-colli" className={LABEL_TEXT}>
          Colli loaded
        </label>
        <DecimalInput
          id="loaded-part-colli"
          className="!w-full"
          min={1}
          max={Math.max(colli - 1, 1)}
          precision={0}
          value={loaded}
          onChange={(n) => {
            setLoaded(n);
            setError(null);
          }}
        />
        <span className={HINT}>A remark beside the mark. Its weight, volume and amounts stay those of the whole shipment.</span>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
