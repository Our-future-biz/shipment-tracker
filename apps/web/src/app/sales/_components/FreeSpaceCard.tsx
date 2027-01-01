"use client";

import { useState } from "react";
import Link from "next/link";
import { SectionCard } from "@/components/SectionCard";
import { useFreeLclSpace } from "@/hooks/useSailingsToSell";
import { businessToday, formatDate } from "@/lib/date";
import { CUTOFF_TONE, cutoffState, cutoffText, cutoffWords, sailingHref, sailingTitle } from "@/lib/sailingWords";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { eurWords, freeSpaceWords, roomWords } from "../_lib/quotedSailing";

// "Free LCL space" on the Quotes page (Council Outlay 19, S8): the Co-Loading sailings that still take cargo and have room,
// by cut-off, the soonest first. Folded to one line until it is opened; left out when there is none to sell. No costs, no profit.
export function FreeSpaceCard() {
  const { sailings, isError, refreshFailed } = useFreeLclSpace();
  const [open, setOpen] = useState(false);
  const today = businessToday();
  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The free LCL space could not be read. Reload the page to try again.
      </p>
    );
  if (sailings.length === 0) return null;
  return (
    <SectionCard title="Free LCL space" fold={{ open, onToggle: () => setOpen((o) => !o), subtitle: freeSpaceWords(sailings) }} bodyClassName="px-4 py-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr>
              <th className={TH}>Sailing</th>
              <th className={TH}>Route</th>
              <th className={TH}>Cut-off</th>
              <th className={TH}>Departure</th>
              <th className={TH}>Room left</th>
              <th className={TH}>Must earn</th>
            </tr>
          </thead>
          <tbody>
            {sailings.map((s) => {
              const near = cutoffWords(s.cutoffDate, today, s.cutoffTime);
              return (
                <tr key={s.id}>
                  <td className={TD}>
                    <Link href={sailingHref(s)} className={`${REF} ${LINK} font-semibold`}>
                      {sailingTitle(s)}
                    </Link>
                    <span className="block text-[11px] text-slate-500">{s.serviceLabel}</span>
                  </td>
                  <td className={TD}>
                    {s.pol} → {s.pod}
                  </td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    {cutoffText(s.cutoffDate, s.cutoffTime, formatDate) || "—"}
                    {near && <span className={`block text-[11px] font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today, s.cutoffTime)]}`}>{near}</span>}
                  </td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{formatDate(s.departureDate) || "—"}</td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{roomWords(s.free)}</td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{s.minEarningPerWm === null ? "—" : `${eurWords(s.minEarningPerWm)} per W/M`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`${HINT} m-0 pt-2`}>
        {refreshFailed && <span className="text-amber-700">It could not be read again just now: this is how it last stood. </span>}
        Against what each box is planned to take; no space is promised until a shipment is on the sailing. Must earn: what a shipment should bring after its own costs.
      </p>
    </SectionCard>
  );
}
