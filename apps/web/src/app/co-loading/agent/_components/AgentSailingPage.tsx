"use client";

import type { ReactNode } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { WarningOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentSailing, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { useTabTitle } from "@/hooks/useTabTitle";
import { AGENT_HOME, isAgentAccount } from "@/lib/agentAccount";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { CARD, EMPTY_STATE, HINT, LABEL_TEXT, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { agentMissingWords } from "../../_lib/agentPortal";
import { containersWords, noVolumeWords, rowNotes, tableCbm, tableFreightTons, tableKg } from "../../_lib/boxUtilization";
import { LOAD_STATE_LABEL } from "../../_lib/loadState";
import { arrivalWords, sailingTitle } from "../../_lib/sailings";
import { Meter, NoMeter } from "../../_components/BoxMeters";
import { RefreshFailed } from "../../_components/ReadFailed";
import { SailingStagePill } from "../../_components/SailingStageControl";
import { AgentFrame } from "./AgentFrame";

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className={LABEL_TEXT}>{label}</div>
    <div className="mt-0.5 text-[13px] font-medium text-slate-900 [overflow-wrap:anywhere]">{children || EMPTY_CELL}</div>
  </div>
);

function SailingFacts({ sailing }: { sailing: AgentSailing }) {
  return (
    <section className={`${CARD} px-5 py-4`} aria-label="Sailing">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className={`${REF} m-0 text-[15px] font-semibold text-slate-900`}>{sailingTitle(sailing)}</h2>
        <SailingStagePill sailing={sailing} />
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
        <Fact label="Service">{sailing.serviceLabel}</Fact>
        <Fact label="Port of Loading">{sailing.pol}</Fact>
        <Fact label="Port of Discharge">{sailing.pod}</Fact>
        <Fact label="HUB">{sailing.hub}</Fact>
        <Fact label="Container Type">{containersWords(sailing)}</Fact>
        <Fact label="Cut-off">{formatDate(sailing.cutoffDate)}</Fact>
        <Fact label="Departure">{formatDate(sailing.departureDate)}</Fact>
        <Fact label="Arrival">{arrivalWords(sailing, formatDate)}</Fact>
      </div>
    </section>
  );
}

function BoxShipments({ box, isAgent }: { box: AgentBox; isAgent: boolean }) {
  const { own, others, totals } = box;
  const figures = (f: { colli: number; weightKg: number; volumeCbm: number; freightTons: number }, cell: string) => (
    <>
      <td className={`${cell} text-right tabular-nums`}>{f.colli > 0 ? f.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.weightKg > 0 ? tableKg(f.weightKg) : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.volumeCbm > 0 ? tableCbm(f.volumeCbm) : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.freightTons > 0 ? tableFreightTons(f.freightTons) : EMPTY_CELL}</td>
    </>
  );
  return (
    <SectionCard title="Shipments in the box" bodyClassName="p-0" extra={totals.shipments > 0 ? <CountChip count={totals.shipments} /> : undefined}>
      {own.length === 0 && others.shipments === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No shipment is in the box yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${TH} !pl-4`}>Shipment</th>
                <th className={TH}>Shipper</th>
                <th className={TH}>Consignee</th>
                <th className={TH}>Customer</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Weight (kg)</th>
                <th className={`${TH} !text-right`}>Volume (cbm)</th>
                <th className={`${TH} !text-right`}>W/M</th>
                <th className={TH}>In the box</th>
                <th className={`${TH} !pr-4`}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {own.map((s, i) => (
                // Its cells are grey when it is cancelled, as on Box utilization.
                <tr key={s.jobNumber || i} className={s.cancelled ? "[&>td]:!text-slate-400" : ""}>
                  <td className={`${TD} !pl-4`}>
                    <span className={`${REF} font-semibold`}>{s.jobNumber || "(no number yet)"}</span>
                    {s.houseBolNumber && <span className="block text-[11px] text-slate-500">HBL {s.houseBolNumber}</span>}
                  </td>
                  <td className={TD}>{s.shipper || EMPTY_CELL}</td>
                  <td className={TD}>{s.consignee || EMPTY_CELL}</td>
                  <td className={TD}>{s.customer || EMPTY_CELL}</td>
                  {figures(s, TD)}
                  <td className={`${TD} whitespace-nowrap`}>{s.cancelled ? EMPTY_CELL : LOAD_STATE_LABEL[s.loadState]}</td>
                  <td className={`${TD} !pr-4`}>
                    <span className="flex flex-wrap gap-1">
                      {rowNotes({ ...s, counted: !s.cancelled }).map((n) => (
                        <Pill key={n.text} tone={n.tone}>
                          {n.text}
                        </Pill>
                      ))}
                      {s.adr.map((a) => (
                        <Pill key={a} tone="amber">
                          {a}
                        </Pill>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
              {others.shipments > 0 && (
                <tr>
                  <td className={`${TD} !pl-4`} colSpan={4}>
                    Other cargo · {others.shipments} {others.shipments === 1 ? "shipment" : "shipments"}
                  </td>
                  {figures(others, TD)}
                  <td className={TD} />
                  <td className={`${TD} !pr-4`} />
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${TD_TOTAL} !pl-4`} colSpan={4}>
                  Total
                </td>
                {figures(totals, TD_TOTAL)}
                <td className={TD_TOTAL} />
                <td className={`${TD_TOTAL} !pr-4`} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 px-4 py-3`}>{isAgent ? "Your own shipments are those that name your company as the Agent." : "The agent's own shipments are those with this company picked as the Agent; one where the name was only typed counts as other cargo."}</p>
    </SectionCard>
  );
}

// A sailing in the agent portal: its facts, how full its box is, and what is in it - the agent's own shipments in
// full, the rest as one line of figures. Read-only, with no way into a shipment and no money.
export function AgentSailingPage() {
  const { sailingId } = useParams<{ sailingId: string }>();
  const { user } = useAuth();
  const isAgent = isAgentAccount(user);
  const asked = useSearchParams().get("agent");
  // An agent sees their own, whatever the address says.
  const agent = isAgent ? undefined : (asked ?? undefined);
  const { data, isLoading, notFound, isError, error, refreshFailed, refetch } = useAgentSailing(sailingId, agent, !!user);
  useTabTitle(data ? sailingTitle(data.sailing) : undefined, "Agent portal");
  const box = data?.box;
  const missing = box ? agentMissingWords(box.missing) : "";
  return (
    <AgentFrame back={<BackLink href={agent ? `${AGENT_HOME}?agent=${encodeURIComponent(agent)}` : AGENT_HOME} className="mb-2">Sailings</BackLink>}>
      {data && box ? (
        <div className="flex flex-col gap-4">
          {refreshFailed && <RefreshFailed boxed what="sailing" onRetry={refetch} />}
          <SailingFacts sailing={data.sailing} />
          {missing && (
            <p className="m-0 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status">
              <WarningOutlined className="mt-0.5" aria-hidden />
              <span>{missing}</span>
            </p>
          )}
          {box.capacity ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {box.volume ? <Meter kind="volume" meter={box.volume} capacity={box.capacity} /> : <NoMeter kind="volume" total={`${tableCbm(box.totals.volumeCbm)} cbm`} reason={noVolumeWords(box.containerType)} />}
              {box.weight && <Meter kind="weight" meter={box.weight} capacity={box.capacity} />}
            </div>
          ) : (
            <p className={`${CARD} m-0 px-5 py-4 text-[13px] text-slate-700`} role="status">
              No capacity is known for a {box.containerType}: the totals are shown without a percentage.
            </p>
          )}
          <BoxShipments box={box} isAgent={isAgent} />
        </div>
      ) : isLoading || !user ? (
        <p className={`${HINT} m-0`}>Loading the sailing…</p>
      ) : notFound ? (
        <p className={`${HINT} m-0`}>This sailing was not found.</p>
      ) : (
        <LoadFailed what="the sailing" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />
      )}
    </AgentFrame>
  );
}
