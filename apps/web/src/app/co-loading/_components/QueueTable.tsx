"use client";

import { useState, type ReactNode } from "react";
import { Button, Checkbox } from "antd";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { businessDayOf, formatDate } from "@/lib/date";
import { LINK_PLAIN, REF, TD, TH } from "@/styles/ui";
import { planLines } from "../_lib/agentCargo";
import { NEXT_SORT, type ReceivedSort } from "../_lib/agentHome";
import { QUEUE_STATUS_LABEL, QUEUE_STATUS_TONE, tickedAll, ticksFull } from "../_lib/agentQueue";
import { queueNotes } from "../_lib/agentRecord";
import { tableCbm, tableKg } from "../_lib/boxUtilization";
import { PhoneCard, PhoneCards } from "./PhoneCards";

interface QueueTableProps {
  shipments: readonly AgentQueueShipment[];
  /** Left out where nothing is ticked. */
  ticks?: { ticked: readonly string[]; set: (ids: string[]) => void; can: (s: AgentQueueShipment) => boolean; /** What the tick is for, where the page has other ticks for the same shipments: " to take back". */ of?: string };
  /** The shipment's number, and its box: links for those who may follow them. */
  job: (s: AgentQueueShipment) => ReactNode;
  box: (sailing: NonNullable<AgentQueueShipment["sailing"]>, s: AgentQueueShipment) => ReactNode;
  /** The service of each, where several are listed together. */
  serviceName?: (id: string) => string;
  /** Sorts by the day received; left out where the order is fixed. */
  sort?: { by: ReceivedSort; set: (by: ReceivedSort) => void };
  /** How a day is written; as in the rest of the app when left out. */
  day?: (day: string) => string;
  /** How long it has stood there: for our own people. */
  age?: (s: AgentQueueShipment) => { tone: "red" | "amber" | "plain"; text: string } | null;
  /** When the agent was last reminded of it: for our own people. */
  reminded?: (s: AgentQueueShipment) => string | null;
  /** What is done about what the agent measured: for our own people. */
  measuredAction?: (s: AgentQueueShipment) => ReactNode;
  /** On a phone, the large button of one shipment. */
  phoneActions?: (s: AgentQueueShipment) => ReactNode;
}

const SORT_WORDS: Record<ReceivedSort, string> = { "": "", oldest: " ↑", newest: " ↓" };
const ARIA_SORT = { "": "none", oldest: "ascending", newest: "descending" } as const;

/** How many cards a phone shows before "Show more". */
const CARDS = 30;

