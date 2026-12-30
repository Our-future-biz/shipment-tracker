"use client";

import { Button, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { TellCustomerModal } from "@/components/TellCustomerModal";
import { shipmentSailingKind, useShipmentSailing } from "@/hooks/useCoLoadingServices";
import { useShipment } from "@/hooks/useShipment";
import type { ShipmentItem } from "@/hooks/useShipments";
import { useShipmentTracking } from "@/hooks/useShipmentTracking";
import { apiErrorMessage } from "@/lib/api";
import type { NoticeKindValue } from "@/lib/customerDraft";
import type { Party } from "../_lib/customersToTell";

interface HouseNoticeModalProps {
  shipmentId: string;
  kind: NoticeKindValue;
  party: Party;
  onClose: () => void;
}

/** Tell the customer of one shipment of the master job, as on the shipment's own Tracking tab: read first, then written. */
export function HouseNoticeModal({ shipmentId, ...rest }: HouseNoticeModalProps) {
  const { shipment, notFound, isError, error, reload } = useShipment(shipmentId);
  if (shipment) return <WithTracking shipment={shipment} {...rest} />;
  return <Waiting problem={notFound ? "The shipment is no longer there" : isError ? (error ?? "") : ""} onRetry={notFound ? undefined : () => void reload()} onClose={rest.onClose} />;
}

function WithTracking({ shipment, kind, party, onClose }: Omit<HouseNoticeModalProps, "shipmentId"> & { shipment: ShipmentItem }) {
  const tracking = useShipmentTracking(shipment.id);
  // The sailing first: a roll names the one it is on now, not the vessel still written on the shipment.
  const sailing = useShipmentSailing(shipment.id, shipmentSailingKind(shipment));
  if (tracking.data && (sailing.place || !sailing.isLoading)) return <TellCustomerModal shipment={shipment} tracking={tracking.data} initialKind={kind} initialParty={party} onClose={onClose} />;
  return <Waiting problem={tracking.isError ? apiErrorMessage(tracking.error) : ""} onRetry={() => void tracking.refetch()} onClose={onClose} />;
}

function Waiting({ problem, onRetry, onClose }: { problem: string; onRetry?: () => void; onClose: () => void }) {
  return (
    <AppModal open onClose={onClose} title="Tell the customer" size="large">
      <div className="flex justify-center py-10 text-[13px] text-slate-700">
        {problem ? (
          <span role="alert">
            Could not load the shipment - {problem}. {onRetry && <Button size="small" onClick={onRetry}>Retry</Button>}
          </span>
        ) : (
          <Spin />
        )}
      </div>
    </AppModal>
  );
}
