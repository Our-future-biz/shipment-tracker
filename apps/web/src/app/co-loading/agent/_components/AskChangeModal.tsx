"use client";

import { useEffect, useState } from "react";
import { Button, Input, Segmented } from "antd";
import { AppModal } from "@/components/AppModal";
import { LoadFailed } from "@/components/LoadFailed";
import { useAgentChangeActions, useAgentChangeStart, type ChangeOf } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import type { BookingForm } from "../../_lib/agentBooking";
import { changedCargo, changeForm, changeProblem, type ChangeKind } from "../../_lib/agentChange";
import { AmountsHeld } from "../../_components/AmountRead";
import { useAmountsRead } from "../../_components/useAmountsRead";
import { amountsOf, ChargesFields, Field, FiguresFields, PackagesFields } from "./CargoFields";

const KINDS = [
  { value: "change", label: "Change the cargo" },
  { value: "cancel", label: "Cancel the booking" },
];

// The agent asks to change, or to cancel, a booking we accepted already. Nothing changes until we accept it.
export function AskChangeModal({ of, onClose }: { /** The booking; null while the dialog is closed. */ of: ChangeOf | null; onClose: () => void }) {
  const start = useAgentChangeStart(of);
  const { ask } = useAgentChangeActions();
  const message = useMessages();
  const read = useAmountsRead();
  const [kind, setKind] = useState<ChangeKind>("change");
  const [form, setForm] = useState<BookingForm>(changeForm(null));
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const agreed = of ? start.data : undefined;
  useEffect(() => {
    setKind("change");
    setNote("");
    setProblem(null);
    setTouched(false);
    setLeaving(false);
    setForm(changeForm(agreed ?? null));
    read.reset();
    // Only the booking being read sets this off: nothing that is typed is undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agreed]);
  const edit = (more: Partial<BookingForm>) => {
    setForm((now) => ({ ...now, ...more }));
    setTouched(true);
    setProblem(null);
    setLeaving(false);
  };
  const blocked = agreed ? agreed.closed || (agreed.waiting ? "What you asked before still waits for our answer. Withdraw it first to ask for something else." : "") : "";

  const close = () => {
    if (ask.isPending) return;
    if (touched && !leaving) return setLeaving(true);
    onClose();
  };
  const send = async () => {
    if (!of || !agreed) return;
    const why = changeProblem(kind, form, agreed.cargo, note);
    if (why) return setProblem(why);
    if (kind === "change" && read.hold(Object.values(amountsOf(form)))) return;
    try {
      await ask.mutateAsync({ ...of, kind, note, ...(kind === "change" ? { cargo: changedCargo(form) } : {}) });
      message.success("Sent: nothing changes until we accept it");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  const fields = { id: "agent-change", form, edit, read };

  return (
    <AppModal
      open={of !== null}
      onClose={close}
      size="large"
      maskClosable={false}
      closable={!ask.isPending}
      title="Ask for a change"
      subtitle={agreed && [agreed.jobNumber, [agreed.shipper, agreed.consignee].filter(Boolean).join(" → ")].filter(Boolean).join(" · ")}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {leaving ? (
            <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
              What you typed is not sent. Close again to leave it.
            </span>
          ) : (
            read.held && <AmountsHeld />
          )}
          <Button onClick={close} disabled={ask.isPending}>
            {leaving ? "Close anyway" : "Cancel"}
          </Button>
          {agreed && !blocked && (
            <Button type="primary" danger={kind === "cancel"} loading={ask.isPending} onClick={() => void send()}>
              {kind === "cancel" ? "Ask to cancel" : "Send"}
            </Button>
          )}
        </div>
      }
    >
      {start.isError ? (
        <LoadFailed what="the booking" error={apiErrorMessage(start.error)} onRetry={() => void start.refetch()} />
      ) : !agreed ? (
        <p className={`${HINT} m-0`}>Loading the booking…</p>
      ) : blocked ? (
        <p className="m-0 text-[13px] text-slate-700">{blocked}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <Segmented
            className="self-start"
            aria-label="What you ask for"
            options={KINDS}
            value={kind}
            onChange={(v) => {
              setKind(v as ChangeKind);
              setProblem(null);
            }}
          />
          {kind === "change" ? (
            <>
              <FiguresFields {...fields} />
              <PackagesFields {...fields} />
              {form.kind === "routed" && <ChargesFields {...fields} />}
            </>
          ) : (
            <p className="m-0 text-[13px] text-slate-700">Once we accept it, the shipment leaves its box and is cancelled.</p>
          )}
          <Field id="agent-change-note" label={kind === "cancel" ? "Why it is cancelled" : "Note for us (optional)"}>
            <Input.TextArea
              id="agent-change-note"
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setTouched(true);
                setProblem(null);
              }}
            />
          </Field>
          <p className={`${HINT} m-0`}>The booking stays as it is until we accept.</p>
          {problem && (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </AppModal>
  );
}
