"use client";

import { useState } from "react";
import { Checkbox, Input, Modal, Radio } from "antd";
import type { TripCancelCause, TripDetail } from "@/hooks/useTruckingConsignments";
import { HINT } from "@/styles/ui";
import { TERMS } from "../../_lib/glossary";
import { TRIP_CANCEL_CAUSES, defaultCancelCause } from "../../_lib/consignments";
import { NO_SHOW_ON_SWAP } from "../../_lib/exceptions";

interface TripCancelModalProps {
  trip: TripDetail;
  /** Swap: the haulier is taken off and the consignment planned again with another one */
  swap: boolean;
  onClose: () => void;
  /** Rejects to keep the dialog open with what was typed (the caller reports the error). */
  onSubmit: (req: { reason: string; cause: TripCancelCause; swap: boolean; noShow?: boolean }) => Promise<unknown>;
}

// Cancel a trip or swap its haulier before the pick-up (Owl Council 3, M2 · R6, D7): any dispatcher,
// with the reason and why - "The haulier let us down" counts on the haulier's scorecard.
export const TripCancelModal = ({ trip, swap, onClose, onSubmit }: TripCancelModalProps) => {
  const [cause, setCause] = useState<TripCancelCause | null>(defaultCancelCause(trip));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = !!cause && reason.trim().length >= 3;
  const sent = !!trip.transportOrder?.sentAt;
  // The haulier did not come (Test Council S9-04): recorded with this swap or cancel, on this trip - so it can
  // never land on the haulier that replaces it. Offered for a full truck whose order went out, with cause Haulier.
  const [noShow, setNoShow] = useState(false);
  const noShowOffered = trip.kind === "FTL" && sent && cause === "HAULIER";

  const handleOk = async () => {
    if (!cause) return;
    setBusy(true);
    try {
      await onSubmit({ reason: reason.trim(), cause, swap, ...(noShowOffered && noShow ? { noShow: true } : {}) });
      onClose();
    } catch {
      // Reported by the caller; what was typed stays for another try.
    } finally {
      setBusy(false);
    }
  };

  const what =
    trip.kind === "FTL"
      ? swap
        ? `${trip.haulierName} is taken off and the trip cancelled; its consignment goes back to Booked and you plan it with the next haulier.`
        : "The trip is cancelled and its consignment goes back to Booked, to be planned again."
      : "The trip is cancelled and its legs go back to the planning board.";

  return (
    <Modal
      open
      title={swap ? `Swap the haulier of ${trip.ref}` : `Cancel trip ${trip.ref}`}
      okText={swap ? "Take the haulier off" : "Cancel trip"}
      okButtonProps={{ danger: true, disabled: !ready }}
      confirmLoading={busy}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate-600">
          {what} {sent ? `Tell ${trip.haulierName} yourself: the ${TERMS.transportOrder.toLowerCase()} went out and its link stops working. ` : ""}
          The reason and why are logged.
        </p>
        <div>
          <div className="mb-1 text-[13px] font-semibold text-slate-700">Why</div>
          <Radio.Group value={cause} onChange={(e) => setCause(e.target.value as TripCancelCause)} className="flex flex-col gap-1" aria-label="Why">
            {TRIP_CANCEL_CAUSES.map((c) => (
              <Radio key={c.value} value={c.value}>
                <span className="text-[13px] font-medium">{c.label}</span> <span className={HINT}>— {c.hint}</span>
              </Radio>
            ))}
          </Radio.Group>
        </div>
        {noShowOffered && (
          <div className="flex flex-col gap-1">
            <Checkbox checked={noShow} onChange={(e) => setNoShow(e.target.checked)}>
              {NO_SHOW_ON_SWAP.label}
            </Checkbox>
            <span className={HINT}>{NO_SHOW_ON_SWAP.hint}</span>
          </div>
        )}
        <Input.TextArea
          aria-label="Reason (required)"
          autoSize={{ minRows: 3, maxRows: 6 }}
          maxLength={500}
          placeholder="Reason (required)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Modal>
  );
};
