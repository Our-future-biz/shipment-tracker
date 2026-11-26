"use client";

import { Alert, Button } from "antd";
import { useRemeasureToTell } from "@/hooks/useShipmentAlerts";
import { apiErrorMessage } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/date";
import { remeasureCustomerNotice } from "@/lib/remeasureCustomerNotice";
import { useMessages } from "@/lib/toast";

// A remeasure difference and the invoice (Owl Council 2, S5; the owner's answer: a warning, not a
// stop): in a remeasure dispute the customer was the last to know. Where a job is costed and
// invoiced, this says the warehouse measured a difference and whether the customer was told - with
// the notice to copy for them, and "Customer told", which keeps who and when in the job's History.
// Once told it stays as one quiet line: "told on ...".
export function RemeasureNotToldNotice({ shipmentId, reference, className = "mb-4" }: { shipmentId: string; /** The job number, for the notice's heading. */ reference: string; className?: string }) {
  const messageApi = useMessages();
  const { toTell, markTold, isMarking } = useRemeasureToTell(shipmentId);
  if (!toTell) return null;

  if (toTell.customerToldAt) {
    return (
      <Alert
        className={className}
        type="info"
        showIcon
        message={`Remeasured: ${toTell.difference} — customer told on ${formatDateTime(toTell.customerToldAt)}${toTell.customerToldBy ? ` by ${toTell.customerToldBy}` : ""}`}
      />
    );
  }

  const onCopy = async () => {
    const text = remeasureCustomerNotice({ reference, declared: toTell.shipment, measured: toTell.remeasured, measuredOn: formatDate(toTell.informedAt) });
    try {
      await navigator.clipboard.writeText(text);
      messageApi.success("Notice copied — paste it into an e-mail to the customer");
    } catch {
      messageApi.error("Could not copy the notice");
    }
  };
  const onTold = async () => {
    try {
      await markTold(toTell.id);
      messageApi.success("Marked: customer told");
    } catch (e) {
      messageApi.error(`Not marked: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <Alert
      className={className}
      type="warning"
      showIcon
      message={`The warehouse measured a difference: ${toTell.difference} — the customer has not been told yet`}
      description={
        <div>
          Told to Operations on {formatDateTime(toTell.informedAt)}
          {toTell.informedBy ? ` by ${toTell.informedBy}` : ""}. Tell the customer before the invoice goes out; nothing stops the invoice.
        </div>
      }
      action={
        <span className="flex flex-col gap-1.5">
          <Button size="small" onClick={onCopy}>
            Copy notice for the customer
          </Button>
          <Button size="small" onClick={onTold} loading={isMarking}>
            Customer told
          </Button>
        </span>
      }
    />
  );
}