// The shipments confirmed to a handling agent and where each stands: the agent's own list in the portal, and the same one on our service's page. On a phone a card each.
export function QueueTable({ shipments, ticks, job, box, serviceName, sort, day = formatDate, age, reminded, measuredAction, phoneActions }: QueueTableProps) {
  const narrow = useNarrowWindow();
  const [cards, setCards] = useState(CARDS);
  const able = ticks ? tickedAll(shipments.filter(ticks.can).map((s) => s.id)) : [];
  const full = !!ticks && ticksFull(ticks.ticked.length);
  const all = able.length > 0 && (full || able.every((id) => ticks!.ticked.includes(id)));
  const tickAll = ticks && <Checkbox aria-label={`Tick all${ticks.of ?? ""}`} checked={all} indeterminate={!all && ticks.ticked.length > 0} disabled={able.length === 0} onChange={(e) => ticks.set(e.target.checked ? able : [])} />;
  const tickOf = (s: AgentQueueShipment) =>
    ticks && (
      <Checkbox
        aria-label={`Tick ${s.jobNumber}${ticks.of ?? ""}`}
        checked={ticks.ticked.includes(s.id)}
        disabled={!ticks.can(s) || (full && !ticks.ticked.includes(s.id))}
        onChange={(e) => ticks.set(e.target.checked ? [...ticks.ticked, s.id] : ticks.ticked.filter((id) => id !== s.id))}
      />
    );
  const marks = (s: AgentQueueShipment) => (
    <>
      <Pill tone={QUEUE_STATUS_TONE[s.status]}>{QUEUE_STATUS_LABEL[s.status]}</Pill>
      {s.adr.map((a) => (
        <Pill key={a} tone="amber">
          {a}
        </Pill>
      ))}
      {s.dangerous && s.adr.length === 0 && <Pill tone="amber">Dangerous goods</Pill>}
      {s.plan?.notStackable && <Pill tone="slate">Not stackable</Pill>}
      {s.plan?.outOfGauge && <Pill tone="slate">Out of gauge</Pill>}
    </>
  );
  // What is said of it: our note, why it waits, why it was left behind, that we reminded the agent.
  const notes = (s: AgentQueueShipment) => {
    const chased = reminded?.(s);
    return [...queueNotes(s, (at) => day(businessDayOf(at))), ...(chased ? [{ key: "reminded", tone: "plain", text: chased }] : [])].map((n) => (
      <span key={n.key} className={`block text-[12px] [overflow-wrap:anywhere] ${n.tone === "amber" ? "text-amber-700" : "text-slate-600"}`}>
        {n.text}
      </span>
    ));
  };
  // What the agent plans the pick-up and the box by, folded: most of it is read once.
  const plan = (s: AgentQueueShipment) => {
    const lines = planLines(s.plan, day);
    return lines.length === 0 ? null : (
      <details className="text-[12px] text-slate-600">
        <summary aria-label={`Pick-up and cargo details of ${s.jobNumber}`} className="cursor-pointer text-slate-700 max-md:py-2">
          Pick-up and cargo details
        </summary>
        <dl className="m-0 mt-1 flex flex-col gap-0.5">
          {lines.map((l) => (
            <div key={l.label} className="[overflow-wrap:anywhere]">
              <dt className="inline font-medium text-slate-700">{l.label}: </dt>
              <dd className="m-0 inline">{l.text}</dd>
            </div>
          ))}
        </dl>
      </details>
    );
  };
  const aged = (s: AgentQueueShipment) => {
    const said = age?.(s);
    return !said ? null : said.tone === "plain" ? <span className="text-[11px] text-slate-500">{said.text}</span> : <Pill tone={said.tone}>{said.text}</Pill>;
  };
  if (narrow)
    return (
      <>
        {(ticks || sort) && (
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2 text-[13px] text-slate-700">
            {tickAll ? <span className="flex items-center gap-3">{tickAll} Tick all{able.length > cards && ` ${able.length}`}</span> : <span />}
            {sort && <Button onClick={() => sort.set(NEXT_SORT[sort.by])}>{sort.by === "oldest" ? "Received: oldest first" : sort.by === "newest" ? "Received: newest first" : "Sort by received"}</Button>}
          </div>
        )}
        <PhoneCards>
          {shipments.slice(0, cards).map((s) => (
            <PhoneCard
              key={s.id}
              tick={tickOf(s)}
              picked={!!ticks?.ticked.includes(s.id)}
              title={<span className={REF}>{job(s)}</span>}
              marks={marks(s)}
              lines={[
                aged(s),
                ...notes(s),
                measuredAction?.(s),
                [s.houseBolNumber && `HBL ${s.houseBolNumber}`, s.reference && `Ref. ${s.reference}`, serviceName?.(s.serviceId)].filter(Boolean).join(" · "),
                [s.shipper, s.consignee].filter(Boolean).join(" → "),
                [s.colli > 0 && `${s.colli.toLocaleString("en-US")} colli`, s.weightKg > 0 && `${tableKg(s.weightKg)} kg`, s.volumeCbm > 0 && `${tableCbm(s.volumeCbm)} cbm`].filter(Boolean).join(" · "),
                s.receivedOn && `Received ${day(s.receivedOn)}`,
                s.sailing && <>Box: {box(s.sailing, s)}</>,
                plan(s),
              ]}
              actions={phoneActions?.(s)}
            />
          ))}
        </PhoneCards>
        {shipments.length > cards && (
          <div className="px-4 py-3">
            <Button size="large" block onClick={() => setCards(cards + CARDS)}>
              Show {Math.min(CARDS, shipments.length - cards)} more of {shipments.length - cards}
            </Button>
          </div>
        )}
      </>
    );
  return (
    <div className="relative max-h-[560px] overflow-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {ticks && <th className={`${TH} w-10 !pl-4`}>{tickAll}</th>}
            <th className={`${TH} ${ticks ? "" : "!pl-4"}`}>Shipment</th>
            <th className={TH}>Shipper</th>
            <th className={TH}>Consignee</th>
            <th className={`${TH} !text-right`}>Colli</th>
            <th className={`${TH} !text-right`}>Weight (kg)</th>
            <th className={`${TH} !text-right`}>Volume (cbm)</th>
            <th className={TH} aria-sort={sort && ARIA_SORT[sort.by]}>
              {sort ? (
                <button type="button" title="Sort by the day received" className={`${LINK_PLAIN} cursor-pointer border-0 bg-transparent p-0 font-bold uppercase tracking-wide`} onClick={() => sort.set(NEXT_SORT[sort.by])}>
                  Received{SORT_WORDS[sort.by] || " ↕"}
                </button>
              ) : (
                "Received"
              )}
            </th>
            <th className={TH}>Status</th>
            <th className={`${TH} !pr-4`}>Box</th>
          </tr>
        </thead>
        <tbody>
          {shipments.map((s) => (
            <tr key={s.id} className={ticks?.ticked.includes(s.id) ? "bg-indigo-50/60" : ""}>
              {ticks && <td className={`${TD} !pl-4`}>{tickOf(s)}</td>}
              <td className={`${TD} ${ticks ? "" : "!pl-4"}`}>
                <span className={`${REF} font-semibold`}>{job(s)}</span>
                {s.houseBolNumber && <span className="block text-[11px] text-slate-500">HBL {s.houseBolNumber}</span>}
                {s.reference && <span className="block text-[11px] text-slate-500">Ref. {s.reference}</span>}
                {s.cargoDescription && <span className="block max-w-[240px] truncate text-[11px] text-slate-500">{s.cargoDescription}</span>}
                {serviceName && <span className="block text-[11px] text-slate-500">{serviceName(s.serviceId)}</span>}
              </td>
              <td className={TD}>{s.shipper || EMPTY_CELL}</td>
              <td className={TD}>{s.consignee || EMPTY_CELL}</td>
              {/* A figure that is missing is a dash, never a 0. */}
              <td className={`${TD} text-right tabular-nums`}>{s.colli > 0 ? s.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
              <td className={`${TD} text-right tabular-nums`}>{s.weightKg > 0 ? tableKg(s.weightKg) : EMPTY_CELL}</td>
              <td className={`${TD} text-right tabular-nums`}>{s.volumeCbm > 0 ? tableCbm(s.volumeCbm) : EMPTY_CELL}</td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>{s.receivedOn ? day(s.receivedOn) : EMPTY_CELL}</td>
              <td className={TD}>
                <span className="flex flex-wrap items-center gap-1">
                  {marks(s)}
                  {aged(s)}
                </span>
                <div className="max-w-[280px]">
                  {notes(s)}
                  {measuredAction?.(s)}
                  {plan(s)}
                </div>
              </td>
              <td className={`${TD} !pr-4`}>{s.sailing ? box(s.sailing, s) : EMPTY_CELL}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
