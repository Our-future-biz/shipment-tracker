"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentSailings, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDayWords } from "@/lib/date";
import { EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { AHEAD_DAYS, closesSoon, sailingsSoon, type HomeService } from "../../_lib/agentHome";
import { agentSailingHref, agentSailingMarks, noSailingsWords, notAllWords, takesCargo } from "../../_lib/agentPortal";
import { agentRunsBoxes } from "../../_lib/agentQueue";
import { freeWords } from "../../_lib/attention";
import { containersWords } from "../../_lib/boxUtilization";
import { arrivalWords, CUTOFF_TONE, cutoffState, cutoffText, cutoffWords, sailingTitle } from "../../_lib/sailings";
import { BoxFillChip } from "../../_components/BoxFillChip";
import { PhoneCard, PhoneCards } from "../../_components/PhoneCards";
import { SailingStagePill } from "../../_components/SailingStageControl";

/** How many of those that left are listed before "Show all". */
const LEFT_FIRST = 10;

function SailingsTable({ sailings, agent, left }: { sailings: AgentSailing[]; agent?: string; left?: boolean }) {
  const today = businessToday();
  const narrow = useNarrowWindow();
  const router = useRouter();
  const row = (s: AgentSailing) => {
    const takes = !left && takesCargo(s, today);
    const over = (s.free.cbm ?? 0) < 0 || (s.free.kg ?? 0) < 0;
    return {
      near: left ? "" : cutoffWords(s.cutoffDate, today),
      arrival: arrivalWords(s, formatDayWords),
      takes,
      marks: (
        <>
          <SailingStagePill sailing={s} />
          {!left &&
            agentSailingMarks(s, today).map((m) => (
              <Pill key={m.text} tone={m.tone}>
                {m.text}
              </Pill>
            ))}
        </>
      ),
      room: takes ? <span className={over ? "font-semibold text-red-600" : ""}>{freeWords(s.free)}</span> : null,
      own: (
        <>
          {s.ownBookings > 0 && <span className="block text-[11px] text-amber-700">{s.ownBookings} waiting</span>}
          {!left && s.ownRefused > 0 && <span className="block text-[11px] text-red-600">{s.ownRefused} refused</span>}
        </>
      ),
      // Only the agent books; on an import service the boxes are filled on their own page.
      button: left ? null : !agent && takes && !agentRunsBoxes(s) ? (
        <Button type="primary" size={narrow ? "large" : "small"} aria-label={`Book cargo on ${sailingTitle(s)}`} onClick={() => router.push(agentSailingHref(s.id, agent, true))}>
          Book cargo
        </Button>
      ) : (
        <Button size={narrow ? "large" : "small"} aria-label={`Open ${sailingTitle(s)}`} onClick={() => router.push(agentSailingHref(s.id, agent))}>
          {agentRunsBoxes(s) ? "Open box" : "Open"}
        </Button>
      ),
    };
  };
  const name = (s: AgentSailing) => (
    <Link href={agentSailingHref(s.id, agent)} className={`${LINK} ${REF} font-semibold`}>
      {sailingTitle(s)}
    </Link>
  );
  if (narrow)
    return (
      <PhoneCards>
        {sailings.map((s) => {
          const r = row(s);
          return (
            <PhoneCard
              key={s.id}
              title={name(s)}
              marks={r.marks}
              lines={[
                `${s.pol} → ${s.pod} · ${containersWords(s)}`,
                !left && s.cutoffDate && (
                  <>
                    Cut-off {cutoffText(s.cutoffDate, s.cutoffTime, formatDayWords)} <span className={`font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today, s.cutoffTime)]}`}>{r.near}</span>
                  </>
                ),
                [s.departureDate && `Departure ${formatDayWords(s.departureDate)}`, r.arrival].filter(Boolean).join(" · "),
                <BoxFillChip key="fill" fill={s.fill} spelled />,
                r.room && <>Room left: {r.room}</>,
                <>
                  {agent ? "Agent's shipments" : "Your shipments"}: {s.ownShipments}
                  {r.own}
                </>,
              ]}
              actions={r.button}
            />
          );
        })}
      </PhoneCards>
    );
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${TH} !pl-4`}>{sailings.some(agentRunsBoxes) ? "Box" : "Sailing"}</th>
            <th className={TH}>Route</th>
            {!left && <th className={TH}>Cut-off</th>}
            <th className={TH}>Departure</th>
            <th className={TH}>Box utilization</th>
            {!left && <th className={TH}>Room left</th>}
            <th className={`${TH} !text-right ${left ? "!pr-4" : ""}`}>{agent ? "Agent's shipments" : "Your shipments"}</th>
            {!left && <th className={`${TH} !pr-4`} aria-label="What to do" />}
          </tr>
        </thead>
        <tbody>
          {sailings.map((s) => {
            const r = row(s);
            return (
              <tr key={s.id}>
                <td className={`${TD} !pl-4`}>
                  <span className="flex flex-wrap items-center gap-1">
                    {name(s)} {r.marks}
                  </span>
                  <span className="block text-[11px] text-slate-500">{containersWords(s)}</span>
                </td>
                <td className={TD}>
                  {s.pol} → {s.pod}
                </td>
                {!left && (
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    {cutoffText(s.cutoffDate, s.cutoffTime, formatDayWords) || "—"}
                    {r.near && <span className={`block text-[11px] font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today, s.cutoffTime)]}`}>{r.near}</span>}
                    {s.docsCutoffDate && <span className="block text-[11px] text-slate-500">documents {cutoffText(s.docsCutoffDate, s.docsCutoffTime, formatDayWords)}</span>}
                  </td>
                )}
                <td className={`${TD} whitespace-nowrap tabular-nums`}>
                  {formatDayWords(s.departureDate) || "—"}
                  {r.arrival && <span className="block text-[11px] text-slate-500">{r.arrival}</span>}
                </td>
                <td className={TD}>
                  <BoxFillChip fill={s.fill} spelled />
                </td>
                {!left && <td className={`${TD} whitespace-nowrap tabular-nums`}>{r.room ?? EMPTY_CELL}</td>}
                <td className={`${TD} text-right tabular-nums ${left ? "!pr-4" : ""}`}>
                  {s.ownShipments}
                  {r.own}
                </td>
                {!left && <td className={`${TD} !pr-4 text-right`}>{r.button}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface AgentSailingsProps {
  /** The one our own people look at the portal as; left out for the agent's own account. */
  agent?: string;
  service: HomeService;
  /** Only those that close within a week. */
  closing: boolean;
}

// The sailings of one service of a handling agent: those of the next six weeks, the rest on asking, and those that have left - an export box until 90 days after it arrived.
export function AgentSailings({ agent, service, closing }: AgentSailingsProps) {
  const { sailings, isError, error, refetch } = useAgentSailings(agent);
  const [all, setAll] = useState({ coming: false, left: false });
  if (!sailings) return <LoadFailed what="the sailings" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />;
  const today = businessToday();
  const boxes = agentRunsBoxes(service);
  const coming = sailings.coming.filter((s) => s.serviceId === service.id);
  const left = sailings.onTheWater.filter((s) => s.serviceId === service.id);
  const soon = sailingsSoon(coming, today);
  const shown = closing ? coming.filter((s) => closesSoon(s, today)) : all.coming ? coming : soon;
  const shownLeft = all.left ? left : left.slice(0, LEFT_FIRST);
  // A guard for an older API, which sends no totals.
  const more = { coming: notAllWords(sailings.coming.length, sailings.totals?.coming ?? 0, "sailings to come of all your services"), left: notAllWords(sailings.onTheWater.length, sailings.totals?.onTheWater ?? 0, "sailings that left of all your services") };
  return (
    <div className="flex flex-col gap-4">
      <SectionCard title={closing ? "Closing within 7 days" : `${boxes ? "Boxes" : "Sailings"} to come`} bodyClassName="p-0" extra={shown.length > 0 ? <CountChip count={shown.length} /> : undefined}>
        {shown.length > 0 ? (
          <SailingsTable sailings={shown} agent={agent} />
        ) : (
          <p className={`${EMPTY_STATE} m-0 px-4`}>{closing ? "None closes within 7 days." : coming.length > 0 ? `No ${boxes ? "box" : "sailing"} in the next ${AHEAD_DAYS / 7} weeks.` : noSailingsWords(service, !agent)}</p>
        )}
        {!closing && (coming.length > soon.length || more.coming) && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            {coming.length > soon.length && (
              <Button onClick={() => setAll({ ...all, coming: !all.coming })}>{all.coming ? `Show the next ${AHEAD_DAYS / 7} weeks only` : `Show ${coming.length - soon.length} more`}</Button>
            )}
            <span className={HINT}>{[!all.coming && coming.length > soon.length && `The next ${AHEAD_DAYS / 7} weeks are listed.`, more.coming].filter(Boolean).join(" ")}</span>
          </div>
        )}
      </SectionCard>
      {!closing && left.length > 0 && (
        <SectionCard title="Departed and arrived" bodyClassName="p-0" extra={<CountChip count={left.length} />}>
          <SailingsTable sailings={shownLeft} agent={agent} left />
          {(left.length > LEFT_FIRST || more.left) && (
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              {left.length > LEFT_FIRST && <Button onClick={() => setAll({ ...all, left: !all.left })}>{all.left ? `Show the last ${LEFT_FIRST} only` : `Show ${left.length - LEFT_FIRST} more`}</Button>}
              {more.left && <span className={HINT}>{more.left}</span>}
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
