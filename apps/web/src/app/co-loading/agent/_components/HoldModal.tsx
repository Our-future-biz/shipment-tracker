"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentQueueActions, type AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { HOLD_REASONS, NOTHING_SAID, reasonMissing, type Said } from "../../_lib/agentRecord";
import { shipmentsWords } from "../../_lib/agentQueue";
import { ReasonFields } from "../../_components/ReasonFields";

interface HoldModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  shipments: readonly AgentQueueShipment[];
}

// Why the agent's cargo waits for a box (Council Outlay 18, T5): we read it beside the shipment. It ends when the cargo is put in a box, for two of the reasons when it comes in, or by hand.
export function HoldModal({ open, onClose, onDone, shipments }: HoldModalProps) {
  const { hold } = useAgentQueueActions();
  const message = useMessages();
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  const [problem, setProblem] = useState<string | null>(null);
  const held = shipments.flatMap((s) => s.hold ?? []);
  useEffect(() => {
    if (!open) return;
    setSaid(held[0] ? { reason: held[0].reason, note: held[0].note } : NOTHING_SAID);
    setProblem(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async (value: Said) => {
    const missing = value === NOTHING_SAID ? null : reasonMissing(value);
    if (missing) return setProblem(missing);
    try {
      await hold.mutateAsync({ shipmentIds: shipments.map((s) => s.id), reason: value.reason, note: value.note.trim() });
      message.success(value.reason ? "Put on hold" : "No longer on hold");
      onDone();
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={onClose}
      closable={!hold.isPending}
      title="On hold"
      subtitle={`Why ${shipmentsWords(shipments.length)} ${shipments.length === 1 ? "has" : "have"} to wait`}
      footer={
        <div className="flex justify-end gap-2">
          {held.length > 0 && (
            <Button className="mr-auto" disabled={hold.isPending} onClick={() => void save(NOTHING_SAID)}>
              No longer on hold
            </Button>
          )}
          <Button onClick={onClose} disabled={hold.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={hold.isPending} onClick={() => void save({ ...said })}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <ReasonFields
          id="agent-hold"
          reasons={HOLD_REASONS}
          said={said}
          set={(next) => {
            setSaid(next);
            setProblem(null);
          }}
        />
        <span className={HINT}>We see it beside the shipment. It ends when you put the shipment in a box; &quot;Shipper not reachable&quot; and &quot;Cargo not ready&quot; end when you mark it received, too.</span>
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
