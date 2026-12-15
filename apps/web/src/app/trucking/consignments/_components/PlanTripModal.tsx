"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Alert, Button, Input, Modal, Radio, Select, Spin } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { PushpinFilled } from "@ant-design/icons";
import { SupplierRatingStars } from "@/app/customers/_components/SupplierRatingStars";
import { SUPPLIER_NOT_IN_USE } from "@/lib/supplierStatus";
import { Badge } from "@/components/Badge";
import { Pill } from "@/components/Pill";
import { HINT, LABEL_TEXT, LINK } from "@/styles/ui";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { useHauliers, useRateQuery, useTruckingSettings, type RateRequest } from "@/hooks/useTrucking";
import type { ConsignmentDetail, TripCreateFtl } from "@/hooks/useTruckingConsignments";
import { CURRENCIES, formatPsc } from "../../_lib/hauliers";
import { TERMS } from "../../_lib/glossary";
import { formatMoney, versionLabel } from "../../_lib/tariffs";
import { HaulierIssueList } from "../../_components/HaulierIssueList";
import { TruckingField } from "../../_components/TruckingField";
import { HaulierOptionLabel } from "../../_components/HaulierOptionLabel";
import { HaulierListError } from "../../_components/HaulierListError";
import { HaulierRatingNote } from "../../_components/HaulierRatingNote";
import { bestFirst, confirmationOnPick, needsConfirmation, notInUseOf, pickable, pickName, ratingsOf, reasonsOf, type PickConfirmation } from "../../_lib/haulierRating";
import { AGREED, BLOCKED_SHOWN, blockedLeftOut, firstOffered, offeredForLoad, planPicked, takenOffBy, tariffsPriceLane, vehicleOptions, vehicleWarning, warningsOf } from "../../_lib/planTrip";

/** The lane of a consignment as the rate engine prices it: FTL, its level, buy side only. */
export const planRateRequest = (c: ConsignmentDetail): RateRequest => ({
  fromPostcode: c.pickup.postcode,
  toPostcode: c.delivery.postcode,
  pickupDate: c.pickupDate,
  pickupTime: null,
  scope: "FTL",
  pieces: c.load.pieces,
  palletPlaces: c.load.palletPlaces,
  ldm: c.load.ldm,
  weightKg: c.load.weightKg,
  cbm: c.load.cbm,
  extras: {
    adr: c.load.adr,
    tailLift: c.load.tailLift,
    // The delivery notice is the consignee's, as the server prices the trip (consignment.service rateRequestOf): a
    // pick-up contact adds no surcharge, so the hauliers' prices and their order here are the ones saved (Test Council S12-09).
    avizace: c.delivery.avizaceRequired,
    timeWindow: !!(c.pickup.windowFrom || c.pickup.windowTo || c.delivery.windowFrom || c.delivery.windowTo),
    b2c: c.load.b2c,
    nonStackable: c.load.nonStackable,
    waitingHours: 0,
    declaredValueCzk: null,
  },
  customerId: c.customerId,
  serviceLevels: c.serviceLevel ? [c.serviceLevel] : null,
  includeBuy: true,
  includeInternal: false,
});

interface PlanTripModalProps {
  c: ConsignmentDetail;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onPlan: (req: Omit<TripCreateFtl, "consignmentId">) => Promise<unknown>;
}

