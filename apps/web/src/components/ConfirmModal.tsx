"use client";

import { Modal, Button } from "antd";
import { isSecondClick, swallowSecondClick } from "@/lib/swallowSecondClick";
import { MODAL_TITLE } from "@/styles/ui";

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  /** Esc and a click beside it, where they are not the same as the second button; onClose otherwise. */
  onDismiss?: () => void;
  onConfirm: () => void;
  /** Text, or text with a part marked out (a bold reference). */
  title: React.ReactNode;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  /** Greys the second button while onClose does nothing: what was confirmed runs and can't be stopped. */
  cancelDisabled?: boolean;
  /** Asked for with the confirmation (a date), under the description. */
  children?: React.ReactNode;
  /** Wider than the usual 380px, for a title that should stay on one line. */
  width?: number;
}

export function ConfirmModal({
  open,
  onClose,
  onDismiss = onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  loading = false,
  cancelDisabled = false,
  width = 380,
  children,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onCancel={(e) => {
        if (!isSecondClick(e)) onDismiss();
      }}
      footer={null}
      width={width}
      closable={false}
      destroyOnHidden
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0 ${
            danger ? "bg-red-100" : "bg-indigo-100"
          }`}
        >
          {danger ? "\u26A0\uFE0F" : "\u2139\uFE0F"}
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <div className={`${MODAL_TITLE} mb-1`}>
            {title}
          </div>
          <div className="text-[13px] text-slate-700 leading-relaxed">{description}</div>
          {children}
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-5">
        <Button
          disabled={cancelDisabled}
          onClick={() => {
            swallowSecondClick();
            onClose();
          }}
        >
          {cancelLabel}
        </Button>
        <Button
          type="primary"
          danger={danger}
          onClick={() => {
            swallowSecondClick();
            onConfirm();
          }}
          loading={loading}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
