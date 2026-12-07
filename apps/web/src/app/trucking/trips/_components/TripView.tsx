"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Spin } from "antd";
import { SectionCard } from "@/components/SectionCard";
import { LINK, PAGE_SUBTITLE, PAGE_TITLE, REF } from "@/styles/ui";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { useConsignment, useConsignmentDocuments, useTrip } from "@/hooks/useTruckingConsignments";
import { CONSIGNMENT_STATUS_CHIP, TRIP_STATUS_CHIP, consignmentActions, consignmentHref, jobCostsHref } from "../../_lib/consignments";
import { TERMS } from "../../_lib/glossary";
import { TRIP_KIND_LABEL, ltlTripOrderActions, type TripOrderActions } from "../../_lib/planning";
import { isTruckingManager } from "../../_lib/roles";
import { TruckingHistory } from "../../_components/TruckingHistory";
import { TruckingLoadError } from "../../_components/TruckingLoadError";
import { TruckingSendAgain } from "../../_components/TruckingSendAgain";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import { TripDialogs, type TripDialog } from "./TripDialogs";
import { TripLtlSections } from "./TripLtlSections";
import { TripPanel } from "./TripPanel";
import { BackLink } from "@/components/BackLink";
import { sentence } from "../../_lib/format";

const LIST_HREF = "/trucking?tab=trips";

interface TripViewProps {
  tripId: string;
}

// The page of one trip: the haulier and vehicle, the transport order and the history. An FTL trip
// carries one consignment and what may be done follows it; an LTL trip (pick-up run, line haul,
// delivery run) carries legs in stop order, with its fill, warnings and manifest.
export const TripView = ({ tripId }: TripViewProps) => {
  const { user } = useAuth();
  const router = useRouter();
  const { trip, isLoading, error } = useTrip(tripId);
  const ftl = trip?.kind === "FTL";
  // An LTL trip has many consignments; none of them speaks for it.
  const consignmentId = ftl ? (trip?.consignmentIds[0] ?? "") : "";
  const { consignment, error: consignmentError, reload: reloadConsignment } = useConsignment(consignmentId);
  const { documents } = useConsignmentDocuments(consignmentId);
  const [dialog, setDialog] = useState<TripDialog>(null);

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!trip) {
    return (
      <div className="p-10 text-center text-slate-500">
        {isNotFound(error) ? "Trip not found." : `Could not load the trip: ${sentence(apiErrorMessage(error))}`}{" "}
        <Link href={LIST_HREF} className={LINK}>
          Back to Trips
        </Link>
      </div>
    );
  }

  let actions: TripOrderActions | null = null;
  if (!ftl) actions = ltlTripOrderActions(trip);
  else if (consignment) actions = consignmentActions(consignment, trip, documents.some((d) => d.kind === "POD"));
  else if (consignmentError) {
    // What the order allows follows the consignment: unknown while it cannot be read, not "Loading…".
    const unread = { allowed: false, reason: "The consignment could not be loaded — retry above" };
    actions = { printOrder: unread, sendOrder: unread, recordConfirmation: unread };
  }

  return (
    <div className="bg-slate-50 min-h-full">
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
<BackLink href={LIST_HREF} className="mb-1">Trips</BackLink>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={`${PAGE_TITLE} ${REF}`}>{trip.ref}</h1>
              <TruckingStatusChip chip={TRIP_STATUS_CHIP[trip.status]} />
            </div>
            <div className={`mt-0.5 ${PAGE_SUBTITLE}`}>
              {ftl ? `${TERMS.ftl} ${TERMS.trip.toLowerCase()}` : TRIP_KIND_LABEL[trip.kind]} · {trip.haulierName}
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-4 p-6">
        {!ftl && <TripLtlSections trip={trip} />}
        {ftl && (
          <SectionCard title={TERMS.consignment}>
            {consignment ? (
              <div className="flex flex-wrap items-center gap-3 text-[13px]">
                <Link href={consignmentHref(consignment.id)} className={`${LINK} ${REF} font-semibold`}>
                  {consignment.ref}
                </Link>
                <TruckingStatusChip chip={CONSIGNMENT_STATUS_CHIP[consignment.status]} />
                <span className="text-slate-700">{consignment.customerName}</span>
                <span className="text-slate-500">
                  {consignment.pickupCity} → {consignment.deliveryCity}
                </span>
                <Link href={jobCostsHref(consignment.shipmentId)} className={`${LINK} ${REF}`}>
                  {consignment.jobNumber}
                </Link>
              </div>
            ) : consignmentError ? (
              <TruckingLoadError what="the consignment" error={consignmentError} onRetry={() => reloadConsignment()} />
            ) : !consignmentId ? (
              <span className="text-slate-500">{trip.status === "CANCELLED" ? "None — it was taken off this trip when the trip was cancelled." : "No consignment on this trip."}</span>
            ) : (
              <Spin size="small" />
            )}
          </SectionCard>
        )}
        <TripPanel trip={trip} actions={actions} manager={isTruckingManager(user)} onDialog={setDialog} />
        <SectionCard title="History">
          <TruckingSendAgain tripId={trip.id} manager={isTruckingManager(user)} />
          <TruckingHistory events={trip.events} />
        </SectionCard>
      </div>
      <TripDialogs trip={trip} dialog={dialog} onClose={() => setDialog(null)} onSwapped={consignmentId ? () => router.push(consignmentHref(consignmentId)) : undefined} />
    </div>
  );
};
