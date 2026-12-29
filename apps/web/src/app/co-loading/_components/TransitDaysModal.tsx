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
import { afterSeaDays, notOneNumber, transitProblem } from "../_lib/figures";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { useMeanwhileForm } from "./useMeanwhileForm";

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
  const edited = useMeanwhileForm<{ sea: number | null; hubTyped: number | null }>(open, { sea: service.transitDays, hubTyped: service.hubDays });
  const { form, shown } = edited;
  const { sea, hubTyped } = form;
  // What each field was typed as: a text that is no one number ("18-20") is said, and Save waits for a number. A
  // field's onInput comes after its onChange, so the text stands until the next figure is read.
  const [typed, setTyped] = useState({ sea: "", hub: "" });
  useEffect(() => {
    if (open) setTyped({ sea: "", hub: "" });
  }, [open]);
  const setSea = (days: number | null) => {
    edited.set({ sea: days });
    setTyped((now) => ({ ...now, sea: "" }));
  };
  const setHubTyped = (days: number | null) => {
    edited.set({ hubTyped: days });
    setTyped((now) => ({ ...now, hub: "" }));
  };
  // Emptying Days at sea empties Days to the hub too: its field is greyed out then (COL-1893). The figure is
  // kept aside, so retyping the days at sea - which empties them on the way - brings it back.
  const { hub } = afterSeaDays(sea, hubTyped);
  const unchanged = sea === shown.sea && hub === shown.hubTyped;
  // Out of range is said, never changed to the limit (COL-2599).
  const unread = notOneNumber(typed.sea) ?? (sea === null ? null : notOneNumber(typed.hub));
  const problem = unread ? `${unread}: type one number.` : transitProblem(sea, hub);

  const handleSave = async () => {
    try {
      // With what the dialog showed: a save over days a colleague changed meanwhile is refused.
      await save.mutateAsync({ transitDays: sea, hubDays: hub, expected: { transitDays: shown.sea, hubDays: shown.hubTyped } });
      message.success(sea === null ? `No transit days on "${service.name}" any more` : `Transit days of "${service.name}" saved`);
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
            <DecimalInput ref={focus.ref} aria-label="Days at sea" controls={false} placeholder="not known" value={sea} onChange={setSea} onInput={(text) => setTyped((now) => ({ ...now, sea: text }))} className="!w-full" />
            <span className={HINT}>Departure to the port of discharge</span>
          </label>
          <label className="flex w-[200px] flex-col gap-1.5">
            <span className={LABEL_TEXT}>Days to the hub</span>
            <DecimalInput aria-label="Days to the hub" controls={false} placeholder="not known" value={hub} onChange={setHubTyped} onInput={(text) => setTyped((now) => ({ ...now, hub: text }))} className="!w-full" disabled={sea === null} />
            {/* Calendar days, as every service's figure has meant; a hub day on a weekend or a holiday moves to the next working day (Test Council S2-09, Review money minor 7). */}
            <span className={HINT}>Port of discharge to available at the hub; a weekend or holiday moves it to the next working day</span>
          </label>
        </div>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
        <ChangedMeanwhile now={edited.changed.map((key) => `${key === "sea" ? "Days at sea" : "Days to the hub"} is now ${shown[key] ?? "not known"}`)} />
        <p className={`${HINT} m-0`}>Every sailing with a departure date then shows its ETA at the port and the day its cargo is available at the hub — on the board, the sailing, the schedule and a Sea LCL quote. Leave both empty for none.</p>
      </div>
    </AppModal>
  );
}
