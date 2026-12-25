import { ConfirmModal } from "@/components/ConfirmModal";

interface LinkCancelledConfirmProps {
  /** The cancelled shipments among those to link; null: nothing is asked. */
  jobNumbers: string[] | null;
  /** The master job they would go on: "MCZCONSOL00000007", "the new master job". */
  target: string;
  onClose: () => void;
  onConfirm: () => void;
}

/** Before a cancelled shipment goes on a master job (the owner's decision, 25 Dec 2026: only after a confirmation). */
export function LinkCancelledConfirm({ jobNumbers, target, onClose, onConfirm }: LinkCancelledConfirmProps) {
  const one = jobNumbers?.length === 1;
  return (
    <ConfirmModal
      open={!!jobNumbers}
      title={one ? "Link a cancelled shipment?" : "Link cancelled shipments?"}
      description={`${jobNumbers?.join(", ") ?? ""} ${one ? "is cancelled. On" : "are cancelled. On"} ${target} ${one ? "it is" : "they are"} marked Cancelled and not counted.`}
      confirmLabel="Link anyway"
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
