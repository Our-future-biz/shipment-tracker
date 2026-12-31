"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentQueueActions, type AgentBoxCorrection } from "@/hooks/useCoLoadingServices";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { CORRECTION_MAX, CORRECTION_OPTIONS } from "../../_lib/agentBoxDetails";
import { FormFooter } from "./FormFooter";

// What is different on a box that has left (Council Outlay 18, B8): we are told at once and answer it on the sailing.
export function CorrectionModal({ open, onClose, sailingId, sailingName }: { open: boolean; onClose: () => void; sailingId: string; sailingName: string }) {
  const { correct } = useAgentQueueActions();
  const message = useMessages();
  const [kind, setKind] = useState<AgentBoxCorrection["kind"] | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setKind(null);
    setText("");
    setProblem(null);
  }, [open]);
  const ask = useAskToDiscard({ saving: correct.isPending, unsaved: !!text.trim(), onClose });
  const send = async () => {
    try {
      await correct.mutateAsync({ sailingId, kind: kind!, text: text.trim() });
      message.success("Correction sent");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!correct.isPending}
      title="Send a correction"
      subtitle={sailingName}
      footer={
        <FormFooter ask={ask} busy={correct.isPending}>
          <Button type="primary" loading={correct.isPending} disabled={!kind || !text.trim()} onClick={() => void send()}>
            Send
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="correction-kind" className={LABEL_TEXT}>
            What it is about
          </label>
          <Select id="correction-kind" className="w-full" placeholder="Pick one" options={CORRECTION_OPTIONS} value={kind} onChange={setKind} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="correction-text" className={LABEL_TEXT}>
            What is different
          </label>
          <Input.TextArea
            id="correction-text"
            rows={3}
            maxLength={CORRECTION_MAX}
            placeholder="e.g. The seal is CZ1234, not CZ1243"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
              ask.stay();
            }}
          />
        </div>
        <span className={HINT}>We see it at once, make the change and answer you here.</span>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
