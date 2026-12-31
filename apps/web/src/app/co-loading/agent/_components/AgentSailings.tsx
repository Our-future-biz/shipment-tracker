"use client";

import Link from "next/link";
import { LoadFailed } from "@/components/LoadFailed";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useAgentSailings, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { agentSailingHref, agentSailingMark, noAgentSailings, notAllWords, takesCargo } from "../../_lib/agentPortal";
import { freeWords } from "../../_lib/attention";
import { containersWords } from "../../_lib/boxUtilization";
import { arrivalWords, CUTOFF_TONE, cutoffState, cutoffWords, sailingTitle } from "../../_lib/sailings";
import { BoxFillChip } from "../../_components/BoxFillChip";
import { RefreshFailed } from "../../_components/ReadFailed";
import { SailingStagePill } from "../../_components/SailingStageControl";

function SailingsTable({ sailings, agent, left }: { sailings: AgentSailing[]; agent?: string; left?: boolean }) {
  const today = businessToday();
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${TH} !pl-4`}>Sailing</th>
            <th className={TH}>Route</th>
            {!left && <th className={TH}>Cut-off</th>}
            <th className={TH}>Departure</th>
            <th className={TH}>Box utilization</th>
            {!left && <th className={TH}>Room left</th>}
            <th className={`${TH} !pr-4 !text-right`}>{agent ? "Agent's shipments" : "Your shipments"}</th>
          </tr>
        </thead>
        <tbody>
          {sailings.map((s) => {
            const near = left ? "" : cutoffWords(s.cutoffDate, today);
            const mark = left ? null : agentSailingMark(s, today);
            const arrival = arrivalWords(s, formatDate);
            return (
              <tr key={s.id}>
                <td className={`${TD} !pl-4`}>
                  <Link href={agentSailingHref(s.id, agent)} className={`${LINK} ${REF} font-semibold`}>
                    {sailingTitle(s)}
                  </Link>{" "}
                  <SailingStagePill sailing={s} />
                  {mark && <Pill tone={mark.tone}>{mark.text}</Pill>}
                  <span className="block text-[11px] text-slate-500">
                    {s.serviceLabel} · {containersWords(s)}
                  </span>
                </td>
                <td className={TD}>
                  {s.pol} → {s.pod}
                </td>
                {!left && (
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    {formatDate(s.cutoffDate) || "—"}
                    {near && <span className={`block text-[11px] font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today)]}`}>{near}</span>}
                  </td>
                )}
                <td className={`${TD} whitespace-nowrap tabular-nums`}>
                  {formatDate(s.departureDate) || "—"}
                  {arrival && <span className="block text-[11px] text-slate-500">{arrival}</span>}
                </td>
                <td className={TD}>
                  <BoxFillChip fill={s.fill} />
                </td>
                {!left && <td className={`${TD} whitespace-nowrap tabular-nums ${takesCargo(s, today) && ((s.free.cbm ?? 0) < 0 || (s.free.kg ?? 0) < 0) ? "font-semibold !text-red-600" : ""}`}>{takesCargo(s, today) ? freeWords(s.free) : EMPTY_CELL}</td>}
                <td className={`${TD} !pr-4 text-right tabular-nums`}>
                  {s.ownShipments}
                  {s.ownBookings > 0 && <span className="block text-[11px] text-amber-700">{s.ownBookings} waiting</span>}
                  {!left && s.ownRefused > 0 && <span className="block text-[11px] text-red-600">{s.ownRefused} refused</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// The sailings of the services a handling agent is named on: those to come, and those that have left - an export box until 90 days after it arrived. The agent's own
// for their account; `agent`: the one our own people look at the portal as.
export function AgentSailings({ agent }: { agent?: string }) {
  const { sailings, isLoading, isError, error, refreshFailed, refetch } = useAgentSailings(agent);
  if (isLoading) return <p className={`${HINT} m-0`}>Loading the sailings…</p>;
  if (!sailings) return <LoadFailed what="the sailings" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />;
  // A guard for an older API, which sends no totals.
  const more = { coming: notAllWords(sailings.coming.length, sailings.totals?.coming ?? 0, "sailings to come"), left: notAllWords(sailings.onTheWater.length, sailings.totals?.onTheWater ?? 0, "sailings that left") };
  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="list of sailings" onRetry={refetch} />}
      <SectionCard title="Sailings to come" bodyClassName="p-0">
        {sailings.coming.length === 0 ? <p className={`${EMPTY_STATE} m-0`}>{noAgentSailings(sailings.services, !agent)}</p> : <SailingsTable sailings={sailings.coming} agent={agent} />}
        <p className={`${HINT} m-0 px-4 py-3`}>{more.coming && `${more.coming} `}Cut-offs and days are counted in Prague time.</p>
      </SectionCard>
      {sailings.onTheWater.length > 0 && (
        <SectionCard title="Departed and arrived" bodyClassName="p-0">
          <SailingsTable sailings={sailings.onTheWater} agent={agent} left />
          {more.left && <p className={`${HINT} m-0 px-4 py-3`}>{more.left}</p>}
        </SectionCard>
      )}
    </div>
  );
}
