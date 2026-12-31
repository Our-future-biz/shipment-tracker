"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AutoComplete, Button, Input, InputNumber, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentQueueActions, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { containerTypeOptions } from "@/lib/cargo";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { placesOf, proposalStart } from "../../_lib/agentQueue";
import { sailingFormError } from "../../_lib/sailings";

interface ProposeBoxModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string };
  sailings: readonly AgentSailing[];
}

const CONTAINER_TYPE_GROUPS = containerTypeOptions("");

// The agent proposes a new box; it opens for cargo once one of our people approves it. The places are typed or picked
// from the service's other sailings: the agent's account does not reach our list of ports.
export function ProposeBoxModal({ open, onClose, service, sailings }: ProposeBoxModalProps) {
  const { propose } = useAgentQueueActions();
  const message = useMessages();
  const [form, setForm] = useState(() => proposalStart(sailings, service.id));
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setForm(proposalStart(sailings, service.id));
    setNote("");
    setProblem(null);
    // Only opening sets this off: a refresh behind the form never undoes what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (more: Partial<typeof form>) => {
    setForm((now) => ({ ...now, ...more }));
    setProblem(null);
  };

  const send = async () => {
    const why = sailingFormError(form) ?? (form.containerCount === null ? "Give the number of containers." : null);
    if (why) return setProblem(why);
    try {
      await propose.mutateAsync({ serviceId: service.id, ...form, containerCount: form.containerCount ?? 1, note });
      message.success("Box proposed: it opens once we approve it");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  const field = (id: string, label: string, input: ReactNode) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`agent-box-${id}`} className={LABEL_TEXT}>
        {label}
      </label>
      {input}
    </div>
  );
  const place = (of: "pol" | "pod" | "hub", label: string) => field(of, label, <AutoComplete id={`agent-box-${of}`} value={form[of]} maxLength={50} options={placesOf(sailings, service.id, of).map((value) => ({ value }))} onChange={(v: string) => set({ [of]: v ?? "" })} />);
  const day = (of: "cutoffDate" | "departureDate", label: string) => field(of, label, <Input id={`agent-box-${of}`} type="date" value={form[of] ?? ""} onChange={(e) => set({ [of]: e.target.value || null })} />);

  return (
    <AppModal
      open={open}
      onClose={onClose}
      maskClosable={false}
      closable={!propose.isPending}
      title="Propose a new box"
      subtitle={service.name}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={propose.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={propose.isPending} onClick={() => void send()}>
            Send proposal
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field("vessel", "Vessel", <Input id="agent-box-vessel" maxLength={100} placeholder="e.g. MSC Anna, or WEEK 44" value={form.vessel} onChange={(e) => set({ vessel: e.target.value })} />)}
          {field("voyage", "Voyage", <Input id="agent-box-voyage" maxLength={40} placeholder="Not needed with a week" value={form.voyage} onChange={(e) => set({ voyage: e.target.value })} />)}
          {place("pol", "Port of Loading")}
          {place("pod", "Port of Discharge")}
          {place("hub", "HUB")}
          {field("type", "Container Type", <Select id="agent-box-type" showSearch placeholder="e.g. 40' HC" options={CONTAINER_TYPE_GROUPS} value={form.containerType || undefined} onChange={(v) => set({ containerType: v })} />)}
          {field("count", "Containers", <InputNumber<number> id="agent-box-count" className="!w-full" min={1} max={20} precision={0} value={form.containerCount} onChange={(v) => set({ containerCount: v })} />)}
          <span />
          {day("cutoffDate", "Cut-off (optional)")}
          {day("departureDate", "Departure (optional)")}
        </div>
        {field("note", "Note for us (optional)", <Input.TextArea id="agent-box-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />)}
        <p className={`${HINT} m-0`}>You can put cargo in it once we approve it.</p>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
