"use client";

import { useEffect, useState } from "react";
import { Button, type GetRef, type InputNumber } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useCoLoadingInlandWeight } from "@/hooks/useCoLoadingServices";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { inlandWeightProblem, notOneNumber } from "../_lib/figures";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { useMeanwhileForm } from "./useMeanwhileForm";

interface InlandWeightModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string; inlandWeightKg: number | null };
}

// A service's inland weight: a lower cargo weight for the leg between the port and the hub, where
// the road or the rail takes less than the box does. A box of the service is then full at it.
// Left empty, a box is full at its own weight limit. Set by managers.
export function InlandWeightModal({ open, onClose, service }: InlandWeightModalProps) {
  const save = useCoLoadingInlandWeight(service.id);
  const message = useMessages();
  const focus = useFocusOnOpen<GetRef<typeof InputNumber>>();
  const edited = useMeanwhileForm<{ kg: number | null }>(open, { kg: service.inlandWeightKg });
  const { kg } = edited.form;
  const shown = edited.shown.kg;

  // Not clamped by the box itself: a figure out of range is said to be, never quietly changed to another (group run 9 Dec, LP-216).
  // A text that is no one number ("24000-26000") is said too, and Save waits for a number. The field's onInput comes
  // after its onChange, so the text stands until the next figure is read.
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (open) setTyped("");
  }, [open]);
  const unread = notOneNumber(typed);
  const problem = unread ? `${unread}: type one number.` : inlandWeightProblem(kg);

  const handleSave = async () => {
    try {
      // With what the dialog showed: a save over a weight a colleague changed meanwhile is refused.
      await save.mutateAsync({ inlandWeightKg: kg, expected: shown });
      message.success(kg === null ? `No inland weight on "${service.name}" any more` : `Inland weight of "${service.name}" set to ${kg.toLocaleString("en-US")} kg`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : onClose}
      afterOpenChange={focus.afterOpenChange}
      title="Inland weight"
      subtitle={`The most cargo a box of "${service.name}" may carry on the leg between the port and the hub.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={save.isPending} disabled={kg === shown || problem !== null} onClick={handleSave}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex max-w-[260px] flex-col gap-1.5">
          <span className={LABEL_TEXT}>Inland weight (kg)</span>
          {/* Typed the Czech way too ("24 000"); a figure out of range or with decimals is said, never changed (COL-1284). */}
          <DecimalInput
            ref={focus.ref}
            aria-label="Inland weight in kg"
            controls={false}
            placeholder="none"
            value={kg}
            onChange={(weight) => {
              edited.set({ kg: weight });
              setTyped("");
            }}
            onInput={setTyped}
            className="!w-full"
          />
          {problem ? (
            <span className="text-[12px] text-red-600" role="alert">
              {problem}
            </span>
          ) : (
            <span className={HINT}>From 1,000 to 50,000 kg. Leave it empty for no inland limit.</span>
          )}
        </label>
        <ChangedMeanwhile now={edited.changed.map(() => `Inland weight is now ${shown === null ? "none" : `${shown.toLocaleString("en-US")} kg`}`)} />
        <p className={`${HINT} m-0`}>
          Where it is below a box&apos;s own weight limit, Box utilization is full at this weight on every sailing of the service. Where it is above, nothing changes.
        </p>
      </div>
    </AppModal>
  );
}
