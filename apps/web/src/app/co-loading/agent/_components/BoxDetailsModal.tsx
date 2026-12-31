"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentQueueActions, type AgentBoxDetails, type AgentBoxDetailsShown, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { containerNumberInput } from "@/lib/container";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { SailingDayInput } from "../../_components/SailingDayInput";
import { detailsForm, numberProblem } from "../../_lib/agentBoxDetails";
import { sailingTitle } from "../../_lib/sailings";
import { FormFooter } from "./FormFooter";

interface BoxDetailsModalProps {
  open: boolean;
  onClose: () => void;
  sailing: AgentSailing;
  shown: AgentBoxDetailsShown;
}

// The container, seal, weights and Master B/L of a box the agent fills (Council Outlay 18, B1). It opens as the box is closed;
// anything may stay empty and be added until the box leaves.
export function BoxDetailsModal({ open, onClose, sailing, shown }: BoxDetailsModalProps) {
  const { details: save } = useAgentQueueActions();
  const message = useMessages();
  const [form, setForm] = useState<AgentBoxDetails>(() => detailsForm(shown.details, sailing.containerCount));
  // As it opened: anything else is typed since.
  const [start, setStart] = useState(form);
  // When the details were last saved as this form opened: the server refuses what was changed since.
  const [expected, setExpected] = useState(shown.at);
  const [half, setHalf] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const opened = detailsForm(shown.details, sailing.containerCount);
    setForm(opened);
    setStart(opened);
    setExpected(shown.at);
    setHalf(false);
    setProblem(null);
    // Only opening sets this off: a read behind the form does not change what is typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const ask = useAskToDiscard({ saving: save.isPending, unsaved: half || JSON.stringify(form) !== JSON.stringify(start), onClose });
  const set = (change: Partial<AgentBoxDetails>) => {
    setForm((now) => ({ ...now, ...change }));
    setProblem(null);
    ask.stay();
  };
  const setContainer = (i: number, change: Partial<AgentBoxDetails["containers"][number]>) => {
    setForm((now) => ({ ...now, containers: now.containers.map((c, n) => (n === i ? { ...c, ...change } : c)) }));
    setProblem(null);
    ask.stay();
  };
  const several = form.containers.length > 1;
  const wrong = form.containers.some((c) => numberProblem(c.containerNumber) !== null);

  const handleSave = async () => {
    if (half) return setProblem("The stuffing date is not finished: give the day, month and year.");
    try {
      await save.mutateAsync({ sailingId: sailing.id, details: form, expected });
      message.success("Box details saved");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!save.isPending}
      size="large"
      title="Box details"
      subtitle={sailingTitle(sailing)}
      footer={
        <FormFooter ask={ask} busy={save.isPending} closeWord={shown.at ? "Cancel" : "Later"}>
          <Button type="primary" loading={save.isPending} disabled={wrong} onClick={() => void handleSave()}>
            Save
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-4">
        {form.containers.map((c, i) => {
          const name = several ? ` of container ${i + 1}` : "";
          const said = numberProblem(c.containerNumber);
          return (
            <fieldset key={i} className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-4">
              {several && <legend className={`${LABEL_TEXT} mb-1.5 p-0`}>Container {i + 1}</legend>}
              <label className="flex min-w-0 flex-col gap-1">
                <span className={LABEL_TEXT}>Container number</span>
                <Input aria-label={`Container number${name}`} placeholder="MSKU6119029" value={c.containerNumber} status={said ? "error" : undefined} onChange={(e) => setContainer(i, { containerNumber: containerNumberInput(e.target.value, c.containerNumber) })} />
                {said && (
                  <span className="text-[12px] text-red-600" role="alert">
                    {said}
                  </span>
                )}
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className={LABEL_TEXT}>Seal</span>
                <Input aria-label={`Seal${name}`} maxLength={40} value={c.sealNumber} onChange={(e) => setContainer(i, { sealNumber: e.target.value })} />
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className={LABEL_TEXT}>Tare (kg)</span>
                <DecimalInput aria-label={`Tare in kg${name}`} className="!w-full" controls={false} keepOutOfRange value={c.tareKg} onChange={(tareKg) => setContainer(i, { tareKg })} />
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className={LABEL_TEXT}>VGM (kg)</span>
                <DecimalInput aria-label={`VGM in kg${name}`} className="!w-full" controls={false} keepOutOfRange value={c.vgmKg} onChange={(vgmKg) => setContainer(i, { vgmKg })} />
              </label>
            </fieldset>
          );
        })}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_TEXT}>Stuffing date</span>
            <SailingDayInput
              label="Stuffing date"
              value={form.stuffingDate}
              onChange={(day) => set({ stuffingDate: day || null })}
              half={half}
              onHalf={(now) => {
                setHalf(now);
                if (!now) setProblem(null);
              }}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_TEXT}>Master B/L</span>
            <Input aria-label="Master B/L" maxLength={60} value={form.masterBolNumber} onChange={(e) => set({ masterBolNumber: e.target.value })} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_TEXT}>Carrier booking number</span>
            <Input aria-label="Carrier booking number" maxLength={60} value={form.bookingNumber} onChange={(e) => set({ bookingNumber: e.target.value })} />
          </label>
        </div>
        <p className={`${HINT} m-0`}>VGM is the weight of the container with its cargo. What you do not know yet may stay empty: you can add it until the box has left. The box cannot leave without a container number and a seal.</p>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
