"use client";

import { useState } from "react";
import { Alert, Input, Modal, Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { apiErrorMessage } from "@/lib/api";
import type { TripChargesRequest, TripDetail } from "@/hooks/useTruckingConsignments";
import { HINT } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { chargesDraft, chargesProblems, chargesRequest, type ChargesDraft } from "../../_lib/tripCharges";

interface TripChargesModalProps {
  trip: TripDetail;
  onClose: () => void;
  onSave: (req: TripChargesRequest) => Promise<unknown>;
}

const CURRENCIES = [
  { value: "CZK", label: "CZK" },
  { value: "EUR", label: "EUR" },
];

// A manager records what a truck that did not run as booked costs (Owl Council 3, R7 · H6): a cancelled
// trip - what the haulier invoices instead of its price - or a return after loading - what it invoices
// on top - and what the customer is charged. Empty = nothing.
export const TripChargesModal = ({ trip, onClose, onSave }: TripChargesModalProps) => {
  const [draft, setDraft] = useState<ChargesDraft>(() => chargesDraft(trip));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = trip.status === "CANCELLED" ? "CANCELLED" : "RETURNED";
  const problems = chargesProblems(draft, kind, trip.buy?.currency ?? null);
  const set = <K extends keyof ChargesDraft>(k: K, v: ChargesDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const handleOk = async () => {
    if (problems.length) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(chargesRequest(draft, trip.version));
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`${kind === "CANCELLED" ? "Cancellation charges" : "Return charges"} · ${trip.ref}`}
      okText="Save charges"
      okButtonProps={{ disabled: problems.length > 0 }}
      confirmLoading={busy}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        <p className={`m-0 ${HINT}`}>
          {kind === "CANCELLED"
            ? `What ${trip.haulierName} invoices for the cancelled truck instead of its price, and what the customer is charged. The haulier's invoice is matched against it.`
            : `What ${trip.haulierName} invoices on top of its price for taking the goods back, and what the customer is charged.`}{" "}
          Leave an amount empty for nothing.
        </p>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <TruckingField label="The haulier invoices">
            <DecimalInput aria-label="The haulier's charge" min={0} value={draft.haulierAmount} onChange={(v) => set("haulierAmount", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="Currency">
            <Select aria-label="The haulier's charge currency" options={CURRENCIES} value={draft.haulierCurrency} onChange={(v) => set("haulierCurrency", v)} />
          </TruckingField>
          <TruckingField label="We charge the customer">
            <DecimalInput aria-label="The customer's charge" min={0} value={draft.customerAmount} onChange={(v) => set("customerAmount", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="Currency">
            <Select aria-label="The customer's charge currency" options={CURRENCIES} value={draft.customerCurrency} onChange={(v) => set("customerCurrency", v)} />
          </TruckingField>
        </div>
        <TruckingField label="Reason">
          <Input.TextArea aria-label="Reason for the charges" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} value={draft.reason} onChange={(e) => set("reason", e.target.value)} />
        </TruckingField>
        {problems.length > 0 && (draft.reason || draft.haulierAmount !== null || draft.customerAmount !== null) && (
          <Alert type="info" showIcon message={problems.join(" · ")} />
        )}
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
};
