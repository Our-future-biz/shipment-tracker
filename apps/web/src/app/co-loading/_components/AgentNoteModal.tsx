"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { NOTE_MAX } from "../_lib/agentRecord";
import { shipmentsWords } from "../_lib/agentQueue";

interface AgentNoteModalProps {
  /** Confirming them to the agent, or changing the note on those it has; null while closed. */
  doing: "confirm" | "note" | null;
  onClose: () => void;
  shipments: readonly { id: string; ourNote?: string }[];
  saving: boolean;
  onSave: (note: string) => Promise<void>;
}

// Our one note to the handling agent about its shipments (Council Outlay 18, T5): written with the confirming, or changed later.
export function AgentNoteModal({ doing, onClose, shipments, saving, onSave }: AgentNoteModalProps) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stored = [...new Set(shipments.map((s) => s.ourNote ?? ""))];
  useEffect(() => {
    if (!doing) return;
    // Several with notes that differ start empty: saving gives them all the one written here.
    setNote(stored.length === 1 ? stored[0]! : "");
    setError(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doing]);
  const confirming = doing === "confirm";
  const differ = !confirming && stored.length > 1;
  const save = async () => {
    try {
      await onSave(note.trim());
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  return (
    <AppModal
      open={doing !== null}
      onClose={saving ? () => undefined : onClose}
      title={confirming ? `Confirm ${shipmentsWords(shipments.length)} to the agent` : "Note to the agent"}
      subtitle={confirming ? "They are in the agent's list at once." : `On ${shipmentsWords(shipments.length)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="primary" loading={saving} onClick={() => void save()}>
            {confirming ? "Confirm" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="agent-note" className={LABEL_TEXT}>
          {confirming ? "Note to the agent (optional)" : "Note to the agent"}
        </label>
        <Input.TextArea
          id="agent-note"
          rows={3}
          maxLength={NOTE_MAX}
          placeholder="e.g. Deliver to the CFS by the 5th"
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setError(null);
          }}
        />
        <span className={HINT}>
          {differ ? "These have different notes now: this one takes the place of them all. " : ""}The agent reads it beside {shipments.length === 1 ? "the shipment" : "each shipment"}. {confirming ? "You can change it later." : "Leave it empty to take the note off."}
        </span>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
