"use client";

import { useEffect, useRef } from "react";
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
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  /** Greys the second button while onClose does nothing: what was confirmed runs and can't be stopped. */
  cancelDisabled?: boolean;
  /** Asked for with the confirmation (a date), under the description. */
  children?: React.ReactNode;
  /** Once it is closed and antd gave the focus back: for a dialog opened from a menu, whose item is gone by then. */
  afterClose?: () => void;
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
  afterClose,
}: ConfirmModalProps) {
  // The dialog hears Esc only once its opening animation is over and it has the focus (0.35 s): one pressed
  // sooner was lost (MJ30 N6). Until then it is heard here.
  const opened = useRef(false);
  // When it opened: the second click of the double-click that opened it must not close it (isSecondClick).
  const openedAt = useRef(0);
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    dismiss.current = onDismiss;
  });
  useEffect(() => {
    if (!open) return;
    openedAt.current = performance.now();
    opened.current = false;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || opened.current) return;
      e.preventDefault();
      e.stopPropagation();
      dismiss.current();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open]);

  return (
    <Modal
      open={open}
      onCancel={(e) => {
        if (!isSecondClick(e, performance.now() - openedAt.current)) onDismiss();
      }}
      afterOpenChange={(isOpen) => {
        opened.current = isOpen;
      }}
      afterClose={afterClose}
      // The dialog's own title, so a screen reader names the dialog by it. The icon hangs into the text's
      // margin under it, as the text starts right below the title.
      title={
        <span className="flex items-start gap-3">
          <span
            aria-hidden
            className={`-mb-3 w-9 h-9 rounded-full flex items-center justify-center text-base font-normal shrink-0 ${
              danger ? "bg-red-100" : "bg-indigo-100"
            }`}
          >
            {danger ? "\u26A0\uFE0F" : "\u2139\uFE0F"}
          </span>
          <span className={`${MODAL_TITLE} min-w-0 [overflow-wrap:anywhere]`}>{title}</span>
        </span>
      }
      classNames={{ header: "!mb-1" }}
      footer={null}
      width={width}
      closable={false}
      destroyOnHidden
    >
      <div className="min-w-0 pl-12 [overflow-wrap:anywhere]">
        <div className="text-[13px] text-slate-700 leading-relaxed">{description}</div>
        {children}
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
