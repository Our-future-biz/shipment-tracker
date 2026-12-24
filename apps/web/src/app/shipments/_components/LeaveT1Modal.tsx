"use client";

import { ConfirmModal } from "@/components/ConfirmModal";

interface LeaveT1ModalProps {
  office: string;
  /** The procedure picked instead of T1; "" when it is cleared. */
  procedure: string;
  onConfirm: () => void;
  onClose: () => void;
}

/** Asked before the Customs Procedure leaves T1: the server then clears the Customs Office, and T1 picked again does not bring it back. */
export function LeaveT1Modal({ office, procedure, onConfirm, onClose }: LeaveT1ModalProps) {
  return (
    <ConfirmModal
      open
      danger
      title={procedure ? `Change T1 to ${procedure}?` : "Clear the Customs Procedure?"}
      description={`The Customs Office ${office} will be removed: only T1 names one. Going back to T1 does not bring it back, it has to be chosen again.`}
      confirmLabel="Change and remove the office"
      cancelLabel="Keep T1"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
