import { ConfirmModal } from "@/components/ConfirmModal";

interface LinkShortShippedConfirmProps {
  /** The shipments to link that did not sail in the master job's container; null: nothing is asked. */
  jobNumbers: string[] | null;
  /** The master job they would go on: "MCZCONSOL00000007". */
  target: string;
  onClose: () => void;
  onConfirm: () => void;
}

/** Before a Short-shipped shipment goes on its sailing's master job (the owner's decision: only after a confirmation). */
export function LinkShortShippedConfirm({ jobNumbers, target, onClose, onConfirm }: LinkShortShippedConfirmProps) {
  const one = jobNumbers?.length === 1;
  return (
    <ConfirmModal
      open={!!jobNumbers}
      title={one ? "Link a Short-shipped shipment?" : "Link Short-shipped shipments?"}
      description={`${jobNumbers?.join(", ") ?? ""} did not sail in the container of ${target}. ${one ? "It keeps its" : "They keep their"} own vessel, dates and closings, but ${one ? "takes" : "take"} the Master B/L and ${one ? "shares" : "share"} the costs.`}
      confirmLabel="Link anyway"
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
