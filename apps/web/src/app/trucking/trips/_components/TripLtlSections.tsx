"use client";

import { useState } from "react";
import { CheckCircleOutlined, WarningOutlined } from "@ant-design/icons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { HINT } from "@/styles/ui";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useTruckingSettings } from "@/hooks/useTrucking";
import { useTrip, type TripDetail, type TripStampKind } from "@/hooks/useTruckingConsignments";
import { useAuth } from "@/lib/auth/AuthContext";
import { btnDefault } from "@/components/buttons";
import { orderConfirmed, paperStopsText } from "../../_lib/consignments";
import { TERMS } from "../../_lib/glossary";
import { isTruckingManager } from "../../_lib/roles";
import { vehicleCapacity } from "../../_lib/planning";
import { formatQty } from "../../_lib/tariffs";
import { LabelsModal } from "../../_components/LabelsModal";
import { ManifestModal } from "../../_components/ManifestModal";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import { TripFillBars } from "../../_components/TripFillBars";
import { TripLegsTable } from "./TripLegsTable";

const STAMP_LABEL: Record<TripStampKind, string> = { departed: "Departed", arrived: "Arrived" };
const STAMPS: TripStampKind[] = ["departed", "arrived"];

interface TripLtlSectionsProps {
  trip: TripDetail;
}

