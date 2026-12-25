import { ConfirmModal } from "@/components/ConfirmModal";

/** Before a cancelled shipment's position goes into a container (the owner's decision, 25 Dec 2026: linked only after a confirmation). */
export function CancelledConfirm({ open, refs, loading, onClose, onConfirm }: { open: boolean; refs: string[]; loading: boolean; onClose: () => void; onConfirm: () => void }) {
  const one = refs.length === 1;
  return (
    <ConfirmModal
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title={one ? "Add a cancelled shipment?" : "Add cancelled shipments?"}
      description={`${refs.join(", ")} ${one ? "belongs to a cancelled shipment" : "belong to cancelled shipments"}. In the container ${one ? "it is" : "they are"} marked Cancelled and not counted, unless the cargo is in it.`}
      confirmLabel="Add anyway"
      loading={loading}
    />
  );
}
