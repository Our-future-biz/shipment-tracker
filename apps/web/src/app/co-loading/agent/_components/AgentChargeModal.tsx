"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentChargeActions, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { CURRENCIES } from "@/lib/enums";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { agentChargeOptions, CHARGE_NOTE_MAX, chargeText, OTHER_CHARGE, pickedProblem } from "../../_lib/agentMoney";
import { sailingTitle } from "../../_lib/sailings";
import { AmountRead, AmountsHeld } from "../../_components/AmountRead";
import { useAmountsRead } from "../../_components/useAmountsRead";
import { Field } from "./CargoFields";
import { FormFooter } from "./FormFooter";

interface AgentChargeModalProps {
  open: boolean;
  onClose: () => void;
  /** null while none is picked, where the form is opened from the home. */
  sailing: AgentSailing | null;
  own: AgentBox["own"];
  /** Picks the sailing, above the other fields. */
  pick?: ReactNode;
}

const EMPTY = { of: undefined as string | undefined, code: "", note: "", amount: null as number | null, currency: "USD" };

// The agent charges us: for one of its shipments on the sailing, or for a container of it. We accept or refuse it.
export function AgentChargeModal({ open, onClose, sailing, own, pick }: AgentChargeModalProps) {
  const { ask } = useAgentChargeActions();
  const message = useMessages();
  const read = useAmountsRead();
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
  // One id for each opening, the same on every send of it: a send whose answer was lost is not made twice. None over plain http.
  const requestId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    setForm((now) => ({ ...EMPTY, currency: now.currency }));
    setProblem(null);
    requestId.current = "randomUUID" in crypto ? crypto.randomUUID() : undefined;
    read.reset();
    // Only opening it starts it afresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // What it was for is on the sailing picked before.
  useEffect(() => setForm((now) => ({ ...now, of: undefined })), [sailing?.id]);
  const close = useAskToDiscard({ saving: ask.isPending, unsaved: !!form.of || !!form.code || !!form.note.trim() || form.amount !== null, onClose });
  const edit = (more: Partial<typeof EMPTY>) => {
    setForm((now) => ({ ...now, ...more }));
    setProblem(null);
    close.stay();
  };
  const amount = { field: "amount", what: "Amount", value: form.amount, currency: form.currency };
  const shipments = own.filter((s) => !s.cancelled && s.id);
  const options = !sailing ? [] : [
    { label: "The box", options: Array.from({ length: sailing.containerCount }, (_, i) => ({ value: `box:${i + 1}`, label: sailing.containerCount > 1 ? `Container ${i + 1}` : "The whole container" })) },
    ...(shipments.length > 0 ? [{ label: "Your shipments", options: shipments.map((s) => ({ value: s.id, label: [s.jobNumber || "(no number yet)", s.shipper].filter(Boolean).join(" · ") })) }] : []),
  ];

  const send = async () => {
    if (!sailing) return setProblem("Pick first which box or sailing it is for.");
    if (!form.of) return setProblem("Pick what the charge is for.");
    const wrong = pickedProblem(form);
    if (wrong) return setProblem(wrong);
    if (read.hold([amount])) return;
    const place = form.of.startsWith("box:") ? { containerNo: Number(form.of.slice(4)) } : { shipmentId: form.of };
    try {
      await ask.mutateAsync({ sailingId: sailing.id, ...place, code: form.code, what: chargeText(form.code, form.note), amount: form.amount!, currency: form.currency, requestId: requestId.current });
      message.success("Sent: we accept or refuse it");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={close.close}
      closable={!ask.isPending}
      title="Charge us"
      subtitle={sailing ? sailingTitle(sailing) : undefined}
      footer={
        <FormFooter ask={close} busy={ask.isPending} extra={read.held && <AmountsHeld />}>
          <Button type="primary" loading={ask.isPending} onClick={() => void send()}>
            Send
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        {pick}
        <Field id="agent-charge-of" label="For">
          <Select id="agent-charge-of" showSearch optionFilterProp="label" placeholder={sailing ? "A shipment or the box" : "First pick it above"} disabled={!sailing} value={form.of} onChange={(of) => edit({ of })} options={options} />
        </Field>
        <Field id="agent-charge-code" label="Charge">
          <Select id="agent-charge-code" showSearch optionFilterProp="label" placeholder="Pick a charge" value={form.code || undefined} onChange={(code: string) => edit({ code })} options={agentChargeOptions(form.code)} />
        </Field>
        <Field id="agent-charge-note" label={form.code === OTHER_CHARGE ? "What it is for" : "Note (optional)"}>
          <Input id="agent-charge-note" maxLength={CHARGE_NOTE_MAX} value={form.note} onChange={(e) => edit({ note: e.target.value })} />
        </Field>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Field id="agent-charge-amount" label="Amount">
            <DecimalInput id="agent-charge-amount" className="!w-full" min={0} max={99_999_999.99} precision={2} value={form.amount} onChange={(v) => edit({ amount: v })} onInput={read.typing("amount")} onBlur={read.sayAll} />
            <AmountRead said={read.notice(amount)} />
          </Field>
          <Field id="agent-charge-currency" label="Currency">
            <Select id="agent-charge-currency" value={form.currency} onChange={(currency) => edit({ currency })} options={CURRENCIES.map((v) => ({ value: v, label: v }))} />
          </Field>
        </div>
        <p className={`${HINT} m-0`}>We accept or refuse it, and you see our answer here. We pay it from your invoice, as before.</p>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
