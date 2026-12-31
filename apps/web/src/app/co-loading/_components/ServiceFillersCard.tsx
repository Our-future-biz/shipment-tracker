"use client";

import { Button } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { useServiceFillers } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, TD, TH } from "@/styles/ui";
import { callListText, noFillersWords } from "../_lib/fillers";
import { RefreshFailed } from "./ReadFailed";

// Who fills the box, and who is missing (Owl Council 2, S12): the service's customers by W/M over its
// last eight sailings that left, and those not seen for four weeks - a call list to copy. No money.
export function ServiceFillersCard({ serviceId, serviceName }: { serviceId: string; serviceName: string }) {
  const message = useMessages();
  const { fillers, isLoading, refreshFailed, error, refetch } = useServiceFillers(serviceId);
  if (isLoading) return null;
  if (!fillers)
    return (
      <SectionCard title="Who fills the box">
        <LoadFailed what="the customers" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      </SectionCard>
    );
  const missing = fillers.customers.filter((c) => c.notSeen).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(callListText(serviceName, fillers.customers, formatDate));
      message.success("Call list copied");
    } catch {
      message.error("Could not copy the call list");
    }
  };
  return (
    <SectionCard
      title="Who fills the box"
      bodyClassName="p-0"
      extra={
        <>
          {fillers.customers.length > 0 && <CountChip count={fillers.customers.length} />}
          {missing > 0 && (
            <Button size="small" onClick={() => void copy()}>
              Copy call list ({missing})
            </Button>
          )}
        </>
      }
    >
      {refreshFailed && <RefreshFailed what="list of customers" onRetry={refetch} />}
      {fillers.sailings === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No sailing of the service has left yet: the list starts with the first.</p>
      ) : fillers.customers.length === 0 ? (
        // Sailings left with nothing counted in them: said, not a table of headings alone.
        <p className={`${EMPTY_STATE} m-0`}>{noFillersWords(fillers.sailings)}</p>
      ) : (
        <>
          <p className="m-0 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            Over the last {fillers.sailings} sailing{fillers.sailings === 1 ? "" : "s"} that left{fillers.from && ` (${formatDate(fillers.from)} – ${formatDate(fillers.to)})`}:{" "}
            {fillers.totalWm.toLocaleString("en-US", { maximumFractionDigits: 2 })} W/M. <span className={HINT}>Short-shipped cargo is not counted. Not seen: their last sailing left more than four weeks ago, nothing of theirs is on a sailing to come and none was left behind since.</span>
          </p>
          <div className="overflow-x-auto px-4 py-3">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Customer</th>
                  <th className={`${TH} text-right`}>W/M</th>
                  <th className={`${TH} text-right`}>Share</th>
                  <th className={`${TH} text-right`}>Shipments</th>
                  <th className={`${TH} text-right`}>Sailings</th>
                  <th className={TH}>Last sailing</th>
                </tr>
              </thead>
              <tbody>
                {fillers.customers.map((c) => (
                  <tr key={c.customerId ?? `typed:${c.customer}`}>
                    <td className={TD}>
                      {c.customer}
                      {c.notSeen && (
                        <Pill tone="amber" className="ml-1.5">
                          not seen for 4 weeks
                        </Pill>
                      )}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{c.wm.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.sharePct.toFixed(1)} %</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.shipments}</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.sailings}</td>
                    <td className={`${TD} tabular-nums`}>{formatDate(c.lastDeparture) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
}
