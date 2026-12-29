"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useDecideAgentBooking } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { acceptWords, BOOKING_KIND_LABEL, chargeWords, figuresDiffer } from "../_lib/agentBooking";
import { tableCbm, tableKg } from "../_lib/boxUtilization";
import { linkNeedsReason, SAILING_STAGE_LABEL, stageOf } from "../_lib/sailings";

interface DecideBookingModalProps {
  asked: { booking: interfaces.AgentBookingToDecide; answer: "accept" | "refuse" } | null;
  sailing: { stage?: string | null };
  onClose: () => void;
  onAccepted: (made: { shipmentId: string; jobNumber: string; notes: string[] }) => void;
}

// Accept or refuse a handling agent's booking. It is answered as it is shown here: one the agent changed meanwhile is
// refused by the server, so nothing is accepted unseen.
export function DecideBookingModal({ asked, sailing, onClose, onAccepted }: DecideBookingModalProps) {
  const { accept, refuse } = useDecideAgentBooking();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!asked) return;
    setReason("");
    setError(null);
  }, [asked]);
  const booking = asked?.booking;
  const accepting = asked?.answer === "accept";
  const asksReason = !accepting || linkNeedsReason(sailing);
  const busy = accept.isPending || refuse.isPending;
  const differs = booking && accepting ? figuresDiffer(booking) : null;

  const handleAnswer = async () => {
    if (!booking) return;
    const why = reason.trim();
    if (asksReason && !why) return setError(accepting ? "Say why the shipment still goes on this sailing." : "Say why the booking is refused.");
    try {
      if (accepting) onAccepted(await accept.mutateAsync({ id: booking.id, expected: booking.updatedAt, ...(asksReason ? { reason: why } : {}) }));
      else await refuse.mutateAsync({ id: booking.id, expected: booking.updatedAt, reason: why });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={!!asked}
      onClose={busy ? () => undefined : onClose}
      title={accepting ? "Accept this booking?" : "Refuse this booking?"}
      subtitle={booking ? `${BOOKING_KIND_LABEL[booking.kind]} · ${booking.jobNumber || booking.shipper}` : undefined}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="primary" danger={!accepting} loading={busy} onClick={handleAnswer}>
            {accepting ? "Accept" : "Refuse"}
          </Button>
        </div>
      }
    >
      {booking && (
        <div className="flex flex-col gap-3 text-[13px] text-slate-700">
          <p className="m-0">
            {booking.colli.toLocaleString("en-US")} colli, {tableKg(booking.weightKg)} kg, {tableCbm(booking.volumeCbm)} cbm
            {booking.adr ? `, dangerous goods ${booking.adr}` : ""}
            {booking.cargoDescription ? ` - ${booking.cargoDescription}` : ""}
          </p>
          {booking.charges.length > 0 && (
            <ul className="m-0 list-none p-0">
              {booking.charges.map((c, i) => (
                <li key={i}>{chargeWords(c)}</li>
              ))}
            </ul>
          )}
          {accepting ? (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
              {acceptWords(booking).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="m-0">Its cargo leaves the box&apos;s figures at once.{booking.shipment ? ` ${booking.jobNumber} itself stays as it is.` : ""}</p>
          )}
          {differs && (
            <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800" role="status">
              {differs}
            </p>
          )}
          {asksReason && (
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>Why</span>
              <Input.TextArea
                aria-label={accepting ? "Why the shipment still goes on this sailing" : "Why the booking is refused"}
                rows={2}
                maxLength={300}
                placeholder={accepting ? "e.g. Agreed with the CFS" : "e.g. The box is full"}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
              />
              <span className={HINT}>{accepting ? `This sailing is ${SAILING_STAGE_LABEL[stageOf(sailing)].toLowerCase()}: its history keeps the reason. The agent does not see it.` : "The agent sees this reason in its portal. The sailing's history keeps it too."}</span>
            </label>
          )}
          {error && (
            <p className="m-0 text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </AppModal>
  );
}
