"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentQueueActions, type AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { todayIso } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import type { MeasuredForm } from "../../_lib/agentCargo";
import { shipmentsWords } from "../../_lib/agentQueue";
import { NOTE_MAX } from "../../_lib/agentRecord";
import { FormFooter } from "./FormFooter";
import { AmountRead, AmountsHeld } from "../../_components/AmountRead";
import { useAmountsRead, type AmountField } from "../../_components/useAmountsRead";

interface ReceivedModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  shipments: readonly AgentQueueShipment[];
}

const NOTHING: MeasuredForm = { colli: null, weightKg: null, volumeCbm: null, damage: "" };
// As high as the server takes them.
const FIGURES = [
  { key: "colli", what: "Colli", currency: "", places: 0, max: 100_000 },
  { key: "weightKg", what: "Weight (kg)", currency: "kg", places: 1, max: 1_000_000 },
  { key: "volumeCbm", what: "Volume (cbm)", currency: "cbm", places: 3, max: 10_000 },
] as const;

// The day cargo came to the agent's warehouse. A day of the agent's own calendar, which may be ahead of ours. Already said on some of them, it can be changed or taken back.
// Of one shipment, what was counted and measured goes with it, as far as it was, and what is damaged: we accept the figures.
export function ReceivedModal({ open, onClose, onDone, shipments }: ReceivedModalProps) {
  const { received } = useAgentQueueActions();
  const message = useMessages();
  const [day, setDay] = useState("");
  const read = useAmountsRead();
  const [measured, setMeasured] = useState<MeasuredForm>(NOTHING);
  // As it opened: anything else is typed since.
  const [start, setStart] = useState({ day: "", measured: NOTHING });
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const [first] = shipments;
    const opened = shipments.find((s) => s.receivedOn)?.receivedOn ?? todayIso();
    const figures = first ? { colli: first.measured?.colli ?? null, weightKg: first.measured?.weightKg ?? null, volumeCbm: first.measured?.volumeCbm ?? null, damage: first.damage ?? "" } : NOTHING;
    setDay(opened);
    setMeasured(figures);
    setStart({ day: opened, measured: figures });
    read.reset();
    setProblem(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // An older API leaves what was measured out, and does not take it.
  const single = shipments.length === 1 && shipments[0]!.measured !== undefined ? shipments[0]! : null;
  const amounts = FIGURES.map((f): AmountField => ({ field: f.key, what: f.what, value: measured[f.key], currency: f.currency, places: f.places }));
  const ask = useAskToDiscard({ saving: received.isPending, unsaved: JSON.stringify({ day, measured }) !== JSON.stringify(start), onClose });
  const edit = (more: Partial<MeasuredForm>) => {
    setMeasured((now) => ({ ...now, ...more }));
    setProblem(null);
    ask.stay();
  };

  const save = async (value: string | null) => {
    if (value === "") return setProblem("Give the day the cargo was received.");
    if (value && single && read.hold(amounts)) return;
    try {
      await received.mutateAsync({ shipmentIds: shipments.map((s) => s.id), day: value, ...(value && single ? { measured } : {}) });
      message.success(value ? "Marked as received" : "Marked as not received");
      onDone();
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!received.isPending}
      title="Cargo received"
      subtitle={single ? `${single.jobNumber || "One shipment"} in your warehouse` : `${shipmentsWords(shipments.length)} in your warehouse`}
      footer={
        <FormFooter
          ask={ask}
          busy={received.isPending}
          extra={
            <>
              {read.held && <AmountsHeld />}
              {shipments.some((s) => s.receivedOn) && (
                <Button className="mr-auto" disabled={received.isPending} onClick={() => void save(null)}>
                  Not received
                </Button>
              )}
            </>
          }
        >
          <Button type="primary" loading={received.isPending} onClick={() => void save(day)}>
            Save
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="agent-received-day" className={LABEL_TEXT}>
          Received on
        </label>
        <Input
          id="agent-received-day"
          type="date"
          max={todayIso()}
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setProblem(null);
            ask.stay();
          }}
        />
        <span className={HINT}>The day in your own time zone.</span>
        {single ? (
          <>
            <div className="mt-3 grid grid-cols-3 gap-3 max-sm:grid-cols-1">
              {FIGURES.map((f, i) => (
                <div key={f.key} className="flex flex-col gap-1">
                  <label htmlFor={`agent-received-${f.key}`} className={LABEL_TEXT}>
                    {f.what}
                  </label>
                  <DecimalInput id={`agent-received-${f.key}`} className="!w-full" min={0} max={f.max} precision={f.places} value={measured[f.key]} onChange={(v) => edit({ [f.key]: v })} onInput={read.typing(f.key)} onBlur={read.sayAll} />
                  <span className={HINT}>{single[f.key] > 0 ? `Declared ${single[f.key].toLocaleString("en-US", { maximumFractionDigits: f.places })}` : "Not declared"}</span>
                  <AmountRead said={read.notice(amounts[i]!)} />
                </div>
              ))}
            </div>
            <span className={HINT}>As counted and measured, for the whole shipment. Leave empty what you did not measure.</span>
            <label htmlFor="agent-received-damage" className={`${LABEL_TEXT} mt-3`}>
              Damage
            </label>
            <Input.TextArea id="agent-received-damage" rows={2} maxLength={NOTE_MAX} placeholder="What is damaged, if anything" value={measured.damage} onChange={(e) => edit({ damage: e.target.value })} />
          </>
        ) : (
          shipments.length > 1 && <span className={HINT}>To give what was measured or damaged, tick one shipment at a time.</span>
        )}
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
