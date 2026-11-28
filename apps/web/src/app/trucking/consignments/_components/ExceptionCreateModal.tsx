"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input, InputNumber, Modal, Radio, Select } from "antd";
import { api } from "@/lib/api";
import { DecimalInput } from "@/components/DecimalInput";
import type { ExceptionCause, ExceptionCreate, ExceptionCurrency, ExceptionKind, FailedReason } from "@/hooks/useTruckingControl";
import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import { CAUSE_LABELS, EXCEPTION_KIND_LABELS, FAILED_REASON_LABELS, PIECE_KINDS, exceptionDraftProblems, noShowState, noShowTripLabel, waitingText } from "../../_lib/exceptions";
import { CURRENCIES } from "../../_lib/hauliers";
import { TruckingField } from "../../_components/TruckingField";
import { HINT } from "@/styles/ui";

const options = <K extends string>(labels: Record<K, string>) => (Object.keys(labels) as K[]).map((k) => ({ value: k, label: labels[k] }));
const KIND_OPTIONS = options(EXCEPTION_KIND_LABELS);
const REASON_OPTIONS = options(FAILED_REASON_LABELS);
const CAUSE_OPTIONS = options(CAUSE_LABELS);
const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));

interface ExceptionCreateModalProps {
  c: ConsignmentDetail;
  /** Free waiting time of the consignment's scope (Trucking settings). */
  freeMinutes: number;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onCreate: (req: ExceptionCreate) => Promise<unknown>;
}

