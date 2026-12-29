"use client";

import { useEffect, useState } from "react";
import { Button, InputNumber, type GetRef } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingTransit } from "@/hooks/useCoLoadingServices";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { afterSeaDays, transitProblem } from "../_lib/figures";

interface TransitDaysModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string; transitDays: number | null; hubDays: number | null };
}

// A service's transit days (Owl Council 2, S7: sales could promise a cut-off and a departure, never an
// arrival): the days from departure to the port of discharge, and from there until the cargo is
// available at the hub. Every sailing of the service then shows its ETA and "available at hub".
// Set by managers; an estimate, not the carrier's ETA.
export function TransitDaysModal({ open, onClose, service }: TransitDaysModalProps) {
  const save = useCoLoadingTransit(service.id);
  const message = useMessages();
  const focus = useFocusOnOpen<GetRef<typeof InputNumber>>();
  const [sea, setSea] = useState<number | null>(service.transitDays);
  const [hubTyped, setHubTyped] = useState<number | null>(service.hubDays);
  useEffect(() => {
    if (!open) return;
    setSea(service.transitDays);
    setHubTyped(service.hubDays);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Emptying Days at sea empties Days to the hub too: its field is greyed out then (COL-1893). The figure is
  // kept aside, so retyping the days at sea - which empties them on the way - brings it back.
  const { hub } = afterSeaDays(sea, hubTyped);
  const unchanged = sea === service.transitDays && hub === service.hubDays;
  // Out of range is said, never changed to the limit (COL-2599).
  const problem = transitProblem(sea, hub);

  const handleSave = async () => {
    try {
      await save.mutateAsync({ transitDays: sea, hubDays: hub });
      message.success(sea === null ? `No transit days on "${service.name}" any more` : `Transit days of "${service.name}" saved`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : onClose}
      afterOpenChange={focus.afterOpenChange}
      title="Transit days"
      subtitle={`How long a sailing of "${service.name}" takes to arrive, and until its cargo is available at the hub.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={save.isPending} disabled={unchanged || !!problem} onClick={handleSave}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-4">
          <label className="flex w-[200px] flex-col gap-1.5">
            <span className={LABEL_TEXT}>Days at sea</span>
            <DecimalInput ref={focus.ref} aria-label="Days at sea" controls={false} placeholder="not known" value={sea} onChange={setSea} className="!w-full" />
            <span className={HINT}>Departure to the port of discharge</span>
          </label>
          <label className="flex w-[200px] flex-col gap-1.5">
            <span className={LABEL_TEXT}>Days to the hub</span>
            <DecimalInput aria-label="Days to the hub" controls={false} placeholder="not known" value={hub} onChange={setHubTyped} className="!w-full" disabled={sea === null} />
            {/* Calendar days, as every service's figure has meant; a hub day on a weekend or a holiday moves to the next working day (Test Council S2-09, Review money minor 7). */}
            <span className={HINT}>Port of discharge to available at the hub; a weekend or holiday moves it to the next working day</span>
          </label>
        </div>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
        <p className={`${HINT} m-0`}>Every sailing with a departure date then shows its ETA at the port and the day its cargo is available at the hub — on the board, the sailing, the schedule and a Sea LCL quote. Leave both empty for none.</p>
      </div>
    </AppModal>
  );
}
