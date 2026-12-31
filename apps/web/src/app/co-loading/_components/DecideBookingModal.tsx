"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useDecideAgentBooking } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDayOf, businessTime, formatDayWords } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { acceptWords, BOOKING_KIND_LABEL, chargeWords, figuresDiffer, goodsDiffer, refuseWords, statedWords } from "../_lib/agentBooking";
import { versionsShown, versionWords } from "../_lib/agentMoney";
import { tableCbm, tableKg } from "../_lib/boxUtilization";
import { NO_REASON } from "../_lib/refuseReasons";
import { InChargeField, MoneyNote, ScreenedNote, useInCharge, useScreenedAccept } from "./AcceptWith";
import { MoreOfBooking } from "./MoreOfBooking";
import { RefuseReason } from "./RefuseReason";
import { linkNeedsReason, SAILING_STAGE_LABEL, stageOf } from "../_lib/sailings";

interface DecideBookingModalProps {
  asked: { booking: interfaces.AgentBookingToDecide; answer: "accept" | "refuse" } | null;
  sailing: { stage?: string | null };
  coordinatorIds: readonly string[];
  onClose: () => void;
  onAccepted: (made: { shipmentId: string; jobNumber: string; notes: string[] }) => void;
  /** The booking read again; null when it no longer waits. */
  asItIsNow: (id: string) => Promise<interfaces.AgentBookingToDecide | null>;
}

// Accept or refuse a handling agent's booking. It is answered as it is shown here: one the agent changed meanwhile is
// refused by the server, so nothing is accepted unseen; the dialog then shows it as it is now, to be answered again.
export function DecideBookingModal({ asked, sailing, coordinatorIds, onClose, onAccepted, asItIsNow }: DecideBookingModalProps) {
  const { accept, refuse } = useDecideAgentBooking();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The booking as it was read again after a refusal; null while the one asked about stands.
  const [fresh, setFresh] = useState<interfaces.AgentBookingToDecide | null>(null);
  useEffect(() => {
    setFresh(null);
    if (!asked) return;
    setReason("");
    setError(null);
  }, [asked]);
  const booking = asked && fresh?.id === asked.booking.id ? fresh : asked?.booking;
  const accepting = asked?.answer === "accept";
  const inCharge = useInCharge(coordinatorIds, asked);
  const screened = useScreenedAccept(accepting && booking ? { source: "booking", id: booking.id } : null);
  // One of our own shipments keeps its person in charge.
  const makesOne = accepting && booking && !booking.shipment;
  const asksReason = !accepting || (linkNeedsReason(sailing) && !booking?.inBox);
  const busy = accept.isPending || refuse.isPending;
  const differs = booking && accepting ? [figuresDiffer(booking), goodsDiffer(booking)].filter((w): w is string => w !== null) : [];

  const handleAnswer = async () => {
    if (!booking) return;
    const why = reason.trim();
    if (asksReason && !why) return setError(accepting ? "Say why the shipment still goes on this sailing." : NO_REASON);
    if (accepting && screened.problem) return setError(screened.problem);
    try {
      if (accepting) onAccepted(await accept.mutateAsync({ id: booking.id, expected: booking.updatedAt, ...(asksReason ? { reason: why } : {}), ...(makesOne && inCharge.value ? { personInCharge: inCharge.value } : {}), ...screened.with }));
      else await refuse.mutateAsync({ id: booking.id, expected: booking.updatedAt, reason: why });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      setFresh(await asItIsNow(booking.id).catch(() => null));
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
          <Button type="primary" danger={!accepting} loading={busy} disabled={accepting && (screened.isLoading || screened.refused)} onClick={handleAnswer}>
            {accepting ? "Accept" : "Refuse"}
          </Button>
        </div>
      }
    >
      {booking && (
        <div className="flex flex-col gap-3 text-[13px] text-slate-700">
          <p className="m-0">
            {booking.colli.toLocaleString("en-US")} colli, {tableKg(booking.weightKg)} kg, {tableCbm(booking.volumeCbm)} cbm
            {booking.adr ? `, dangerous goods ${booking.adr}` : statedWords(booking) && `, ${statedWords(booking)}`}
            {booking.cargoDescription ? ` - ${booking.cargoDescription}` : ""}
          </p>
          {booking.charges.length > 0 && (
            <ul className="m-0 list-none p-0">
              {booking.charges.map((c, i) => (
                <li key={i}>{chargeWords(c)}</li>
              ))}
            </ul>
          )}
          {versionsShown(booking.chargesLog).length > 0 && (
            <details>
              <summary className="cursor-pointer text-slate-700">How the amounts changed</summary>
              <ul className="m-0 mt-1 list-none p-0">
                {versionsShown(booking.chargesLog).map((v, i) => (
                  <li key={i} className="border-t border-slate-100 py-1">
                    <span className="block text-[12px] text-slate-500">
                      {formatDayWords(businessDayOf(v.at))}, {businessTime(v.at)} · {v.byName || (v.byAgent ? "The agent" : "One of us")}
                    </span>
                    {versionWords(v.charges, chargeWords)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <MoreOfBooking more={booking.more} />
          {accepting ? (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
              {acceptWords(booking).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="m-0">{refuseWords(booking)}</p>
          )}
          {differs.map((words) => (
            <p key={words} className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800" role="status">
              {words}
            </p>
          ))}
          {makesOne && <InChargeField id="accept-booking-person" inCharge={inCharge} />}
          {accepting && <MoneyNote screened={screened} />}
          {accepting && <ScreenedNote screened={screened} />}
          {!accepting && (
            <RefuseReason
              of="booking"
              value={reason}
              onChange={(said) => {
                setReason(said);
                setError(null);
              }}
              hint="The agent sees the reason. The sailing's history keeps it too."
            />
          )}
          {accepting && asksReason && (
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>Why</span>
              <Input.TextArea
                aria-label="Why the shipment still goes on this sailing"
                rows={2}
                maxLength={300}
                placeholder="e.g. Agreed with the CFS"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
              />
              <span className={HINT}>This sailing is {SAILING_STAGE_LABEL[stageOf(sailing)].toLowerCase()}: its history keeps the reason. The agent does not see it.</span>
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
