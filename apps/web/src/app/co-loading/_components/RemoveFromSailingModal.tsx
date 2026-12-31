"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useSailingNotices } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { REMOVAL_REASONS, removalNeedsReason } from "../_lib/loadState";
import { sailedToldWords } from "../_lib/sailingLog";
import { SAILING_STAGE_LABEL, sailingTitle, stageHasLeft, stageOf } from "../_lib/sailings";

interface RemoveFromSailingModalProps {
  open: boolean;
  onClose: () => void;
  /** The sailing the shipments are taken off: its stage decides whether the reason is asked. */
  sailing: { id: string; vessel: string; voyage: string; stage?: string | null } | null;
  /** The shipments taken off: off a sailing that has left, the ones whose customer was told "sailed" are named. */
  shipmentIds: readonly string[];
  /** What is taken off, in words: "CZLCL00000299", "3 shipments". */
  what: string;
  /** More than one shipment: the wording follows. */
  several?: boolean;
  /** Those that left the sailing while the dialog was open, in words: once none is left, nothing can be removed. */
  leftMeanwhile?: string | null;
  removing: boolean;
  /**
   * Takes them off; the reason only when the sailing asks for one, and whether to take them off the
   * sailing's Master Job too (the tick, on by default). A refusal is shown in the server's words.
   */
  onRemove: (reason: string | undefined, leaveMasterJob: boolean) => Promise<void>;
}

// "Remove from sailing". An Open sailing lets a shipment go with one click, as before. Once the
// sailing is closed for cargo or has left, the reason is asked and kept in its history (Owl Council
// 2, C11): a shipment leaving a closed box is what a customer or a co-loader asks about later. A
// shipment that leaves the box leaves its Master Job too, unless unticked (Test Council S1-01,
// S2-06): on it, it would get the box's ATD, Master B/L and dates and keep its share of the box's costs.
// Taken off, it gives back what the box gave it, its departure too; off a sailing that has left, one
// in no Master Job gives back the day the sailing left (Review R1-M1, R1-m7).
export function RemoveFromSailingModal({ open, onClose, sailing, shipmentIds, what, several = false, leftMeanwhile = null, removing, onRemove }: RemoveFromSailingModalProps) {
  const [reason, setReason] = useState("");
  const [leaveMasterJob, setLeaveMasterJob] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setLeaveMasterJob(true);
    setError(null);
  }, [open]);
  const noneLeft = !!leftMeanwhile && shipmentIds.length === 0;
  const asks = !!sailing && removalNeedsReason(sailing);
  const name = sailing ? sailingTitle(sailing) : "the sailing";
  // Read only for a sailing that has left, while the dialog is open. A warning: it holds nothing up.
  const { notices, isError: noticesFailed } = useSailingNotices(open && sailing && stageHasLeft(sailing) ? sailing.id : "");
  const told = sailedToldWords(notices, shipmentIds, noticesFailed);

  const handleRemove = async () => {
    if (asks && !reason.trim()) return setError(several ? "Say why the shipments are taken off." : "Say why the shipment is taken off.");
    try {
      await onRemove(asks ? reason.trim() : undefined, leaveMasterJob);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={removing ? () => undefined : onClose}
      title={noneLeft ? `Remove from ${name}` : `Remove ${what} from ${name}?`}
      subtitle={`The sailing's history keeps who took ${several ? "them" : "it"} off${asks ? " and why" : ""}. ${several ? "They" : "It"} can be linked again, to this sailing or another.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={removing}>
            {noneLeft ? "Close" : several ? "Keep them" : "Keep it"}
          </Button>
          <Button danger type="primary" loading={removing} disabled={noneLeft} onClick={handleRemove}>
            Remove
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {leftMeanwhile && (
          <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            {leftMeanwhile}
          </p>
        )}
        {told && (
          <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            {told}
          </p>
        )}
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
        <div className="flex flex-col gap-1">
          <Checkbox checked={leaveMasterJob} onChange={(e) => setLeaveMasterJob(e.target.checked)}>
            Take {several ? "them" : "it"} off this sailing&apos;s Master Job, if {several ? "they are" : "it is"} on it
          </Checkbox>
          <span className={HINT}>
            On it, {several ? "they" : "it"} would get the box&apos;s departure, Master B/L and dates and keep a share of its costs. Taken off, {several ? "they give" : "it gives"} back what the box gave {several ? "them" : "it"}: {several ? "their" : "its"} departure (ATD) too, and the box&apos;s vessel, dates, container and Master B/L where they are still the box&apos;s.
            {sailing && stageHasLeft(sailing) ? ` The sailing has left: ${several ? "one in no Master Job gives" : "in no Master Job, it gives"} back the day the sailing left as its ATD too.` : ""}
          </span>
        </div>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
