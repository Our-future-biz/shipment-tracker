"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input, Select } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { useAgentChanges, useAgentQueue, useAgentSailings, type ChangeOf } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday } from "@/lib/date";
import { EMPTY_STATE, HINT, KPI_VALUE } from "@/styles/ui";
import { answersShown, bookingMatches, homeCounts, homeServices, matches, serviceShown, type HomeView } from "../../_lib/agentHome";
import { homeHelp, noAgentSailings } from "../../_lib/agentPortal";
import { agentRunsBoxes, routeWords } from "../../_lib/agentQueue";
import { RefreshFailed } from "../../_components/ReadFailed";
import { AgentBookings } from "./AgentBookings";
import { AgentChanges } from "./AgentChanges";
import { AgentFilesCard } from "./AgentFilesCard";
import { AgentMoneyCard } from "./AgentMoneyCard";
import { AgentNews } from "./AgentNews";
import { AgentQueue } from "./AgentQueue";
import { AgentSailings } from "./AgentSailings";
import { AgentWords } from "./AgentWords";
import { AskChangeModal } from "./AskChangeModal";

// The portal's home, one service at a time (Council Outlay 18, H1-H8): what there is to do on it, counted on top - a count pressed shows only
// what it stands for - then the queue where the agent fills the boxes, its bookings and the service's sailings. The service is kept in the address.
export function AgentHome({ agent }: { agent?: string }) {
  const queueRead = useAgentQueue(agent);
  const sailingsRead = useAgentSailings(agent);
  const { queue } = queueRead;
  const { sailings } = sailingsRead;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [view, setView] = useState<HomeView | null>(null);
  const [search, setSearch] = useState("");
  const isAgent = !agent;
  const changesRead = useAgentChanges(agent);
  const [asking, setAsking] = useState<ChangeOf | null>(null);

  if (queueRead.isLoading || sailingsRead.isLoading) return <p className={`${HINT} m-0`}>Loading your sailings…</p>;
  const services = homeServices(sailings, queue);
  const service = serviceShown(services, searchParams.get("service"));
  if (!service)
    return sailings ? (
      <p className={`${EMPTY_STATE} m-0`}>{noAgentSailings(sailings.services, isAgent)}</p>
    ) : (
      <LoadFailed what="the sailings" error={sailingsRead.isError ? apiErrorMessage(sailingsRead.error) : ""} onRetry={() => void Promise.all([sailingsRead.refetch(), queueRead.refetch()])} />
    );

  const today = businessToday();
  const fills = agentRunsBoxes(service);
  const pick = (id: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("service", id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    setView(null);
  };
  const bookings = (sailings?.bookings ?? []).filter((b) => b.serviceId === service.id);
  const bookingsShown = answersShown(bookings, view).filter((b) => bookingMatches(b, search));
  const changes = answersShown(changesRead.changes.filter((c) => c.serviceId === service.id), view).filter((c) => matches(search, [c.jobNumber, c.note]));
  const shows = (...views: HomeView[]) => view === null || views.includes(view);
  // On an import service the agent asks with no sailing picked: what it asked is in the queue's own list.
  const noBookings = fills ? undefined : search ? "No booking matches." : view === "waiting" ? "No booking waits for our answer." : view === "refused" ? "No booking was refused in the last 30 days." : "No booking waits or was answered in the last 30 days.";
  // The keys below start each card afresh with its service, and never match: two alike beside each other are drawn double.
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {services.length > 1 ? (
          <Select aria-label="Service" className="min-w-[260px] max-md:w-full" value={service.id} onChange={pick} options={services.map((s) => ({ value: s.id, label: s.name }))} />
        ) : (
          <span className="text-[14px] font-semibold text-slate-900">{service.name}</span>
        )}
        <span className={HINT}>{routeWords(service)}</span>
        <Input.Search
          aria-label="Search shipments and bookings"
          className="ml-auto !w-[320px] max-md:!w-full"
          allowClear
          placeholder="Job, HBL, shipper or reference"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {isAgent && <p className="m-0 basis-full text-[13px] text-slate-700">{homeHelp(service)}</p>}
      </div>
      <AgentNews agent={agent} />
      {sailingsRead.refreshFailed && <RefreshFailed boxed what="list of sailings" onRetry={sailingsRead.refetch} />}
      <div className="grid grid-cols-2 gap-3 md:auto-cols-fr md:grid-flow-col md:grid-cols-none">
        {homeCounts(service, queue, sailings, today, changesRead.changes).map((c) => {
          const on = view === c.key;
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={on}
              disabled={c.count === 0 && !on}
              onClick={() => setView(on ? null : c.key)}
              className={`rounded-xl border px-4 py-2.5 text-left transition-colors enabled:cursor-pointer ${on ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white enabled:hover:border-slate-300 enabled:hover:bg-slate-50"}`}
            >
              <span className={`block ${KPI_VALUE} ${c.count === 0 ? "!text-slate-400" : c.key === "refused" ? "!text-red-600" : ""}`}>
                {c.count.toLocaleString("en-US")}
                {c.atLeast && "+"}
              </span>
              <span className="block text-[12px] text-slate-700">{c.label}</span>
            </button>
          );
        })}
      </div>
      {fills && shows("receive", "box", "waiting", "refused") && <AgentQueue key={`queue-${service.id}`} agent={agent} service={service} view={view} search={search} onAsk={isAgent ? setAsking : undefined} />}
      {shows("waiting", "refused") && changesRead.refreshFailed && <RefreshFailed boxed what="list of changes" onRetry={changesRead.refetch} />}
      {shows("waiting", "refused") && <AgentChanges changes={changes} isAgent={isAgent} />}
      {shows("waiting", "refused") && sailings && <AgentBookings bookings={bookingsShown} more={!!sailings.moreBookings} agent={agent} onSailings={fills} empty={noBookings} onAsk={isAgent ? setAsking : undefined} />}
      {shows("closing") && <AgentSailings key={`sailings-${service.id}`} agent={agent} service={service} closing={view === "closing"} />}
      {view === null && <AgentMoneyCard agent={agent} serviceId={service.id} search={search} />}
      {view === null && (
        <AgentFilesCard
          agent={agent}
          places={fills ? (queue?.shipments ?? []).filter((s) => s.serviceId === service.id).map((s) => ({ id: s.id, label: [s.jobNumber || "(no number yet)", s.shipper].filter(Boolean).join(" · ") })) : []}
          belongs={(f) => f.serviceId === service.id && matches(search, [f.jobNumber, f.fileName, f.sailing?.name ?? ""])}
          severalBoxes
        />
      )}
      {view === null && <AgentWords />}
      {isAgent && <AskChangeModal of={asking} onClose={() => setAsking(null)} />}
    </div>
  );
}