// Raises a delivery exception: what happened, on which leg, its likely cause and any amount known.
// Who bears it is decided afterwards (Decide…).
export const ExceptionCreateModal = ({ c, freeMinutes, onClose, onCreate }: ExceptionCreateModalProps) => {
  const [kind, setKind] = useState<ExceptionKind>("FAILED_DELIVERY");
  const [failedReason, setFailedReason] = useState<FailedReason | null>(null);
  const [cause, setCause] = useState<ExceptionCause>("UNKNOWN");
  const [description, setDescription] = useState("");
  const [pieces, setPieces] = useState<number | null>(null);
  const [waitingMinutes, setWaitingMinutes] = useState<number | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [currency, setCurrency] = useState<ExceptionCurrency>("CZK");
  const [legId, setLegId] = useState<string | null>(null);
  const [noShowTripId, setNoShowTripId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const counted = PIECE_KINDS.includes(kind);
  const waiting = kind === "WAITING_TIME";
  // The haulier did not come for the pick-up (Owl Council 3, M4 · H10): the haulier's, named from the trip.
  const noShow = kind === "NO_SHOW";
  // Which haulier the no-show will name, as the server will record it (Test Council S9-04): the one on order, or one
  // taken off before - shown before the dispatcher saves, chosen when there are two.
  const noShowQuery = useQuery({
    queryKey: ["trucking", "no-show-trips", c.id],
    queryFn: () => api.trucking.truckingNoShowTrips(c.id),
    enabled: noShow,
    staleTime: 0,
    gcTime: 0,
  });
  const named = noShow ? noShowState(noShowQuery.data?.choice, noShowQuery.isError, noShowTripId) : null;
  const problems = [...exceptionDraftProblems({ kind, failedReason, description, pieces, waitingMinutes }), ...(named && !named.allowed ? [named.text] : [])];

  const handleOk = async () => {
    setBusy(true);
    try {
      await onCreate({
        kind,
        failedReason: kind === "FAILED_DELIVERY" ? failedReason : null,
        cause: noShow ? "HAULIER" : cause,
        description: description.trim(),
        pieces: counted ? pieces : null,
        waitingMinutes: waiting ? waitingMinutes : null,
        amount,
        currency,
        legId: noShow ? null : legId,
        ...(named?.tripId ? { tripId: named.tripId } : {}),
      });
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`New exception on ${c.ref}`} okText="Raise exception" okButtonProps={{ disabled: problems.length > 0 }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden width={560}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <TruckingField label="What happened">
            <Select aria-label="Exception kind" value={kind} options={KIND_OPTIONS} onChange={setKind} />
          </TruckingField>
          {kind === "FAILED_DELIVERY" && (
            <TruckingField label="Why it failed">
              <Select aria-label="Failed delivery reason" value={failedReason} placeholder="Choose" options={REASON_OPTIONS} onChange={setFailedReason} />
            </TruckingField>
          )}
          {counted && (
            <TruckingField label="Colli">
              <InputNumber aria-label="Colli" min={1} precision={0} value={pieces} onChange={(v) => setPieces(v ?? null)} className="w-full" />
            </TruckingField>
          )}
          {waiting && (
            <TruckingField label="Minutes waited" hint={waitingText(waitingMinutes, freeMinutes)}>
              <InputNumber aria-label="Minutes waited" min={1} precision={0} step={15} value={waitingMinutes} onChange={(v) => setWaitingMinutes(v ?? null)} className="w-full" />
            </TruckingField>
          )}
          {noShow ? (
            <TruckingField label="Cause">
              <span className="text-[13px] font-medium text-slate-700">Haulier — counts on its scorecard</span>
            </TruckingField>
          ) : (
            <TruckingField label="Likely cause">
              <Select aria-label="Cause" value={cause} options={CAUSE_OPTIONS} onChange={setCause} />
            </TruckingField>
          )}
          {c.legs.length > 0 && !noShow && (
            <TruckingField label="Leg">
              <Select
                aria-label="Leg"
                allowClear
                placeholder="The whole consignment"
                value={legId}
                options={c.legs.map((l) => ({ value: l.id, label: `${l.seq}. ${l.fromText} → ${l.toText}${l.tripRef ? ` (${l.tripRef})` : ""}` }))}
                onChange={(v) => setLegId(v ?? null)}
              />
            </TruckingField>
          )}
          <TruckingField label="Amount (if known)" hint={waiting ? "Left empty, it may be priced from the tariff's waiting-time surcharge" : undefined}>
            <div className="flex gap-2">
              <DecimalInput aria-label="Amount" min={0} value={amount} onChange={(v) => setAmount(v ?? null)} className="flex-1" />
              <Select aria-label="Currency" value={currency} options={CURRENCY_OPTIONS} onChange={setCurrency} className="w-[84px]" />
            </div>
          </TruckingField>
        </div>
        <TruckingField label="Description">
          <Input.TextArea aria-label="Description" autoSize={{ minRows: 3, maxRows: 6 }} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </TruckingField>
        {noShow && named && (
          <div className="flex flex-col gap-1">
            {named.pick && (
              <Radio.Group aria-label="Which haulier did not come" value={named.tripId} onChange={(e) => setNoShowTripId(e.target.value as string)} className="flex flex-col gap-1">
                {(noShowQuery.data?.choice.trips ?? []).map((t) => (
                  <Radio key={t.tripId} value={t.tripId}>
                    <span className="text-[13px] font-medium">{noShowTripLabel(t)}</span>
                  </Radio>
                ))}
              </Radio.Group>
            )}
            <p className={`m-0 text-[13px] ${named.allowed ? "font-medium text-slate-700" : "text-red-600"}`}>{named.text}</p>
            <p className={`m-0 ${HINT}`}>
              The record stays with the haulier that did not come, also when it was swapped away first. To get another truck, swap the haulier on Trip &amp; haulier — the swap can record
              this for you.
            </p>
          </div>
        )}
        {kind === "FAILED_DELIVERY" && (
          <p className={`m-0 ${HINT}`}>A failed delivery puts the consignment back to Out for delivery: it then needs a redelivery or a return.</p>
        )}
        <p className={`m-0 ${HINT}`}>Until it is decided and closed, the consignment cannot become Ready to bill. Photos are added afterwards.</p>
      </div>
    </Modal>
  );
};
