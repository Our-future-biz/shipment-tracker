"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Pill } from "@/components/Pill";
import { useServiceAgentFiles } from "@/hooks/useAgentFiles";
import { useCoLoadingService, useServiceAgentCharges } from "@/hooks/useCoLoadingServices";
import { useTabTitle } from "@/hooks/useTabTitle";
import { useUsers } from "@/hooks/useUsers";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { BTN, CARD, HINT, LINK, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { transitWords } from "../_lib/sailings";
import { serviceTabLabel, serviceTabOf, serviceTabsFor, type ServiceTab, type SettingsSection } from "../_lib/servicePage";
import { canManageServices, closedLine, closedServiceWords, coordinatorNames, tileLine } from "../_lib/services";
import { AgentChangesCard } from "./AgentChangesCard";
import { AgentQueueCard } from "./AgentQueueCard";
import { CancelledSailings } from "./CancelledSailings";
import { ChangeHistory } from "./ChangeHistory";
import { CoLoadingSailings } from "./CoLoadingSailings";
import { CoLoadingServiceShipments } from "./CoLoadingServiceShipments";
import { RefreshFailed } from "./ReadFailed";
import { ScheduleModal } from "./ScheduleModal";
import { ServiceAgentTab } from "./ServiceAgentTab";
import { ServiceFillersCard } from "./ServiceFillersCard";
import { ServiceMonthsCard } from "./ServiceMonthsCard";
import { ServiceSettingsModal } from "./ServiceSettingsModal";
import { ServiceTrendCard } from "./ServiceTrendCard";
import { WaitingShipments } from "./WaitingShipments";

// A Co-Loading service's own page, opened from its tile, in four tabs (Council Outlay 19, K10): Work - its sailings, the
// cargo not on one yet and what the agent asks about it; Agent - who it is, its charges and its files; Shipments - the
// Shipments grid with the jobs of its Service Name; Figures - how it does. Each tab reads its own when it is opened.
// Managers and higher change the service, and close or reopen it, in Settings. A closed one is hidden from users and takes
// nothing new, but still opens from a link, saying it is closed: it stays in the app.
export function CoLoadingServicePage() {
  const { serviceId } = useParams<{ serviceId: string }>();
  const { service, isLoading, notFound, isError, refreshFailed, error, refetch } = useCoLoadingService(serviceId);
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const { users, loaded: usersRead } = useUsers();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  useTabTitle(service?.name, "Co-Loading");

  const agentId = service?.handlingAgentId ?? null;
  // What waits on the Agent tab is counted on its name, so it is not missed from Work.
  const { charges, loaded: chargesRead } = useServiceAgentCharges(agentId ? serviceId : "");
  const { waiting: files, loaded: filesRead } = useServiceAgentFiles(agentId ? serviceId : "");
  const tab = serviceTabOf(searchParams.get("tab"), agentId !== null);
  const openTab = (key: ServiceTab) => {
    const params = new URLSearchParams(searchParams.toString());
    if (key === "work") params.delete("tab");
    else params.set("tab", key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="bg-slate-50 min-h-full px-4 py-6 md:px-8">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-2 min-w-0">
        <Link href="/co-loading" className={`${LINK} text-[13px] w-fit`}>
          ← Co-Loading
        </Link>
        {isLoading ? (
          <p className={`${HINT} m-0`}>Loading the service…</p>
        ) : isError ? (
          // "Not found" only when the server says so; any other failure in its own words, to try again.
          <p className={`${HINT} m-0 flex flex-wrap items-center gap-2`} role="alert">
            Could not load the service - {apiErrorMessage(error)}.
            <button type="button" onClick={() => void refetch()} className={BTN}>
              Try again
            </button>
          </p>
        ) : notFound || !service ? (
          <p className={`${HINT} m-0`}>This service was not found.</p>
        ) : (
          <>
            {refreshFailed && <RefreshFailed boxed what="service" onRetry={refetch} />}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {/* A long unbroken word wraps, here and in the note, instead of widening the page. */}
                <h1 className={`${PAGE_TITLE} min-w-0 [overflow-wrap:anywhere]`}>{service.name}</h1>
                {service.closedAt && <Pill tone="slate">Closed</Pill>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* The next sailings to send a customer: dates only (Owl Council 2, S11). Not on a closed service: nothing new can be put in it. */}
                {!service.closedAt && (
                  <button type="button" onClick={() => setScheduleOpen(true)} className={BTN}>
                    Schedule to send
                  </button>
                )}
                {isManager && (
                  <button type="button" onClick={() => setSettings("service")} className={BTN}>
                    Settings
                  </button>
                )}
              </div>
            </div>
            <p className={`${PAGE_SUBTITLE} m-0`}>{tileLine(service)}</p>
            {service.note && <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>{service.note}</p>}
            {service.deliverTo && <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>Cargo is delivered to: {service.deliverTo.replace(/\n+/g, ", ")}</p>}
            {(service.transitDays !== null || service.inlandWeightKg !== null) && (
              <p className={`${PAGE_SUBTITLE} m-0`}>
                {[
                  service.transitDays !== null && `Transit: ${transitWords(service)}.`,
                  service.inlandWeightKg !== null && `Inland weight: a box carries at most ${service.inlandWeightKg.toLocaleString("en-US")} kg between the port and the hub.`,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
            )}
            <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>
              Coordinators: {!service.coordinatorIds?.length ? "none named, so the managers hear of it" : usersRead ? coordinatorNames(service.coordinatorIds, users) : "…"}.
            </p>
            <ScheduleModal open={scheduleOpen && !service.closedAt} onClose={() => setScheduleOpen(false)} service={service} />
            {isManager && <ServiceSettingsModal section={settings} onClose={() => setSettings(null)} service={service} />}
            {service.closedAt && (
              <div role="status" className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-[13px] text-slate-700">
                <span className="font-semibold">{closedLine(service, formatDate)}.</span> {closedServiceWords(isManager)}
              </div>
            )}

            <nav aria-label="Service sections" className="mt-2 flex gap-0 overflow-x-auto border-b border-slate-200">
              {serviceTabsFor(agentId !== null).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-current={tab === t.key ? "page" : undefined}
                  onClick={() => openTab(t.key)}
                  className={`-mb-px cursor-pointer whitespace-nowrap border-0 border-b-2 bg-transparent px-3.5 py-2.5 text-[13px] transition-colors ${
                    tab === t.key ? "border-indigo-600 font-semibold text-indigo-600" : "border-transparent font-medium text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {serviceTabLabel(t, t.key === "agent" ? charges.length + files.length : 0)}
                </button>
              ))}
            </nav>

            <div className="mt-3 flex flex-col gap-5">
              {tab === "work" && (
                <>
                  <CoLoadingSailings serviceId={service.id} closed={!!service.closedAt} frequency={service.frequency} />
                  <CancelledSailings serviceId={service.id} />
                  {service.serviceName && <WaitingShipments serviceId={service.id} serviceName={service.serviceName} serviceMode={service.mode} serviceDirection={service.direction} closed={!!service.closedAt} />}
                  <AgentQueueCard service={service} />
                  {agentId && <AgentChangesCard serviceId={service.id} />}
                  <div className={`${CARD} px-4 py-3`}>
                    <ChangeHistory serviceId={service.id} />
                  </div>
                </>
              )}
              {tab === "agent" && agentId && <ServiceAgentTab service={service} agentId={agentId} isManager={isManager} waiting={chargesRead && filesRead ? charges.length + files.length : null} onChangeAgent={() => setSettings("agent")} />}
              {tab === "shipments" &&
                (service.serviceName ? (
                  <CoLoadingServiceShipments serviceName={service.serviceName} serviceMode={service.mode} serviceDirection={service.direction} closed={!!service.closedAt} />
                ) : (
                  <p className={`${HINT} m-0`}>This service has no Service Name, so it has no shipments to show.</p>
                ))}
              {tab === "figures" && (
                <>
                  {/* How the service's last sailings did, and month by month (Owl Council 2, M4): managers only, as all of its money. */}
                  {isManager && <ServiceTrendCard serviceId={service.id} />}
                  {isManager && <ServiceMonthsCard serviceId={service.id} />}
                  <ServiceFillersCard serviceId={service.id} serviceName={service.name} />
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