// Plan trip: the hauliers the buy tariffs offer for this lane — preferred lane (★) first, then
// cheapest; blocked ones shown apart with why — or another haulier at an agreed price. The
// suggested haulier is the first; choosing another is logged on the trip.
export const PlanTripModal = ({ c, onClose, onPlan }: PlanTripModalProps) => {
  // The candidates are priced once per opening (the dialog mounts per opening).
  const [round] = useState(() => Date.now());
  // A lane outside CZ is not asked: the tariffs price CZ postcodes only, so it goes straight to the agreed price.
  const [request] = useState(() => (tariffsPriceLane(c) ? planRateRequest(c) : null));
  const { isRating, result, error } = useRateQuery(request, round);
  const { settings } = useTruckingSettings();
  const { hauliers, isLoading: hauliersLoading, isError: hauliersError, refetch: refetchHauliers } = useHauliers();
  const [choice, setChoice] = useState<string | null>(null);
  const [agreedHaulier, setAgreedHaulier] = useState<string | null>(null);
  const [agreedTotal, setAgreedTotal] = useState<number | null>(null);
  const [agreedCurrency, setAgreedCurrency] = useState<"CZK" | "EUR">("CZK");
  const [agreedReason, setAgreedReason] = useState("");
  const [vehicle, setVehicle] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const level = result?.results[0] ?? null;
  const candidates = useMemo(() => level?.buy ?? [], [level]);
  const excluded = level?.excluded ?? [];
  // The hauliers already taken off this booking are still listed, marked, but never picked for the
  // user: a hurried OK after "Swap haulier" booked the one that had just let us down (Test Council S8-12).
  const takenOff = useMemo(() => takenOffBy(c.takenOff ?? []), [c.takenOff]);
  const offered = firstOffered(candidates.map((b) => b.ownerCustomerId), takenOff);
  const picked = planPicked({ choice, offered, candidates: candidates.length, result: !!result, error: !!error, asked: !!request });
  const agreed = picked === AGREED;
  // Picked by name: best first. The priced candidates above keep the engine's order (preferred, then cheapest).
  // "Not in use" hauliers are left out (D16), except the one already picked, which says so (as a priced one does).
  // Dangerous goods: only the hauliers approved as ADR-capable (the server refuses any other at Plan trip).
  const usable = bestFirst(pickable(offeredForLoad(hauliers, c.load.adr), agreedHaulier));
  const notInUse = notInUseOf(hauliers);
  const ratings = ratingsOf(hauliers);
  const reasons = reasonsOf(hauliers);
  const vehicles = (settings?.vehicleTypes ?? []).filter((v) => v.active);
  const pickedHaulier = agreed ? agreedHaulier : picked;
  // The 0-star haulier the user said to use anyway is for one pick: picking another haulier and coming back asks again (TC-0527).
  const [confirmation, setConfirmation] = useState<PickConfirmation>({ pick: pickedHaulier, confirmedFor: null });
  const current = confirmationOnPick(confirmation, pickedHaulier);
  if (current !== confirmation) setConfirmation(current);
  const { confirmedFor } = current;
  const pickedRating = pickedHaulier ? ratings.get(pickedHaulier) : undefined;
  // T3: the blocked hauliers the picker leaves out, named with why and a link (those the tariffs priced are listed apart above).
  const blocked = blockedLeftOut(hauliers, excluded);
  // T10: what the picked haulier should have fixed (no bank account from the VAT register, …) - said, never in the way.
  const pickedWarnings = warningsOf(hauliers, pickedHaulier);
  // T16: the picked haulier's own vehicle types first; another type is warned about, not refused.
  const haulierTypes = hauliers.find((h) => h.customerId === pickedHaulier)?.vehicleTypes;
  const vehicleNote = vehicleWarning(vehicles, haulierTypes, vehicle);
  // Until the hauliers are read a rating is not known: nothing is saved before it can be confirmed (m24),
  // nor while they could not be read.
  const confirmed = !hauliersLoading && !hauliersError && (!needsConfirmation(pickedRating) || confirmedFor === pickedHaulier);

  const ready = (agreed ? !!agreedHaulier && (agreedTotal ?? 0) > 0 && agreedReason.trim().length >= 3 : !!picked) && confirmed;

  const handleOk = async () => {
    setBusy(true);
    try {
      if (agreed) {
        await onPlan({ haulierCustomerId: agreedHaulier, vehicleTypeCode: vehicle, price: { source: "MANUAL", total: agreedTotal ?? 0, currency: agreedCurrency, reason: agreedReason.trim() } });
      } else {
        // The engine's first candidate is sent as null: the server takes its own suggestion.
        const first = candidates[0]?.ownerCustomerId ?? null;
        await onPlan({ haulierCustomerId: picked === first ? null : picked, vehicleTypeCode: vehicle, price: { source: "TARIFF" } });
      }
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Plan trip · ${c.ref}`} width={760} onCancel={onClose} maskClosable={false} footer={null} destroyOnHidden>
      <p className="mt-0 text-[13px] text-slate-600">
        {TERMS.ftl} {formatPsc(c.pickup.postcode)} {c.pickup.city} → {formatPsc(c.delivery.postcode)} {c.delivery.city}, pick-up {formatDate(c.pickupDate)}. One consignment on one trip; the
        haulier gets a {TERMS.transportOrder.toLowerCase()} next.
      </p>

      {isRating && (
        <div className="flex justify-center py-6">
          <Spin />
        </div>
      )}
      {error && <Alert className="mb-3" type="warning" showIcon message={`The buy tariffs could not be read: ${apiErrorMessage(error)}. A haulier can still be planned at an agreed price.`} />}

      {!request && <div className="mb-3 text-[13px] text-amber-700">The buy tariffs price CZ postcodes only — plan this lane at an agreed price.</div>}

      {(result || error || !request) && (
        <Radio.Group className="flex w-full flex-col gap-2" value={picked} onChange={(e) => setChoice(e.target.value)}>
          {candidates.map((b, i) => (
            <Radio key={b.ownerCustomerId ?? i} value={b.ownerCustomerId} className="!m-0 rounded-lg border border-slate-200 px-3 py-2">
              <span className="flex flex-wrap items-baseline gap-x-2">
                {b.preferred && <PushpinFilled className="text-indigo-500" aria-label="Preferred lane" title="Preferred lane" />}
                <span className="font-semibold text-slate-900">{b.ownerName ?? "Haulier"}</span>
                {b.ownerCustomerId && ratings.has(b.ownerCustomerId) && <SupplierRatingStars rating={ratings.get(b.ownerCustomerId) ?? null} />}
                {b.ownerCustomerId && notInUse.has(b.ownerCustomerId) && <Pill tone="slate">{SUPPLIER_NOT_IN_USE}</Pill>}
                <span className="tabular-nums">{formatMoney(b.total, b.currency)}</span>
                {b.currency !== "CZK" && <span className="text-[12px] text-slate-500">({formatMoney(b.totalCzk, "CZK")})</span>}
                <span className="text-[12px] text-slate-500">
                  {b.tariffName} {versionLabel(b)}
                </span>
                {b.ownerCustomerId === offered && <Badge tone="i">Suggested</Badge>}
                {b.ownerCustomerId && takenOff.has(b.ownerCustomerId) && <Pill tone="amber">Taken off this booking {formatDate(takenOff.get(b.ownerCustomerId)!.at.slice(0, 10))}</Pill>}
              </span>
            </Radio>
          ))}
          {result && !candidates.length && (
            <div className="text-[13px] text-amber-700">
              {excluded.length ? "No haulier with a buy tariff for this lane can be offered — why is listed below. Another one can be planned at an agreed price." : "No haulier has a buy tariff for this lane — plan it at an agreed price."}
            </div>
          )}
          <Radio value={AGREED} className="!m-0 rounded-lg border border-slate-200 px-3 py-2">
            <span className="font-semibold text-slate-900">Another haulier at an agreed price</span>
          </Radio>
        </Radio.Group>
      )}

      {excluded.length > 0 && (
        <div className="mt-3 rounded-lg border border-red-100 bg-red-50/50 px-3 py-2">
          <div className={`mb-1 ${LABEL_TEXT} !text-red-700`}>Not offered — blocked</div>
          {/* Each name and issue links to where it is put right (User Council T10, mock council S6-4). */}
          {excluded.map((x) => (
            <div key={x.customerId} className="py-1">
              <Link href={`/trucking/hauliers/${x.customerId}`} className={`${LINK} text-[13px] font-semibold`}>
                {x.name}
              </Link>
              <HaulierIssueList issues={x.issues} limit={2} linkFor={x.customerId} />
            </div>
          ))}
        </div>
      )}

      {agreed && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TruckingField label={TERMS.haulier} hint={`Blocked hauliers${c.load.adr ? " and, for dangerous goods, those not approved as ADR-capable" : ""} are not offered${blocked.length ? " — listed below with why" : excluded.length ? " — listed above with why" : ""}`}>
            <Select
              showSearch
              aria-label="Haulier"
              optionFilterProp="label"
              value={agreedHaulier ?? undefined}
              options={usable.map((h) => ({ value: h.customerId, label: `${pickName(h)}${h.status === "warning" ? " (warning)" : ""}`, rating: h.rating }))}
              optionRender={(o) => <HaulierOptionLabel label={o.label} rating={o.data.rating} />}
              onChange={setAgreedHaulier}
            />
          </TruckingField>
          <div className="grid grid-cols-[1fr_96px] gap-2">
            <TruckingField label="Agreed price">
              <DecimalInput aria-label="Agreed price" className="w-full" min={0} value={agreedTotal} onChange={setAgreedTotal} />
            </TruckingField>
            <TruckingField label="Currency">
              <Select aria-label="Currency" value={agreedCurrency} options={CURRENCIES.map((x) => ({ value: x, label: x }))} onChange={setAgreedCurrency} />
            </TruckingField>
          </div>
          <div className="sm:col-span-2">
            <TruckingField label="Why not the tariff">
              <Input aria-label="Why not the tariff" maxLength={300} value={agreedReason} onChange={(e) => setAgreedReason(e.target.value)} />
            </TruckingField>
          </div>
          {blocked.length > 0 && (
            <div className="rounded-lg border border-red-100 bg-red-50/50 px-3 py-2 sm:col-span-2">
              <div className={`mb-1 ${LABEL_TEXT} !text-red-700`}>Not offered — blocked</div>
              {blocked.slice(0, BLOCKED_SHOWN).map((h) => (
                <div key={h.customerId} className="py-1">
                  <Link href={`/trucking/hauliers/${h.customerId}`} className={`${LINK} text-[13px] font-semibold`}>
                    {pickName(h)}
                  </Link>
                  <HaulierIssueList issues={h.issues} limit={2} linkFor={h.customerId} />
                </div>
              ))}
              {blocked.length > BLOCKED_SHOWN && (
                <Link href="/trucking?tab=hauliers" className={`${LINK} text-[13px]`}>
                  +{blocked.length - BLOCKED_SHOWN} more on the Hauliers tab
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      {pickedWarnings.length > 0 && pickedHaulier && (
        <div className="mt-3">
          <HaulierIssueList issues={pickedWarnings} linkFor={pickedHaulier} />
        </div>
      )}

      <div className="mt-3">
        <TruckingField label={TERMS.vehicleType}>
          <Select allowClear aria-label={TERMS.vehicleType} placeholder="Any" value={vehicle ?? undefined} options={vehicleOptions(vehicles, haulierTypes)} onChange={(v) => setVehicle(v ?? null)} />
        </TruckingField>
        {vehicleNote && <div className="mt-1 text-[13px] text-amber-700">{vehicleNote}</div>}
      </div>

      {hauliersError && <HaulierListError onRetry={() => refetchHauliers()} />}
      <HaulierRatingNote customerId={pickedHaulier} rating={pickedRating} reason={pickedHaulier ? reasons.get(pickedHaulier) : ""} confirmed={confirmedFor === pickedHaulier} onConfirm={(on) => setConfirmation({ pick: pickedHaulier, confirmedFor: on ? pickedHaulier : null })} />

      {/* Against the haulier Suggested above: the engine's first not taken off this booking. */}
      {!agreed && picked && candidates.length > 0 && picked !== offered && (
        <div className={`mt-2 ${HINT}`}>Not the suggested haulier — the change is logged on the trip.</div>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="primary" onClick={handleOk} loading={busy} disabled={!ready || isRating}>
          Plan trip
        </Button>
      </div>
    </Modal>
  );
};
