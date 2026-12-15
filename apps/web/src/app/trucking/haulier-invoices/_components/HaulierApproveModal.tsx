"use client";

import { useState } from "react";
import { Alert, Input, Modal, Radio, Select } from "antd";
import { apiErrorMessage } from "@/lib/api";
import type { HaulierInvoice } from "@/hooks/useTruckingMoney";
import { HINT } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { aboveExpected, approveHint, DIFFERENCE_ACTION_TEXT, RECHARGE_CODE_OPTIONS, RECHARGE_TWICE_WARNING, type DifferenceAction } from "../../_lib/haulierInvoices";
import { formatMoney } from "../../_lib/tariffs";

interface HaulierApproveModalProps {
  invoice: HaulierInvoice;
  onClose: () => void;
  onApprove: (req: { reason: string; difference?: { action: DifferenceAction; chargeCode?: string | null } }) => Promise<unknown>;
}

// A manager approves a haulier invoice with a reason. When it asks more than expected, who carries
// that is decided here (Owl Council 3, F8): recharged to the customer under its charge code, claimed
// back from the haulier, or absorbed.
export const HaulierApproveModal = ({ invoice, onClose, onApprove }: HaulierApproveModalProps) => {
  // A credit note is approved without a difference: the server never reads one for it (TRC-2223).
  const above = invoice.kind === "CREDIT_NOTE" ? 0 : aboveExpected(invoice.lines);
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<DifferenceAction | null>(null);
  const [chargeCode, setChargeCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing =
    reason.trim().length < 3 ? "Give the reason" : above > 0 && !action ? "Say who carries what is above the expected cost" : action === "RECHARGE" && !chargeCode ? "Choose the charge code" : null;

  const handleOk = async () => {
    if (missing) return;
    setBusy(true);
    setError(null);
    try {
      await onApprove({ reason: reason.trim(), ...(above > 0 && action ? { difference: { action, chargeCode: action === "RECHARGE" ? chargeCode : null } } : {}) });
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Approve ${invoice.invoiceNumber}`} okText="Approve invoice" okButtonProps={{ disabled: !!missing }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <p className={`m-0 ${HINT}`}>{approveHint(invoice)}</p>
        {above > 0 && (
          <TruckingField label={`${formatMoney(above, invoice.currency)} above the expected cost — who carries it?`}>
            <Radio.Group
              aria-label="Who carries what is above the expected cost"
              value={action}
              onChange={(e) => setAction(e.target.value as DifferenceAction)}
              options={(Object.keys(DIFFERENCE_ACTION_TEXT) as DifferenceAction[]).map((k) => ({ value: k, label: DIFFERENCE_ACTION_TEXT[k] }))}
            />
          </TruckingField>
        )}
        {above > 0 && action === "RECHARGE" && (
          <TruckingField label="Charge code on the customer's invoice">
            <Select aria-label="Charge code" placeholder="Choose" value={chargeCode} options={RECHARGE_CODE_OPTIONS} onChange={setChargeCode} />
          </TruckingField>
        )}
        {/* The same waiting or redelivery may be on the customer already, charged on the consignment's exception (Test Council S11-09). */}
        {above > 0 && action === "RECHARGE" && <Alert type="warning" showIcon message={RECHARGE_TWICE_WARNING} />}
        {above > 0 && action === "CLAIM" && <p className={`m-0 ${HINT}`}>The invoice is approved as it is, and Needs attention asks for the haulier&apos;s credit note on each job.</p>}
        <TruckingField label="Reason">
          <Input.TextArea aria-label="Reason" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </TruckingField>
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
};
