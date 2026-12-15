"use client";

import { useMemo, useState } from "react";
import { Alert, Button, Input, Modal, Select } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { useCustomerSites } from "@/hooks/useCustomerSites";
import { useHauliers } from "@/hooks/useTrucking";
import { HINT } from "@/styles/ui";
import type { ConsignmentDetail, Leg, LegPartnerRequest } from "@/hooks/useTruckingConsignments";
import { formatPsc } from "../../_lib/hauliers";
import { TERMS } from "../../_lib/glossary";
import { depotSites, emptyPriceForm, partnerChangeReasonAsked, partnerChangeReasonProblem, priceInput, priceProblems, type PriceForm } from "../../_lib/planning";
import { formatMoney } from "../../_lib/tariffs";
import { sentence } from "../../_lib/format";
import { TruckingField } from "../../_components/TruckingField";
import { TruckingPriceFields } from "../../_components/TruckingPriceFields";
import { HaulierOptionLabel } from "../../_components/HaulierOptionLabel";
import { HaulierListError } from "../../_components/HaulierListError";
import { HaulierRatingNote } from "../../_components/HaulierRatingNote";
import { bestFirst, confirmationOnPick, needsConfirmation, pickable, pickName, type PickConfirmation } from "../../_lib/haulierRating";

const AT_HUB = "__hub__";

interface PartnerLegModalProps {
  c: ConsignmentDetail;
  leg: Leg;
  /** The goods left our warehouse: only the given partner's price may change (a manager's, with a reason). */
  priceOnly?: boolean;
  onClose: () => void;
  /** Rejects to keep the dialog open. */
  onSave: (req: LegPartnerRequest) => Promise<unknown>;
}

