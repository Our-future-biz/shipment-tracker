"use client";

import { useState } from "react";
import { Button, Input, Modal, type GetRef } from "antd";
import Link from "next/link";
import { useHaulierOpenWork } from "@/hooks/useTruckingManagersHauliers";
import { formatDate } from "@/lib/date";
import { LABEL_TEXT, LINK, MODAL_TITLE, REF } from "@/styles/ui";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { TRIP_STATUS_CHIP } from "../../_lib/consignments";

const MIN_REASON = 3;
const MAX_REASON = 500;

interface HaulierBlockDialogProps {
  open: boolean;
  customerId: string;
  /** Block or unblock: the words and the button follow it. */
  mode: "block" | "unblock";
  companyName: string;
  loading: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

/** What a block leaves running (Council Outlay 16, F3, D25): the trips to take away by hand, if they should not run on. */
function OpenWork({ customerId }: { customerId: string }) {
  const { work, isError } = useHaulierOpenWork(customerId);
  if (isError) return <p className="m-0 mb-3 text-[13px] text-amber-700">Its open trips could not be read: check the Trips tab.</p>;
  if (!work) return <p className="m-0 mb-3 text-[13px] text-slate-500">Reading its open trips…</p>;
  if (!work.length) return <p className="m-0 mb-3 text-[13px] text-slate-600">It has no open trip or partner delivery.</p>;
  const running = work.filter((w) => w.runsOn).length;
  const stopped = work.length - running;
  return (
    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-slate-700">
      <p className="m-0">
        {running > 0 && (
          <>
            <b>{running === 1 ? "1 open job runs on" : `${running} open jobs run on`}.</b> The haulier keeps the portal until they are done, and their links. An order changed now cannot be sent to it
            again.{" "}
          </>
        )}
        {stopped > 0 && (
          <>
            <b>{stopped === 1 ? "1 is not confirmed" : `${stopped} are not confirmed`}</b> and can no longer be: give {stopped === 1 ? "it" : "them"} to another haulier.
          </>
        )}
      </p>
      <ul className="m-0 mt-1.5 max-h-[160px] list-none overflow-y-auto p-0">
        {work.map((w) => (
          <li key={w.href} className="flex flex-wrap gap-x-2">
            <Link href={w.href} target="_blank" className={`${REF} ${LINK}`}>
              {w.ref}
            </Link>
            <span className="text-slate-600">
              {w.status ? `${TRIP_STATUS_CHIP[w.status].label}, pick-up` : "Partner delivery, due"} {formatDate(w.day)}
              {!w.runsOn && <b className="text-amber-700"> · not confirmed</b>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Block… / Unblock… with the reason the log keeps; laid out like ConfirmModal, with a required reason.
export const HaulierBlockDialog = ({ open, customerId, mode, companyName, loading, onClose, onConfirm }: HaulierBlockDialogProps) => {
  const [reason, setReason] = useState("");
  const focus = useFocusOnOpen<GetRef<typeof Input.TextArea>>();
  const trimmed = reason.trim();
  const valid = trimmed.length >= MIN_REASON && trimmed.length <= MAX_REASON;
  const block = mode === "block";

  return (
    <Modal open={open} onCancel={loading ? undefined : onClose} footer={null} width={440} closable={false} destroyOnHidden afterClose={() => setReason("")} afterOpenChange={focus.afterOpenChange}>
      <div className="flex items-start gap-3">
        <div className={`w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0 ${block ? "bg-red-100" : "bg-indigo-100"}`}>
          {block ? "⛔" : "ℹ️"}
        </div>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className={`${MODAL_TITLE} mb-1`}>{block ? `Block ${companyName}?` : `Unblock ${companyName}?`}</div>
          <div className="text-[13px] text-slate-600 leading-relaxed mb-3">
            {block
              ? "A blocked haulier takes no new trip or order until a manager unblocks it."
              : "The haulier can be put on trips again, unless its insurance, licence or VAT status still blocks it."}
          </div>
          {block && open && <OpenWork customerId={customerId} />}
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Reason (required)</span>
            <Input.TextArea
              aria-label={block ? "Reason for blocking" : "Reason for unblocking"}
              ref={focus.ref}
              autoSize={{ minRows: 3, maxRows: 8 }}
              maxLength={MAX_REASON}
              showCount
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-5">
        <Button onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button type="primary" danger={block} disabled={!valid} loading={loading} onClick={() => onConfirm(trimmed)}>
          {block ? "Block haulier" : "Unblock haulier"}
        </Button>
      </div>
    </Modal>
  );
};
