"use client";

import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useServiceMonths } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { fmtMoney } from "@/lib/money";
import { EMPTY_STATE, HINT, TD, TH } from "@/styles/ui";
import { monthWords } from "../_lib/accruals";
import { monthsWords, toldWords } from "../_lib/months";
import { RefreshFailed } from "./ReadFailed";

// A service month by month, for managers (Owl Council 2, M4): the boxes it sailed, how full they were,
// what each box made, the shipments rolled to a later sailing and those whose customer was told - over the last
// twelve months, the newest first. Live figures, as the trend's. The council's word: read it once
// eight real sailings have left; before that the card says so above the figures.
export function ServiceMonthsCard({ serviceId }: { serviceId: string }) {
  const { months, isLoading, refreshFailed, error, refetch } = useServiceMonths(serviceId, true);
  if (isLoading) return null;
  if (!months)
    return (
      <SectionCard title="Month by month">
        <LoadFailed what="the months" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      </SectionCard>
    );
  const rows = months.months;
  return (
    <SectionCard title="Month by month" bodyClassName="p-0" extra={rows.length > 0 ? <CountChip count={rows.length} /> : undefined}>
      {refreshFailed && <RefreshFailed what="list of months" onRetry={refetch} />}
      <p className={`m-0 border-b border-slate-100 px-4 py-2.5 text-[13px] ${months.enough ? "font-medium text-slate-800" : "text-amber-800 bg-amber-50"}`}>{monthsWords(months)}</p>
      {rows.length === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No sailing has left in the last twelve months.</p>
      ) : (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Month</th>
                <th className={`${TH} w-[90px] text-right`}>Sailings</th>
                <th className={`${TH} w-[90px] text-right`}>Boxes</th>
                <th className={`${TH} w-[100px] text-right`}>Avg. full</th>
                <th className={`${TH} w-[170px] text-right`}>Profit per box</th>
                <th className={`${TH} w-[90px] text-right`}>Rolled</th>
                <th className={`${TH} w-[130px] text-right`}>Shipments told</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.month}>
                  <td className={`${TD} font-medium !text-slate-900`}>{monthWords(m.month)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{m.sailings}</td>
                  <td className={`${TD} text-right tabular-nums`}>{m.boxes}</td>
                  <td className={`${TD} text-right tabular-nums`}>{m.averageFillPct === null ? "—" : `${m.averageFillPct}%`}</td>
                  <td className={`${TD} text-right tabular-nums ${m.profitPerBoxEur !== null && m.profitPerBoxEur < 0 ? "!text-red-600" : ""}`}>
                    {m.profitPerBoxEur === null ? (
                      <span className="text-slate-500" title={`${m.profitKnown} of ${m.sailings} sailings have a complete profit`}>
                        not known{m.sailings > 1 ? ` (${m.profitKnown} of ${m.sailings})` : ""}
                      </span>
                    ) : (
                      <span title={m.atInvoiced ? `${m.atInvoiced} of ${m.sailings} sailings at the invoices of their box costs, the rest at the estimate` : undefined}>{fmtMoney(m.profitPerBoxEur, "EUR", true)}</span>
                    )}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{m.rolled}</td>
                  <td className={`${TD} text-right tabular-nums ${m.told < m.toTell ? "!text-amber-700" : ""}`}>{toldWords(m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        Live figures, by the month of each sailing&apos;s departure. A month&apos;s profit per box is &quot;not known&quot; until every sailing of it has a complete profit, as the trend counts
        it: at the estimate, or at the invoices once all box costs of a sailing are in. Rolled: shipments moved on from the month&apos;s sailings to a later one. Shipments told: of those that sailed and those rolled, the ones whose customer was told. A sailing with nothing on it that was
        never set to Departed is in no month: most likely it did not sail.
      </p>
    </SectionCard>
  );
}
