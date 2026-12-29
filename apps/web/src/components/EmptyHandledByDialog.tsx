"use client";

import { ConfirmModal } from "@/components/ConfirmModal";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { nameOf } from "@/lib/personNames";
import { emptiedHandledByText } from "@/lib/handledBy";

interface EmptyHandledByDialogProps {
  /** The shipment, or the master job. */
  job: { personInCharge?: string | null; holidayCover?: string | null };
  /** Its number. */
  reference: string | null | undefined;
  /** What its people alone may change, where that is not its details (emptiedHandledByText). */
  what?: string;
  onClose: () => void;
  onConfirm: () => void;
}

/** Asked before Handled By is emptied, in the shipments list, on the shipment's page and on the master job's: one click on its cross saved it at once. */
export function EmptyHandledByDialog({ job, reference, what, onClose, onConfirm }: EmptyHandledByDialogProps) {
  const names = usePeopleNames();
  return (
    <ConfirmModal
      open
      width={460}
      title={`Take ${nameOf(job.personInCharge, names)} out of Handled By?`}
      description={`${reference ?? "The shipment"}: ${emptiedHandledByText(nameOf(job.holidayCover, names), what)}`}
      confirmLabel="Leave it empty"
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
