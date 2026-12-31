"use client";

import Link from "next/link";
import { LoadFailed } from "@/components/LoadFailed";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useShipmentsUnsent } from "@/hooks/useSendAgain";
import { BTN, BTN_SM, LINK } from "@/styles/ui";

interface ShipmentSendAgainProps {
  /** Only this shipment (its own page); without it every one of the company, each named by its job number. */
  shipmentId?: string;
  manager: boolean;
}

// For managers: the changes and deletions Trucking, the warehouse or Invoicing missed for good ("Not sent"),
// so they still hold the old value, and "Send again", which gives them the shipment's value of now.
export const ShipmentSendAgain = ({ shipmentId, manager }: ShipmentSendAgainProps) => {
  const toast = useToast();
  const { unsent, readFailed, readError, readAgain, sendAgain } = useShipmentsUnsent(shipmentId, manager);
  // Not read is not "everything was sent".
  if (manager && readFailed)
    return (
      <div className="mb-3">
        <LoadFailed what="the changes that were not sent" error={apiErrorMessage(readError)} onRetry={() => void readAgain()} />
      </div>
    );
  if (!manager || !unsent.length) return null;

  const handleSendAgain = (id: string) =>
    sendAgain
      .mutateAsync(id)
      .then((res) => (res.unsent ? toast.error("Still not sent — see the reason") : toast.success("Sent again")))
      .catch((e: unknown) => toast.error(`Send again: ${apiErrorMessage(e)}`));

  return (
    <div role="status" className="mb-3 flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
      {unsent.map((u) => (
        <div key={u.shipmentId} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Not sent</span>
            {!shipmentId && (
              <>
                {" · "}
                {/* A deleted shipment has no page. */}
                {u.deleted ? u.jobNumber : <Link href={`/shipments/${encodeURIComponent(u.shipmentId)}`} className={LINK}>{u.jobNumber}</Link>}
              </>
            )}
            {" — "}
            {u.what.join(", ")}
            {u.lastError ? ` · ${u.lastError}` : ""}
          </span>
          <button type="button" aria-label={`Send ${u.jobNumber} again`} disabled={sendAgain.isPending} onClick={() => void handleSendAgain(u.shipmentId)} className={`${BTN} ${BTN_SM}`}>
            Send again
          </button>
        </div>
      ))}
    </div>
  );
};
