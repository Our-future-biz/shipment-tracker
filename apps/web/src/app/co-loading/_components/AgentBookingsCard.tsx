"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "antd";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentBookingsToDecide, useDecideAgentBooking } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday } from "@/lib/date";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { BOOKING_KIND_LABEL, chargeWords, MANAGER_ACCEPTS_ROUTED } from "../_lib/agentBooking";
import { tableCbm, tableFreightTons, tableKg } from "../_lib/boxUtilization";
import { waitsWords } from "../_lib/agentQueue";
import { linkNeedsReason, stageHasLeft } from "../_lib/sailings";
import { canManageServices } from "../_lib/services";
import { AcceptSeveralModal, type ToAccept } from "./AcceptSeveralModal";
import { DecideBookingModal } from "./DecideBookingModal";
import { RefreshFailed } from "./ReadFailed";
import { RefuseModal, type ToRefuse } from "./RefuseModal";
import { REQUEST_LIST, RequestTick, RequestTools, useRequestList } from "./RequestTools";

type Booking = interfaces.AgentBookingToDecide;

interface AgentBookingsCardProps {
  sailing: { id: string; stage?: string | null };
  /** The service's coordinators: the first has a new shipment in charge, unless another is picked. */
  coordinatorIds: readonly string[];
  /** The service is closed: nothing goes in the box any more, so a booking is only refused, unless its shipment is in the box already. */
  serviceClosed: boolean;
}

