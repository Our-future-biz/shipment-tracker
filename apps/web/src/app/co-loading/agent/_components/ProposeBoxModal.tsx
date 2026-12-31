"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentQueueActions, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { placesOf, proposalStart } from "../../_lib/agentQueue";
import { sailingFormError } from "../../_lib/sailings";
import { BoxFields } from "../../_components/BoxFields";
import { Field } from "./CargoFields";
import { FormFooter } from "./FormFooter";

interface ProposeBoxModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string };
  sailings: readonly AgentSailing[];
}

// The agent proposes a new box; it opens for cargo once one of our people accepts it. The places are typed or picked
// from the service's other sailings: the agent's account does not reach our list of ports.
export function ProposeBoxModal({ open, onClose, service, sailings }: ProposeBoxModalProps) {
  const { propose } = useAgentQueueActions();
  const message = useMessages();
  const [form, setForm] = useState(() => proposalStart(sailings, service.id));
  // As it opened: anything else is typed since.
  const [start, setStart] = useState(form);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // One id for each opening, the same on every send of it: a send whose answer was lost is not made twice. None over plain http.
  const requestId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    const opened = proposalStart(sailings, service.id);
    setForm(opened);
    setStart(opened);
    setNote("");
    setProblem(null);
    requestId.current = "randomUUID" in crypto ? crypto.randomUUID() : undefined;
    // Only opening sets this off: a refresh behind the form never undoes what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const ask = useAskToDiscard({ saving: propose.isPending, unsaved: !!note.trim() || JSON.stringify(form) !== JSON.stringify(start), onClose });
  const set = (more: Partial<typeof form>) => {
    setForm((now) => ({ ...now, ...more }));
    setProblem(null);
    ask.stay();
  };

  const send = async () => {
    const why = sailingFormError(form) ?? (form.containerCount === null ? "Give the number of containers." : null);
    if (why) return setProblem(why);
    try {
      await propose.mutateAsync({ serviceId: service.id, ...form, containerCount: form.containerCount ?? 1, note, requestId: requestId.current });
      message.success("Box proposed: it opens once we accept it");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!propose.isPending}
      title="Propose a new box"
      subtitle={service.name}
      footer={
        <FormFooter ask={ask} busy={propose.isPending}>
          <Button type="primary" loading={propose.isPending} onClick={() => void send()}>
            Send proposal
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <BoxFields id="agent-box" form={form} set={set} places={(of) => placesOf(sailings, service.id, of)} />
        <Field id="agent-box-note" label="Note for us (optional)">
          <Input.TextArea id="agent-box-note" rows={2} maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); ask.stay(); }} />
        </Field>
        <p className={`${HINT} m-0`}>You can put cargo in it once we accept it.</p>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