// The parts of an LTL trip's page: its legs in stop order, the fill and warnings (never blocking),
// Departed / Arrived (a pick-up run arriving is not the gate-in — the warehouse stamps that), the
// manifest and the labels of its consignments.
export const TripLtlSections = ({ trip }: TripLtlSectionsProps) => {
  const toast = useToast();
  const { user } = useAuth();
  const { settings } = useTruckingSettings();
  const { stamp, isStamping, notLoaded } = useTrip(trip.id);
  const [left, setLeft] = useState<TripDetail["legs"][number] | null>(null);
  const [dialog, setDialog] = useState<"manifest" | "labels" | TripStampKind | null>(null);
  const capacity = vehicleCapacity(settings?.vehicleTypes ?? [], trip.vehicleTypeCode);
  const closed = trip.status === "CANCELLED" || trip.status === "DONE";
  const consignmentIds = [...new Set(trip.legs.map((l) => l.consignmentId))];

  // The haulier's papers ended since the send and it had not confirmed the run (nor before a change of ours): it leaves on a manager's stamp, with the reason.
  const papers = orderConfirmed(trip.transportOrder) ? null : paperStopsText(trip);
  const manager = isTruckingManager(user);

  const doStamp = (kind: TripStampKind) =>
    stamp({ kind, at: null })
      .then(() => toast.success(`${STAMP_LABEL[kind]} stamped`))
      .catch((e: unknown) => toast.error(`Could not stamp ${STAMP_LABEL[kind]}: ${apiErrorMessage(e)}`));

  return (
    <>
      <SectionCard
        title={`${TERMS.leg}s`}
        extra={
          <span className="flex gap-2">
            <button type="button" className={btnDefault} onClick={() => setDialog("manifest")}>
              {TERMS.manifest} PDF…
            </button>
            <button type="button" className={btnDefault} disabled={!consignmentIds.length} onClick={() => setDialog("labels")}>
              Labels PDF…
            </button>
          </span>
        }
        bodyClassName="px-2"
      >
        <TripLegsTable trip={trip} onNotLoaded={trip.kind === "PICKUP_RUN" && trip.stamps.departed && trip.status !== "CANCELLED" ? setLeft : undefined} />
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <SectionCard title={TERMS.fill}>
          <div className="flex flex-col gap-2">
            <TripFillBars fill={trip.fill} capacity={capacity} />
            <div className={`${HINT} tabular-nums`}>
              {formatQty(trip.fill.palletPlaces)}
              {capacity && capacity.palletPlaces > 0 ? ` of ${formatQty(capacity.palletPlaces)}` : ""} pallet places
            </div>
            {trip.warnings.length > 0 ? (
              <ul className="m-0 list-none rounded-md bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-800" aria-label="Warnings">
                {trip.warnings.map((w) => (
                  <li key={w} className="flex gap-1.5">
                    <WarningOutlined className="mt-[3px]" aria-hidden />
                    {w}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-[12px] text-emerald-700">No warnings.</div>
            )}
          </div>
        </SectionCard>
        <SectionCard title="On the road">
          <div className="flex flex-wrap items-center gap-2">
            {STAMPS.map((kind) => {
              const s = trip.stamps[kind];
              if (s) {
                return (
                  <Pill key={kind} tone="green">
                    <CheckCircleOutlined />
                    <span className="font-semibold">{STAMP_LABEL[kind]}</span> <span className="tabular-nums">{businessDateTime(s.at)}</span>
                    {s.by ? ` · ${s.by}` : ""}
                  </Pill>
                );
              }
              return (
                <button key={kind} type="button" className={btnDefault} disabled={closed || isStamping || (kind === "arrived" && !trip.stamps.departed)} onClick={() => setDialog(kind)}>
                  {STAMP_LABEL[kind]}…
                </button>
              );
            })}
          </div>
          {trip.kind === "PICKUP_RUN" && <p className={`mb-0 mt-2 ${HINT}`}>Arrived is not the gate-in: the warehouse stamps the gate-in, which starts the service-level clock.</p>}
        </SectionCard>
      </div>

      {left && (
        <TruckingTextModal
          title={`${left.consignmentRef} was not loaded`}
          hint={`It comes off ${trip.ref} and waits for another pick-up run. The run's price is split over what it did carry${trip.legs.length === 1 ? " — nothing, so it is on no job's costs" : ""}, and our warehouse no longer expects these goods from it.`}
          placeholder="Why it was not loaded (required)"
          okText="Not loaded"
          danger
          onClose={() => setLeft(null)}
          onSubmit={(reason) =>
            notLoaded({ legId: left.legId, reason })
              .then(() => toast.success(`${left.consignmentRef} is off the run — plan it on another one`))
              .catch((e: unknown) => {
                toast.error(`Not recorded: ${apiErrorMessage(e)}`);
                throw e;
              })
          }
        />
      )}
      {dialog === "manifest" && <ManifestModal tripId={trip.id} tripRef={trip.ref} onClose={() => setDialog(null)} />}
      {dialog === "labels" && <LabelsModal consignmentIds={consignmentIds} what={trip.ref} onClose={() => setDialog(null)} />}
      {dialog === "departed" && papers && manager && (
        <TruckingTextModal
          title="Stamp departed now?"
          hint={`${papers}, and it had not confirmed ${trip.ref}. It leaves now on your stamp: say why it may drive all the same. The reason is kept in the history and counted on the audit line.`}
          placeholder="Why it may drive all the same (required)"
          okText="Stamp departed"
          onClose={() => setDialog(null)}
          onSubmit={(overrideReason) =>
            stamp({ kind: "departed", at: null, overrideReason })
              .then(() => toast.success("Departed stamped — the reason is kept"))
              .catch((e: unknown) => {
                toast.error(`Could not stamp Departed: ${apiErrorMessage(e)}`);
                throw e;
              })
          }
        />
      )}
      {(dialog === "arrived" || (dialog === "departed" && !(papers && manager))) && (
        <ConfirmModal
          open
          onClose={() => setDialog(null)}
          onConfirm={() => {
            void doStamp(dialog);
            setDialog(null);
          }}
          title={`Stamp ${STAMP_LABEL[dialog].toLowerCase()} now?`}
          description={
            dialog === "departed" && papers
              ? `${papers}, and it had not confirmed ${trip.ref}: only a manager stamps Departed now, with the reason.`
              : `${trip.ref} ${dialog === "departed" ? "left" : "arrived"} now. The stamp is kept with the time and your name.`
          }
          confirmLabel={`Stamp ${STAMP_LABEL[dialog].toLowerCase()}`}
        />
      )}
    </>
  );
};
