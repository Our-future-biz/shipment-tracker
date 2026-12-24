"use client";

import { Alert } from "antd";
import { isCancelled } from "@/lib/enums";

/** Says that a shipment is cancelled, and why (D22): on every tab of its page, and where Customs opens it. Nothing for any other. */
export function CancelledNotice({ shipment }: { shipment: { status?: string | null; cancelReason?: string | null } }) {
  if (!isCancelled(shipment.status)) return null;
  return (
    <Alert
      type="warning"
      showIcon
      className="mb-4"
      message="This shipment is cancelled"
      description={
        <span className="whitespace-pre-line break-words">
          {shipment.cancelReason?.trim() || "No reason was given: it was cancelled before a reason was asked for."}
        </span>
      }
    />
  );
}
