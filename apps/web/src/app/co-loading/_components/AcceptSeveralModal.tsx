"use client";

import { HINT } from "@/styles/ui";
import { InChargeField, useInCharge } from "./AcceptWith";
import { AnswerSeveralModal, type ToAnswer } from "./AnswerSeveralModal";

export interface ToAccept extends ToAnswer {
  /** Its updatedAt as the page showed it. */
  expected: string;
}

interface AcceptSeveralModalProps {
  /** null while the dialog is closed. */
  items: ToAccept[] | null;
  coordinatorIds: readonly string[];
  accept: (item: ToAccept, personInCharge: string) => Promise<{ jobNumber: string }>;
  /** Reads the lists again, once after the last of them. */
  refresh: () => Promise<unknown>;
  onClose: () => void;
}

// Accepts the ticked bookings of a handling agent. One whose party matched in screening is left waiting, for a manager.
export function AcceptSeveralModal({ items, coordinatorIds, accept, refresh, onClose }: AcceptSeveralModalProps) {
  const inCharge = useInCharge(coordinatorIds, items);
  const n = items?.length ?? 0;
  return (
    <AnswerSeveralModal
      items={items}
      title={n === 1 ? "Accept this booking?" : `Accept ${n} bookings?`}
      subtitle="Each becomes a shipment of its own."
      verb="Accept"
      did="accepted"
      answer={async (item) => (await accept(item, inCharge.value)).jobNumber}
      refresh={refresh}
      onClose={onClose}
      leftHint="Answer them one by one."
    >
      <InChargeField id="accept-several-person" inCharge={inCharge} />
      <p className={`${HINT} m-0`}>One whose party matched in sanctions screening is left waiting: a manager answers it on its own.</p>
    </AnswerSeveralModal>
  );
}
