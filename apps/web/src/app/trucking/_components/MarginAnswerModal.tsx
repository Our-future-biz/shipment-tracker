"use client";

import { useState } from "react";
import { Input, Modal, type GetRef } from "antd";
import { btnDefault, btnPrimary } from "@/components/buttons";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import type { TruckingApprovalMargin } from "@/hooks/useTruckingApprovals";
import { actionReasonOk, MAX_ACTION_REASON, MIN_ACTION_REASON } from "@/lib/managerActions";
import { HINT } from "@/styles/ui";
import { marginFigures } from "../_lib/marginAnswer";

interface MarginAnswerModalProps {
  /** The consignment's number */
  name: string;
  figures: TruckingApprovalMargin;
  /** Why it was refused already, while that refusal stands: it can still be approved */
  refused?: string;
  onClose: () => void;
  /** Rejects to keep the dialog open with the reason typed (the caller reports the error). */
  onAnswer: (answer: "approve" | "refuse", reason: string) => Promise<unknown>;
}

// A manager's answer to a margin below the floor, with what it is answered by (Owl Council 4, F7): approved, or
// "Not at this price". One reason serves both. The same dialog on Trucking → Managers → Approvals and on the consignment.
export const MarginAnswerModal = ({ name, figures, refused, onClose, onAnswer }: MarginAnswerModalProps) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const focus = useFocusOnOpen<GetRef<typeof Input.TextArea>>();
  const ready = actionReasonOk(reason);

  const handleAnswer = async (answer: "approve" | "refuse") => {
    setBusy(true);
    try {
      await onAnswer(answer, reason.trim());
      onClose();
    } catch {
      // Reported by the caller; the reason stays for another try.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`Margin of ${name}`}
      onCancel={onClose}
      destroyOnHidden
      afterOpenChange={focus.afterOpenChange}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnDefault} disabled={!ready || busy || !!refused} onClick={() => void handleAnswer("refuse")}>
            Not at this price
          </button>
          <button type="button" className={btnPrimary} disabled={!ready || busy} onClick={() => void handleAnswer("approve")}>
            Approve margin
          </button>
        </div>
      }
    >
      <dl className="m-0 mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-slate-50 px-3 py-2 text-[13px]">
        {marginFigures(figures).map(({ label, value, low }) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className={`m-0 text-right tabular-nums ${low ? "font-semibold text-red-600" : "text-slate-900"}`}>{value}</dd>
          </div>
        ))}
      </dl>
      {refused && <p className="m-0 mb-2 rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-800">{refused}</p>}
      <p className="m-0 mb-2 text-[13px] text-slate-600">
        Approving lets the transport order go out at this margin. “Not at this price” keeps it stopped until the price is better or the desk asks again. Whoever booked it is told either way, with your reason.
      </p>
      <Input.TextArea ref={focus.ref} aria-label="Reason (required)" autoSize={{ minRows: 3, maxRows: 6 }} maxLength={500} placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {!ready && reason.trim() !== "" && <p className={`mb-0 mt-1 ${HINT}`}>{reason.trim().length < MIN_ACTION_REASON ? `At least ${MIN_ACTION_REASON}` : `At most ${MAX_ACTION_REASON}`} characters</p>}
    </Modal>
  );
};
