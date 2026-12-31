"use client";

import Link from "next/link";
import { Pill } from "@/components/Pill";
import type { AgentHomeBooking } from "@/hooks/useCoLoadingServices";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { HINT, LINK, REF } from "@/styles/ui";
import { acceptedNote } from "../../_lib/agentBooking";
import { agentSailingHref } from "../../_lib/agentPortal";
import { BookingRows } from "./BookingRows";

const STATUS = { waiting: { tone: "amber", text: "Waiting for us" }, accepted: { tone: "green", text: "Accepted" }, refused: { tone: "red", text: "Refused" } } as const;

/** The agent's bookings on all sailings of a service: what waits for us, and what we answered in the last 30 days. They are changed and withdrawn on the sailing's page. */
export function AgentBookings({ bookings, more, agent, onSailings, empty }: { bookings: AgentHomeBooking[]; more: boolean; agent?: string; /** Beside the queue's own list of what was asked with no sailing. */ onSailings: boolean; empty?: string }) {
  return (
    <BookingRows
      title={`${agent ? "The agent's bookings" : "Your bookings"}${onSailings ? " on a sailing" : ""}`}
      rows={bookings}
      statusTitle="Our answer"
      empty={empty}
      status={(b) => (
        <>
          <Pill tone={STATUS[b.status].tone}>{STATUS[b.status].text}</Pill>
          <span className="text-[11px] text-slate-500">
            {b.status === "waiting" && "since "}
            {formatDayWords(businessDayOf(b.at))}
          </span>
        </>
      )}
      note={(b) => (b.status === "refused" ? b.reason : b.status === "accepted" ? acceptedNote(b) : "")}
      sailing={(b) => (
        <Link href={agentSailingHref(b.sailingId, agent)} className={`${LINK} ${REF}`}>
          {b.sailing}
        </Link>
      )}
      footer={<p className={`${HINT} m-0 px-4 py-3`}>{more && "Not all are listed: the older answers are left out. "}Answers stay here for 30 days, and for good on the sailing&apos;s page.</p>}
    />
  );
}