// The partner delivery of an LTL consignment: which partner haulier delivers it, from which of its
// depots (its Customer Database delivery sites, or it collects at our warehouse — then no line haul)
// and the price — the partner's buy tariff (scope LTL) per consignment, or agreed with a reason.
export const PartnerLegModal = ({ c, leg, priceOnly = false, onClose, onSave }: PartnerLegModalProps) => {
  const { hauliers, isLoading: hauliersLoading, isError: hauliersError, refetch: refetchHauliers } = useHauliers();
  const [haulierId, setHaulierId] = useState<string | null>(leg.haulierCustomerId ?? c.partnerHaulierCustomerId);
  // A partner already set with no depot collects at our warehouse.
  const [depot, setDepot] = useState<string | null>(leg.depotSiteId ?? (leg.haulierCustomerId ? AT_HUB : null));
  const [price, setPrice] = useState<PriceForm>(() =>
    leg.buy?.source === "MANUAL" ? { source: "MANUAL", total: leg.buy.total, currency: leg.buy.currency, reason: leg.buy.overrideReason ?? "" } : emptyPriceForm(),
  );
  const [busy, setBusy] = useState(false);
  // The 0-star partner the user said to use anyway is for one pick: picking another partner and coming back asks again (TC-0527).
  const [confirmation, setConfirmation] = useState<PickConfirmation>({ pick: haulierId, confirmedFor: null });
  const current = confirmationOnPick(confirmation, haulierId);
  if (current !== confirmation) setConfirmation(current);
  const { confirmedFor } = current;
  const [refusal, setRefusal] = useState<string | null>(null);
  // Once the partner was given it, a change is a manager's with its own reason (the server's buy-price lock).
  const reasonAsked = partnerChangeReasonAsked(leg);
  const [changeReason, setChangeReason] = useState("");
  const reasonProblem = reasonAsked ? partnerChangeReasonProblem(changeReason) : null;
  const { sites, isLoading: sitesLoading } = useCustomerSites(haulierId ?? "");
  const depots = useMemo(() => depotSites(sites), [sites]);
  // Picked by name: best first.
  // "Not in use" partners are left out (D16), except the one already picked, which says so.
  const partners = bestFirst(pickable(hauliers.filter((h) => h.status !== "blocked" || h.customerId === haulierId), haulierId));
  const picked = haulierId ? hauliers.find((h) => h.customerId === haulierId) : undefined;
  const pickedRating = picked?.rating;
  const problems = [
    ...(haulierId ? [] : ["Pick the partner haulier"]),
    // Until the hauliers are read a rating is not known: nothing is saved before it can be confirmed (m24).
    ...(hauliersLoading ? ["Wait for the haulier list"] : []),
    ...(hauliersError ? ["Read the haulier list again"] : []),
    ...(!priceOnly && needsConfirmation(pickedRating) && confirmedFor !== haulierId ? ["Confirm the 0-star partner"] : []),
    ...(depot ? [] : ["Pick the depot"]),
    ...priceProblems(price),
    ...(reasonProblem ? [reasonProblem] : []),
  ];

  const handleSave = async () => {
    if (!haulierId || !depot) return;
    setBusy(true);
    setRefusal(null);
    try {
      await onSave({ haulierCustomerId: haulierId, depotSiteId: depot === AT_HUB ? null : depot, price: priceInput(price), ...(reasonAsked ? { reason: changeReason.trim() } : {}) });
      onClose();
    } catch (e) {
      setRefusal(`Not saved — ${sentence(apiErrorMessage(e))}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Partner delivery · ${c.ref}`} width={640} onCancel={busy ? undefined : onClose} maskClosable={false} footer={null} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate-600">
          {TERMS.partnerNetwork}: the partner delivers to {c.delivery.name}, {formatPsc(c.delivery.postcode)} {c.delivery.city}. From a depot other than our warehouse a {TERMS.lineHaul.toLowerCase()} takes the
          goods there first.
        </p>
        {priceOnly && <Alert type="info" showIcon message="The goods left our warehouse: the partner and its depot stay, only the partner's price can still change." />}
        {leg.buy && (
          <div className={HINT}>
            Now: {formatMoney(leg.buy.total, leg.buy.currency)} ({leg.buy.source === "MANUAL" ? "agreed" : leg.buy.tariffName})
          </div>
        )}
        <TruckingField label="Partner haulier" hint="Blocked hauliers are not offered">
          <Select
            showSearch
            aria-label="Partner haulier"
            disabled={priceOnly}
            optionFilterProp="label"
            value={haulierId ?? undefined}
            options={partners.map((h) => ({ value: h.customerId, label: `${pickName(h)}${h.status === "warning" ? " (warning)" : ""}`, rating: h.rating }))}
            optionRender={(o) => <HaulierOptionLabel label={o.label} rating={o.data.rating} />}
            onChange={(id) => {
              setHaulierId(id);
              setDepot(null);
            }}
          />
        </TruckingField>
        {hauliersError && <HaulierListError onRetry={() => refetchHauliers()} />}
        {!priceOnly && <HaulierRatingNote customerId={haulierId} rating={pickedRating} reason={picked?.ratingReason} confirmed={confirmedFor === haulierId} onConfirm={(on) => setConfirmation({ pick: haulierId, confirmedFor: on ? haulierId : null })} />}
        <TruckingField label="Depot" hint="The partner's delivery sites in the Customer Database">
          <Select
            aria-label="Depot"
            loading={sitesLoading}
            disabled={!haulierId || priceOnly}
            value={depot ?? undefined}
            placeholder={haulierId && !sitesLoading && !depots.length ? "No delivery site — add one in the Customer Database" : undefined}
            options={[
              { value: AT_HUB, label: "Collects at our warehouse (no line haul)" },
              ...depots.map((s) => ({ value: s.id, label: `${s.label} · ${s.country === "CZ" ? formatPsc(s.postcode) : s.postcode} ${s.city}` })),
            ]}
            onChange={setDepot}
          />
        </TruckingField>
        <TruckingField label="Price">
          <TruckingPriceFields value={price} onChange={setPrice} tariffLabel={`From the partner's ${TERMS.buyTariff.toLowerCase()} (${TERMS.ltl})`} />
        </TruckingField>
        {reasonAsked && (
          <TruckingField label="Why it changes after the partner was given it" hint="The partner already has it: only a manager may change it. Kept in the history.">
            <Input.TextArea aria-label="Why it changes after the partner was given it" rows={2} maxLength={500} value={changeReason} onChange={(e) => setChangeReason(e.target.value)} />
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
            Save partner delivery
          </Button>
        </div>
      </div>
    </Modal>
  );
};
