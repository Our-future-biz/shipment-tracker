"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { REMOVAL_REASONS, removalNeedsReason } from "../_lib/loadState";
import { SAILING_STAGE_LABEL, sailingTitle, stageOf } from "../_lib/sailings";

interface RemoveFromSailingModalProps {
  open: boolean;
  onClose: () => void;
  /** The sailing the shipments are taken off: its stage decides whether the reason is asked. */
  sailing: { vessel: string; voyage: string; stage?: string | null } | null;
  /** What is taken off, in words: "CZLCL00000299", "3 shipments". */
  what: string;
  /** More than one shipment: the wording follows. */
  several?: boolean;
  removing: boolean;
  /** Takes them off; the reason only when the sailing asks for one. A refusal is shown in the server's words. */
  onRemove: (reason: string | undefined) => Promise<void>;
}

// "Remove from sailing". An Open sailing lets a shipment go with one click, as before. Once the
// sailing is closed for cargo or has left, the reason is asked and kept in its history (Owl Council
// 2, C11): a shipment leaving a closed box is what a customer or a co-loader asks about later.
export function RemoveFromSailingModal({ open, onClose, sailing, what, several = false, removing, onRemove }: RemoveFromSailingModalProps) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  const asks = !!sailing && removalNeedsReason(sailing);
  const name = sailing ? sailingTitle(sailing) : "the sailing";

  const handleRemove = async () => {
    if (asks && !reason.trim()) return setError(several ? "Say why the shipments are taken off." : "Say why the shipment is taken off.");
    try {
      await onRemove(asks ? reason.trim() : undefined);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={removing ? () => undefined : onClose}
      title={`Remove ${what} from ${name}?`}
      subtitle={`The sailing's history keeps who took ${several ? "them" : "it"} off${asks ? " and why" : ""}. ${several ? "They" : "It"} can be linked again, to this sailing or another.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={removing}>
            {several ? "Keep them" : "Keep it"}
          </Button>
          <Button danger type="primary" loading={removing} onClick={handleRemove}>
            Remove
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {asks ? (
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_TEXT}>Why</span>
            <Input.TextArea
              aria-label={several ? "Why the shipments are taken off the sailing" : "Why the shipment is taken off the sailing"}
              rows={2}
              maxLength={300}
              placeholder="e.g. Shipper cancelled"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
            />
            <span className="flex flex-wrap gap-1.5">
              {REMOVAL_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  className="cursor-pointer rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[12px] text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                  onClick={() => {
                    setReason(r);
                    setError(null);
                  }}
                >
                  {r}
                </button>
              ))}
            </span>
            <span className={HINT}>
              This sailing is {SAILING_STAGE_LABEL[stageOf(sailing!)].toLowerCase()}: a shipment leaves it only with a reason. Cargo left behind that sails later is better moved to its next sailing than removed.
            </span>
          </label>
        ) : (
          <p className="m-0 text-[13px] text-slate-700">{several ? "Their" : "Its"} cargo leaves the box&apos;s figures at once.</p>
        )}
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
