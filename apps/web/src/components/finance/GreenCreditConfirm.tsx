"use client";

import { useEffect, useRef } from "react";
import { CreditWarningLines, useCreditWarningView } from "@/components/finance/CreditWarning";
import { WarningConfirm } from "@/components/finance/ReleasePaymentWarning";

/** "Set Credit Check to Green?" while the customer has a credit warning, on the shipment and in the Shipments list: a warning, never a stop. */
export function GreenCreditConfirm({ open, lines, onConfirm, onClose }: { open: boolean; lines: string[]; onConfirm: () => void; onClose: () => void }) {
  return (
    <WarningConfirm
      open={open}
      width={480}
      title="Set Credit Check to Green?"
      description="The customer has a credit warning."
      confirmLabel="Set Green"
      warnedLabel="Set Green anyway"
      warned
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <CreditWarningLines lines={lines} />
    </WarningConfirm>
  );
}

/**
 * Green chosen in the Shipments list, where no row reads its customer's credit beforehand: it is read now, and
 * asked about only when there is a warning. Without one Green is set as chosen; so it is when the credit could not
 * be read, as on the shipment (`onConfirm` is told).
 */
export function GreenCreditCheck({ customerId, onConfirm, onClose }: { customerId: string; onConfirm: (unread: boolean) => void; onClose: () => void }) {
  const credit = useCreditWarningView(customerId);
  const settled = useRef(false);
  const warned = credit.lines.length > 0;
  const passes = !credit.isLoading && !warned;
  useEffect(() => {
    if (!passes || settled.current) return;
    settled.current = true;
    onConfirm(credit.isError);
  }, [passes, credit.isError, onConfirm]);
  return <GreenCreditConfirm open={!credit.isLoading && warned} lines={credit.lines} onConfirm={() => onConfirm(false)} onClose={onClose} />;
}
