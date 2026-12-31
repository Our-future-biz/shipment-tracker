import type { interfaces } from "@/lib/api/client";
import { moreLines } from "../_lib/agentBooking";

/** What else the agent said of a booking - packages, Incoterm, contacts, its remark; nothing when it said nothing. */
export function MoreOfBooking({ more }: { more: interfaces.AgentBookingMore | null | undefined }) {
  const lines = moreLines(more);
  if (lines.length === 0) return null;
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
      {lines.map(([label, said]) => (
        <div key={label} className="contents">
          <dt className="text-slate-500">{label}</dt>
          <dd className="m-0 whitespace-pre-line [overflow-wrap:anywhere]">{said}</dd>
        </div>
      ))}
    </dl>
  );
}