// What handling agents booked in the portal and nobody decided yet. Those with room in the box are in the meters above;
// one that is not counted any more (the sailing left, its shipment went elsewhere) says why, and is still to be refused.
export function AgentBookingsCard({ sailing, coordinatorIds, serviceClosed }: AgentBookingsCardProps) {
  const { bookings, isError, error, refreshFailed, refetch } = useAgentBookingsToDecide(sailing.id);
  const [asked, setAsked] = useState<{ booking: Booking; answer: "accept" | "refuse" } | null>(null);
  const [made, setMade] = useState<{ shipmentId: string; jobNumber: string; notes: string[] } | null>(null);
  const isManager = canManageServices(useAuth().user?.role);
  const { acceptOne, refuseOne, refresh } = useDecideAgentBooking();
  const list = useRequestList(bookings, (b) => [b.jobNumber, b.shipper, b.consignee, b.reference, b.cargoDescription, b.bookedByName, BOOKING_KIND_LABEL[b.kind]]);
  const [refusing, setRefusing] = useState<ToRefuse[] | null>(null);
  const [several, setSeveral] = useState<ToAccept[] | null>(null);
  const today = businessToday();
  const left = stageHasLeft(sailing);
  // One whose shipment our people linked by hand is still accepted: its cargo is in the box, only the agent is not told so yet.
  const noAccept = serviceClosed ? "The service is closed: a booking can only be refused." : left ? "The sailing has left: a booking can only be refused." : null;

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The agent bookings could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  // Several at once only while nothing has to be said of each: a closed sailing, or one past its cut-off, asks for a reason.
  const byTicks = !noAccept && !linkNeedsReason(sailing);
  const picked = byTicks ? list.ticked.filter((b) => isManager || b.kind !== "routed") : [];
  const words = (b: Booking) => ({ id: b.id, words: [b.jobNumber || b.shipper, `${b.colli.toLocaleString("en-US")} colli`, `${tableKg(b.weightKg)} kg`].join(" · "), waits: waitsWords(businessDayOf(b.bookedAt), today).text });
  const alsoInBox = noAccept && bookings.some((b) => b.inBox) ? " One whose shipment is in the box already can still be accepted." : "";
  // None as last read, and the refresh failed: one may have come in since.
  if (bookings.length === 0 && !made && !asked && !several && !refusing) return refreshFailed ? <RefreshFailed what="agent bookings" onRetry={refetch} boxed /> : null;

  return (
    <SectionCard title="Agent bookings waiting" bodyClassName="p-0" extra={<CountChip count={bookings.length} />}>
      {refreshFailed && <RefreshFailed what="agent bookings" onRetry={refetch} />}
      {made && (
        <p className="m-0 border-b border-slate-100 px-4 py-3 text-[13px] text-slate-700" role="status">
          Accepted as{" "}
          <Link href={`/shipments/${made.shipmentId}`} className={LINK}>
            {made.jobNumber}
          </Link>
          , in the box now.
          {made.notes.map((note) => (
            <span key={note} className="mt-1 block text-amber-700">
              {note}
            </span>
          ))}
        </p>
      )}
      <RequestTools list={list} what="bookings">
        {byTicks && (
          <Button type="primary" disabled={picked.length === 0} onClick={() => setSeveral(picked.map((b) => ({ ...words(b), expected: b.updatedAt })))}>
            Accept {picked.length > 0 && picked.length}
          </Button>
        )}
        <Button disabled={list.ticked.length === 0} onClick={() => setRefusing(list.ticked.map((b) => ({ ...words(b), refuse: (reason) => refuseOne({ id: b.id, expected: b.updatedAt, reason }) })))}>
          Refuse {list.ticked.length > 0 && list.ticked.length}
        </Button>
      </RequestTools>
      {bookings.length > 0 && (
        <div className={REQUEST_LIST}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${TH} !pl-4`}>Booking</th>
                <th className={TH}>Shipper</th>
                <th className={TH}>Consignee</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Weight (kg)</th>
                <th className={`${TH} !text-right`}>Volume (cbm)</th>
                <th className={`${TH} !text-right`}>W/M</th>
                <th className={TH}>Money</th>
                <th className={TH}>Notes</th>
                <th className={`${TH} !pr-4`} aria-label="Answer" />
              </tr>
            </thead>
            <tbody>
              {list.shown.map((b) => (
                <tr key={b.id}>
                  <td className={`${TD} !pl-4`}>
                    <RequestTick list={list} row={b} className="!mr-2" label={`Tick the booking of ${b.jobNumber || b.shipper}`} />
                    <span className="font-semibold">{BOOKING_KIND_LABEL[b.kind]}</span>
                    {b.shipment && b.jobNumber ? (
                      <Link href={`/shipments/${b.shipment.id}`} className={`${LINK} ml-2`}>
                        {b.jobNumber}
                      </Link>
                    ) : (
                      b.reference && <span className={`${REF} ml-2`}>{b.reference}</span>
                    )}
                    <span className="block text-[11px] text-slate-500">booked by {[b.bookedByName, b.agentName].filter(Boolean).join(", ") || "the agent"} · waits <span className={waitsWords(businessDayOf(b.bookedAt), today).late ? "font-semibold text-red-600" : ""}>{waitsWords(businessDayOf(b.bookedAt), today).text}</span></span>
                  </td>
                  <td className={TD}>{b.shipper || EMPTY_CELL}</td>
                  <td className={TD}>{b.consignee || EMPTY_CELL}</td>
                  <td className={`${TD} text-right tabular-nums`}>{b.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableKg(b.weightKg)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableCbm(b.volumeCbm)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableFreightTons(b.freightTons)}</td>
                  <td className={TD}>
                    {b.charges.length === 0
                      ? EMPTY_CELL
                      : b.charges.map((c, i) => (
                          <span key={i} className="block whitespace-nowrap text-[12px]">
                            {chargeWords(c)}
                          </span>
                        ))}
                  </td>
                  <td className={TD}>
                    {b.adr && <Pill tone="amber">{b.adr}</Pill>}
                    {b.notCounted && <span className="block text-[12px] text-amber-700">Not counted: {b.notCounted}</span>}
                    {!b.adr && !b.notCounted && EMPTY_CELL}
                  </td>
                  <td className={`${TD} !pr-4`}>
                    <span className="flex justify-end gap-2">
                      {(!noAccept || b.inBox) && (
                        <Button size="small" type="primary" disabled={!isManager && b.kind === "routed"} aria-label={`Accept the booking of ${b.jobNumber || b.shipper}`} onClick={() => setAsked({ booking: b, answer: "accept" })}>
                          Accept
                        </Button>
                      )}
                      <Button size="small" aria-label={`Refuse the booking of ${b.jobNumber || b.shipper}`} onClick={() => setAsked({ booking: b, answer: "refuse" })}>
                        Refuse
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {bookings.length > 0 && <p className={`${HINT} m-0 px-4 py-3`}>{noAccept ? `${noAccept}${alsoInBox}` : "Counted in the meters above, not among the shipments, the W/M or Earnings, until they are accepted."}{!isManager && !noAccept && bookings.some((b) => b.kind === "routed") && ` ${MANAGER_ACCEPTS_ROUTED}`}</p>}
      <AcceptSeveralModal items={several} coordinatorIds={coordinatorIds} accept={(b, personInCharge) => acceptOne({ id: b.id, expected: b.expected, ...(personInCharge ? { personInCharge } : {}) })} refresh={refresh} onClose={() => setSeveral(null)} />
      <RefuseModal items={refusing} of="booking" what={["booking", "bookings"]} hint="The sailing's history keeps the reason too." refresh={refresh} onClose={() => setRefusing(null)} />
      <DecideBookingModal asked={asked} coordinatorIds={coordinatorIds} sailing={sailing} onClose={() => setAsked(null)} onAccepted={setMade} asItIsNow={async (id) => (await refetch()).data?.find((b) => b.id === id) ?? null} />
    </SectionCard>
  );
}
