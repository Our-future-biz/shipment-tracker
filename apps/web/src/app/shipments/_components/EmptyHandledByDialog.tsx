"use client";

import { ConfirmModal } from "@/components/ConfirmModal";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import type { ShipmentItem } from "@/hooks/useShipments";
import { nameOf } from "@/lib/personNames";
import { emptiedHandledByText } from "../_lib/handledBy";

interface EmptyHandledByDialogProps {
  shipment: ShipmentItem;
  onClose: () => void;
  onConfirm: () => void;
}

/** Asked before Handled By is emptied, in the list and on the shipment's page: one click on its cross saved it at once. */
export function EmptyHandledByDialog({ shipment, onClose, onConfirm }: EmptyHandledByDialogProps) {
  const names = usePeopleNames();
  return (
    <ConfirmModal
      open
      width={460}
      title={`Take ${nameOf(shipment.personInCharge, names)} out of Handled By?`}
      description={`${shipment.jobNumber ?? "The shipment"}: ${emptiedHandledByText(nameOf(shipment.holidayCover, names))}`}
      confirmLabel="Leave it empty"
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
