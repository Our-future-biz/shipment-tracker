"use client";

import Link from "next/link";
import { Button } from "antd";
import { LINK_CLASS } from "@/components/linkClass";
import { LoadFailed } from "@/components/LoadFailed";
import { StatusBadge } from "@/components/StatusBadge";
import { useQuoteShipments } from "@/hooks/useQuoteShipments";
import { apiErrorMessage } from "@/lib/api";
import { SalesDialog } from "../../../_components/SalesDialog";

interface QuoteShipmentsDialogProps {
  quoteNumber: string;
  onClose: () => void;
}

// Every live shipment booked under one quote, the oldest first, each opening its shipment. Another is
// booked with the quote's "Create New Shipment".
export const QuoteShipmentsDialog = ({ quoteNumber, onClose }: QuoteShipmentsDialogProps) => {
  const { byReference, isReading, error, reload } = useQuoteShipments([quoteNumber], { fresh: true });
  const shipments = isReading ? undefined : byReference?.get(quoteNumber);
  return (
    <SalesDialog
      open
      onClose={onClose}
      title={`Shipments of ${quoteNumber}`}
      subtitle={shipments?.length ? `${shipments.length} shipment${shipments.length === 1 ? "" : "s"} booked under this quote, the first one at the top.` : undefined}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {isReading && <p className="m-0 text-[13px] text-slate-400">Loading the shipments…</p>}
      {/* What was read before stays listed under it. */}
      {!isReading && error && (
        <p className="m-0 mb-3">
          <LoadFailed what="the shipments" error={apiErrorMessage(error)} onRetry={() => void reload()} />
        </p>
      )}
      {shipments?.length === 0 && <p className="m-0 text-[13px] text-slate-500">No shipment is booked under this quote any more.</p>}
      {!!shipments?.length && (
        <ul className="m-0 p-0 list-none divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {shipments.map((shipment, index) => (
            <li key={shipment.id} className="flex items-center justify-between gap-4 px-3 py-2">
              <span className="flex items-center gap-3 min-w-0">
                <span className="w-5 text-right text-xs text-slate-400 tabular-nums">{index + 1}.</span>
                <Link href={`/shipments/${shipment.id}`} className={`tabular-nums font-semibold ${LINK_CLASS}`}>
                  {shipment.jobNumber || "Shipment"}
                </Link>
              </span>
              {shipment.status && <StatusBadge status={shipment.status} />}
            </li>
          ))}
        </ul>
      )}
    </SalesDialog>
  );
};
