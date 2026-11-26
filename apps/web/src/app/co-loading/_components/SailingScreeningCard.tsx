"use client";

import { useState } from "react";
import Link from "next/link";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useSailingScreening } from "@/hooks/useCoLoadingServices";
import { formatDate } from "@/lib/date";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { SCREENING_STATE_LABEL, SCREENING_STATE_TONE } from "../../customers/_lib/screening";

// The parties the sailing carries and how each stands in sanctions screening (Owl Council 2, C9): each
// counted shipment's Customer, Shipper and Consignee. One listed party holds the whole shared box, so
// those not screened - and above all one that matched - come first; the screened ones fold away. A
// company is screened on its own page in the Customer Database; a name typed by hand on the shipment
// has no page to screen it on, and is picked from the Customer Database first.
export function SailingScreeningCard({ sailingId }: { sailingId: string }) {
  const { screening, isLoading, isError } = useSailingScreening(sailingId);
  const [showClear, setShowClear] = useState(false);
  if (isLoading) return null;
  if (isError || !screening || !screening.read)
    return (
      <SectionCard title="Sanctions screening">
        <p className="m-0 text-[13px] text-slate-700" role="alert">
          The parties&apos; screening could not be read from the Customer Database.
        </p>
      </SectionCard>
    );
  if (screening.parties.length === 0) return null;
  const open = screening.parties.filter((p) => p.state !== "clear");
  const clear = screening.parties.filter((p) => p.state === "clear");
  const shown = showClear ? screening.parties : open;

  return (
    <SectionCard
      title="Sanctions screening"
      extra={
        screening.hits > 0 ? (
          <Pill tone="red">{screening.hits === 1 ? "1 matched" : `${screening.hits} matched`}</Pill>
        ) : screening.unscreened > 0 ? (
          <Pill tone="amber">{screening.unscreened === 1 ? "1 not screened" : `${screening.unscreened} not screened`}</Pill>
        ) : (
          <Pill tone="green">All screened</Pill>
        )
      }
      bodyClassName="p-0"
    >
      {open.length === 0 && !showClear ? (
        <p className="m-0 px-4 py-3 text-[13px] text-slate-700">
          All {clear.length === 1 ? "1 party" : `${clear.length} parties`} of this box are screened and clear.
        </p>
      ) : (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-[620px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Party</th>
                <th className={`${TH} w-[170px]`}>As</th>
                <th className={`${TH} w-[190px]`}>Shipments</th>
                <th className={`${TH} w-[200px]`}>Screening</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.customerId ?? `typed:${p.name}`}>
                  <td className={TD}>
                    {p.customerId ? (
                      <Link href={`/customers/${p.customerId}`} className={`${LINK} font-medium`}>
                        {p.name}
                      </Link>
                    ) : (
                      <span title="Typed by hand on the shipment: pick it from the Customer Database to screen it">
                        {p.name} <span className="text-[11px] text-slate-400">(typed, not in the Customer Database)</span>
                      </span>
                    )}
                  </td>
                  <td className={TD}>{p.roles.join(", ")}</td>
                  <td className={`${TD} ${REF}`}>{p.jobNumbers.join(", ")}</td>
                  <td className={TD}>
                    <Pill tone={SCREENING_STATE_TONE[p.state]}>{SCREENING_STATE_LABEL[p.state]}</Pill>
                    {p.screenedAt && <span className="ml-1.5 text-[11px] text-slate-400">{formatDate(p.screenedAt.slice(0, 10))}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        One listed party holds the whole box. A company is screened on its page in the Customer Database; a clear screening counts for a year. The app checks no list itself.
        {clear.length > 0 && open.length > 0 && (
          <>
            {" "}
            <button type="button" onClick={() => setShowClear((on) => !on)} className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold ${LINK}`}>
              {showClear ? "Show only those to look at" : `Show the ${clear.length} screened ${clear.length === 1 ? "party" : "parties"} too`}
            </button>
          </>
        )}
        {clear.length > 0 && open.length === 0 && (
          <>
            {" "}
            <button type="button" onClick={() => setShowClear((on) => !on)} className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold ${LINK}`}>
              {showClear ? "Hide the list" : "Show the list"}
            </button>
          </>
        )}
      </p>
    </SectionCard>
  );
}
