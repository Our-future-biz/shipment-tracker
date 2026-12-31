import type { ReactNode } from "react";
import { Checkbox } from "antd";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { formatDate } from "@/lib/date";
import { REF, TD, TH } from "@/styles/ui";
import { QUEUE_STATUS_LABEL, QUEUE_STATUS_TONE, tickedAll, ticksFull } from "../_lib/agentQueue";
import { tableCbm, tableKg } from "../_lib/boxUtilization";

interface QueueTableProps {
  shipments: readonly AgentQueueShipment[];
  /** Left out where nothing is ticked. */
  ticks?: { ticked: readonly string[]; set: (ids: string[]) => void; can: (s: AgentQueueShipment) => boolean; /** What the tick is for, where the page has other ticks for the same shipments: " to take back". */ of?: string };
  /** The shipment's number, and its box: links for those who may follow them. */
  job: (s: AgentQueueShipment) => ReactNode;
  box: (sailing: NonNullable<AgentQueueShipment["sailing"]>, s: AgentQueueShipment) => ReactNode;
  /** The service of each, where several are listed together. */
  serviceName?: (id: string) => string;
}

// The shipments confirmed to a handling agent and where each stands: the agent's own list in the portal, and the same one on our service's page.
export function QueueTable({ shipments, ticks, job, box, serviceName }: QueueTableProps) {
  const able = ticks ? tickedAll(shipments.filter(ticks.can).map((s) => s.id)) : [];
  const full = !!ticks && ticksFull(ticks.ticked.length);
  const all = able.length > 0 && (full || able.every((id) => ticks!.ticked.includes(id)));
  return (
    <div className="relative max-h-[560px] overflow-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {ticks && (
              <th className={`${TH} w-10 !pl-4`}>
                <Checkbox aria-label={`Tick all${ticks.of ?? ""}`} checked={all} indeterminate={!all && ticks.ticked.length > 0} disabled={able.length === 0} onChange={(e) => ticks.set(e.target.checked ? able : [])} />
              </th>
            )}
            <th className={`${TH} ${ticks ? "" : "!pl-4"}`}>Shipment</th>
            <th className={TH}>Shipper</th>
            <th className={TH}>Consignee</th>
            <th className={`${TH} !text-right`}>Colli</th>
            <th className={`${TH} !text-right`}>Weight (kg)</th>
            <th className={`${TH} !text-right`}>Volume (cbm)</th>
            <th className={TH}>Received</th>
            <th className={TH}>Status</th>
            <th className={`${TH} !pr-4`}>Box</th>
          </tr>
        </thead>
        <tbody>
          {shipments.map((s) => {
            const isTicked = !!ticks?.ticked.includes(s.id);
            return (
              <tr key={s.id} className={isTicked ? "bg-indigo-50/60" : ""}>
                {ticks && (
                  <td className={`${TD} !pl-4`}>
                    <Checkbox aria-label={`Tick ${s.jobNumber}${ticks.of ?? ""}`} checked={isTicked} disabled={!ticks.can(s) || (full && !isTicked)} onChange={(e) => ticks.set(e.target.checked ? [...ticks.ticked, s.id] : ticks.ticked.filter((id) => id !== s.id))} />
                  </td>
                )}
                <td className={`${TD} ${ticks ? "" : "!pl-4"}`}>
                  <span className={`${REF} font-semibold`}>{job(s)}</span>
                  {s.houseBolNumber && <span className="block text-[11px] text-slate-500">HBL {s.houseBolNumber}</span>}
                  {s.cargoDescription && <span className="block max-w-[240px] truncate text-[11px] text-slate-500">{s.cargoDescription}</span>}
                  {serviceName && <span className="block text-[11px] text-slate-500">{serviceName(s.serviceId)}</span>}
                </td>
                <td className={TD}>{s.shipper || EMPTY_CELL}</td>
                <td className={TD}>{s.consignee || EMPTY_CELL}</td>
                {/* A figure that is missing is a dash, never a 0. */}
                <td className={`${TD} text-right tabular-nums`}>{s.colli > 0 ? s.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{s.weightKg > 0 ? tableKg(s.weightKg) : EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{s.volumeCbm > 0 ? tableCbm(s.volumeCbm) : EMPTY_CELL}</td>
                <td className={`${TD} whitespace-nowrap tabular-nums`}>{s.receivedOn ? formatDate(s.receivedOn) : EMPTY_CELL}</td>
                <td className={TD}>
                  <span className="flex flex-wrap gap-1">
                    <Pill tone={QUEUE_STATUS_TONE[s.status]}>{QUEUE_STATUS_LABEL[s.status]}</Pill>
                    {s.adr.map((a) => (
                      <Pill key={a} tone="amber">
                        {a}
                      </Pill>
                    ))}
                    {s.dangerous && s.adr.length === 0 && <Pill tone="amber">Dangerous goods</Pill>}
                  </span>
                </td>
                <td className={`${TD} !pr-4`}>{s.sailing ? box(s.sailing, s) : EMPTY_CELL}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
