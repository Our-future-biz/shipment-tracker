"use client";

import { useState } from "react";
import { Alert, Button, Input, Modal } from "antd";
import { apiErrorMessage } from "@/lib/api";
import type { TripDetail, TripReprice } from "@/hooks/useTruckingConsignments";
import { HINT } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { TruckingPriceFields } from "../../_components/TruckingPriceFields";
import { sentence } from "../../_lib/format";
import { priceFormOf, priceInput, priceProblems, tripPriceReasonAsked, tripPriceReasonProblem, type PriceForm } from "../../_lib/planning";
import { formatMoney } from "../../_lib/tariffs";

interface TripPriceModalProps {
  trip: TripDetail;
  onClose: () => void;
  /** Rejects to keep the dialog open. */
  onSave: (req: TripReprice) => Promise<unknown>;
}

// The buy price of an LTL trip changed: the haulier's tariff again, or an agreed price. Once the transport order went
// out it is a manager's, with a reason of its own (the server's buy-price lock, lib/buyPriceLock).
export const TripPriceModal = ({ trip, onClose, onSave }: TripPriceModalProps) => {
  const [price, setPrice] = useState<PriceForm>(() => priceFormOf(trip.buy));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const reasonAsked = tripPriceReasonAsked(trip);
  const reasonProblem = reasonAsked ? tripPriceReasonProblem(reason) : null;
  const problems = [...priceProblems(price), ...(reasonProblem ? [reasonProblem] : [])];

  const handleSave = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      await onSave({ price: priceInput(price), ...(reasonAsked ? { reason: reason.trim() } : {}) });
      onClose();
    } catch (e) {
      setRefusal(`Not saved — ${sentence(apiErrorMessage(e))}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Buy price · ${trip.ref}`} width={640} onCancel={busy ? undefined : onClose} maskClosable={false} footer={null} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate-600">What {trip.haulierName} is paid for this trip, shared again over its legs. It can no longer change once the trip is on a haulier invoice.</p>
        {trip.buy && (
          <div className={HINT}>
            Now: {formatMoney(trip.buy.total, trip.buy.currency)} ({trip.buy.source === "MANUAL" ? "agreed" : trip.buy.tariffName})
          </div>
        )}
        <TruckingField label="Price">
          <TruckingPriceFields value={price} onChange={setPrice} />
        </TruckingField>
        {reasonAsked && (
          <TruckingField label="Why it changes after the order went out" hint="The haulier already has the order: only a manager may change its price. Kept in the history.">
            <Input.TextArea aria-label="Why it changes after the order went out" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </TruckingField>
        )}
        {problems.length > 0 && (
          <div className="text-[12px] text-amber-700">
            <span className="font-semibold">Still needed: </span>
            {problems.join(" · ")}
          </div>
        )}
        {refusal && <Alert type="error" showIcon message={refusal} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="primary" onClick={handleSave} loading={busy} disabled={problems.length > 0}>
            Save price
          </Button>
        </div>
      </div>
    </Modal>
  );
};
