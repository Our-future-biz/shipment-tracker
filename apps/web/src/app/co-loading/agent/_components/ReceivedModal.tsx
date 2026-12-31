"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentQueueActions } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { LABEL_TEXT } from "@/styles/ui";
import { shipmentsWords } from "../../_lib/agentQueue";

interface ReceivedModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  shipments: readonly { id: string; receivedOn: string | null }[];
}

// The day cargo came to the agent's warehouse. Already said on some of them, it can be changed or taken back.
export function ReceivedModal({ open, onClose, onDone, shipments }: ReceivedModalProps) {
  const { received } = useAgentQueueActions();
  const message = useMessages();
  const [day, setDay] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDay(shipments.find((s) => s.receivedOn)?.receivedOn ?? businessToday());
    setProblem(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async (value: string | null) => {
    if (value === "") return setProblem("Give the day the cargo was received.");
    try {
      await received.mutateAsync({ shipmentIds: shipments.map((s) => s.id), day: value });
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
      onClose={onClose}
      closable={!received.isPending}
      title="Cargo received"
      subtitle={`${shipmentsWords(shipments.length)} in your warehouse`}
      footer={
        <div className="flex justify-end gap-2">
          {shipments.some((s) => s.receivedOn) && (
            <Button className="mr-auto" disabled={received.isPending} onClick={() => void save(null)}>
              Not received
            </Button>
          )}
          <Button onClick={onClose} disabled={received.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={received.isPending} onClick={() => void save(day)}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="agent-received-day" className={LABEL_TEXT}>
          Received on
        </label>
        <Input
          id="agent-received-day"
          type="date"
          max={businessToday()}
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setProblem(null);
          }}
        />
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
