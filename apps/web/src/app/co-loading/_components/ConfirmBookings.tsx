"use client";

import { useState } from "react";
import { Button } from "antd";
import { CustomerMessagesModal, type MessagesAsked } from "./CustomerMessagesModal";

/** Shipments just put on a sailing that has not left: their bookings can be confirmed. */
export interface JustLinked {
  sailingId: string;
  sailingName: string;
  shipmentIds: string[];
}

/** Right after linking (Council Outlay 19, S4): the customers' booking confirmations are offered, to write now or later from the sailing's Checklist and history. */
export function ConfirmBookings({ linked, onDone }: { linked: JustLinked | null; onDone: () => void }) {
  const [asked, setAsked] = useState<MessagesAsked | null>(null);
  if (!linked) return null;
  const one = linked.shipmentIds.length === 1;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-indigo-100 bg-indigo-50/60 px-4 py-2 text-[13px] text-slate-800" role="status">
      <span>
        {one ? "1 shipment was" : `${linked.shipmentIds.length} shipments were`} put on {linked.sailingName}: tell the {one ? "customer that it is" : "customers that they are"} booked?
      </span>
      <Button size="small" type="primary" onClick={() => setAsked({ kind: "booking_confirmed", shipmentIds: linked.shipmentIds, at: Date.now() })}>
        {one ? "Write the confirmation" : "Write the confirmations"}
      </Button>
      <Button size="small" type="text" onClick={onDone}>
        Later
      </Button>
      <CustomerMessagesModal
        sailingId={linked.sailingId}
        asked={asked}
        onClose={() => {
          setAsked(null);
          onDone();
        }}
      />
    </div>
  );
}
