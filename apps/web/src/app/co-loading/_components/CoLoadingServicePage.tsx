"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { App } from "antd";
import { LockSimpleIcon, LockSimpleOpenIcon } from "@phosphor-icons/react";
import { AgentCompanyName } from "@/components/AgentCompanySelect";
import { Pill } from "@/components/Pill";
import { useAgentBookingsWaiting, useAgentWork, useCoLoadingAgentManifest, useCoLoadingSailings, useCoLoadingService, useCoLoadingServiceClosing, useCoLoadingServiceEdit } from "@/hooks/useCoLoadingServices";
import { useTabTitle } from "@/hooks/useTabTitle";
import { useUsers } from "@/hooks/useUsers";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, CARD, HINT, LINK, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { closingWarning } from "../_lib/attention";
import { askedOf } from "../_lib/agentQueue";
import { agentEnd, canManageServices, closedLine, closedServiceWords, coordinatorNames, tileLine } from "../_lib/services";
import { AgentAccountsLine } from "./AgentAccountsLine";
import { AgentChangesCard } from "./AgentChangesCard";
import { AgentChargesCard } from "./AgentChargesCard";
import { AgentPapersCard } from "./AgentPapersCard";
import { AgentQueueCard } from "./AgentQueueCard";
import { CoordinatorsModal } from "./CoordinatorsModal";
import { HandlingAgentModal } from "./HandlingAgentModal";
import { InlandWeightModal } from "./InlandWeightModal";
import { NewServiceModal } from "./NewServiceModal";
import { TransitDaysModal } from "./TransitDaysModal";
import { ScheduleModal } from "./ScheduleModal";
import { transitWords } from "../_lib/sailings";
import { RefreshFailed } from "./ReadFailed";
import { ServiceMoneyModal } from "./ServiceMoneyModal";
import { ServiceTrendCard } from "./ServiceTrendCard";
import { ServiceMonthsCard } from "./ServiceMonthsCard";
import { ServiceFillersCard } from "./ServiceFillersCard";
import { CoLoadingSailings } from "./CoLoadingSailings";
import { ChangeHistory } from "./ChangeHistory";
import { CoLoadingServiceShipments } from "./CoLoadingServiceShipments";
import { WaitingShipments } from "./WaitingShipments";

// A Co-Loading service's own page, opened from its tile: its heading, its sailings (with
// "Create new sailing"), then the Shipments grid with the jobs of its Service Name (CoLoadingServiceShipments). Managers and higher close the service
// here (its tile is hidden from users and nothing new is put in it: the grid is read-only) and reopen
// it. A closed one still opens from a link, saying it is closed: it stays in the app.
export function CoLoadingServicePage() {
  const { serviceId } = useParams<{ serviceId: string }>();
  const { service, isLoading, notFound, isError, refreshFailed, error, refetch } = useCoLoadingService(serviceId);
  const { sailings, isLoading: sailingsLoading, isError: sailingsFailed } = useCoLoadingSailings(serviceId);
  const { close, reopen } = useCoLoadingServiceClosing();
  const manifest = useCoLoadingAgentManifest(serviceId);
  const waiting = useAgentBookingsWaiting();
  const { waiting: agentWork } = useAgentWork();
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const [inlandOpen, setInlandOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [coordinatorsOpen, setCoordinatorsOpen] = useState(false);
  const { users, loaded: usersRead } = useUsers();
  const [transitOpen, setTransitOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [moneyOpen, setMoneyOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const edit = useCoLoadingServiceEdit();
  useTabTitle(service?.name, "Co-Loading");
  const { modal } = App.useApp();
  const message = useMessages();

  const onClose = () => {
    if (!service) return;
    // The work under way that closing hides: said, not refused - only bookings of the agent that wait are, by the server.
    const warning =
      sailingsLoading || sailingsFailed
        ? 'Its sailings are not read, so check them first: while the service is closed, those still to come or on the water disappear from "Sailings to come" for everyone, managers too.'
        : closingWarning(
            sailings,
            service.direction,
            waiting.reduce((sum, s) => sum + (s.serviceId === service.id ? s.waiting : 0), 0) + askedOf(agentWork, service.id),
          );
    modal.confirm({
      title: `Close "${service.name}"?`,
      content: (
        <div className="flex flex-col gap-2">
          <p className="m-0">Users will no longer see its tile, and nothing new can be put in it until it is reopened. It stays in the app, and managers can reopen it here at any time.</p>
          {warning && <p className="m-0 text-amber-700">{warning}</p>}
        </div>
      ),
      okText: "Close service",
      okButtonProps: { danger: true },
      cancelText: "Keep it open",
      onOk: async () => {
        try {
          await close.mutateAsync(service.id);
          message.success(`Service "${service.name}" closed`);
        } catch (err) {
          message.error(apiErrorMessage(err));
        }
      },
    });
  };

  const setManifest = async (on: boolean) => {
    try {
      await manifest.mutateAsync({ on, expected: service?.agentManifest });
      message.success(on ? "The agent sees the whole box once it is closed for cargo" : "The agent sees other cargo as figures only");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  const onReopen = async () => {
    if (!service) return;
    try {
      await reopen.mutateAsync(service.id);
      message.success(`Service "${service.name}" reopened`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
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
              {/* Managers and admins change what the service is called and runs (its lane once it has no sailings). */}
              {isManager && (
                <button type="button" onClick={() => setEditOpen(true)} className={BTN}>
                  Edit service
                </button>
              )}
              {/* Managers' money settings: default box costs for new sailings, and the minimum earning per W/M. */}
              {isManager && (
                <button type="button" onClick={() => setMoneyOpen(true)} className={BTN}>
                  Money settings
                </button>
              )}
              {isManager && !service.closedAt && (
                <button type="button" onClick={() => setInlandOpen(true)} className={BTN}>
                  Inland weight
                </button>
              )}
              {isManager && !service.closedAt && (
                <button type="button" onClick={() => setTransitOpen(true)} className={BTN}>
                  Transit days
                </button>
              )}
              {isManager && !service.closedAt && (
                <button type="button" onClick={() => setAgentOpen(true)} className={BTN}>
                  Handling agent
                </button>
              )}
              {isManager && !service.closedAt && service.handlingAgentId !== null && (
                <button type="button" onClick={() => setCoordinatorsOpen(true)} className={BTN}>
                  Coordinators
                </button>
              )}
              {isManager &&
                (service.closedAt ? (
                  <button type="button" onClick={onReopen} disabled={reopen.isPending} className={BTN}>
                    <LockSimpleOpenIcon size={16} aria-hidden />
                    Reopen service
                  </button>
                ) : (
                  <button type="button" onClick={onClose} disabled={close.isPending} className={BTN}>
                    <LockSimpleIcon size={16} aria-hidden />
                    Close service
                  </button>
                ))}
              </div>
            </div>
            <p className={`${PAGE_SUBTITLE} m-0`}>{tileLine(service)}</p>
            {service.note && <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>{service.note}</p>}
            {service.inlandWeightKg !== null && (
              <p className={`${PAGE_SUBTITLE} m-0`}>
                Inland weight: a box carries at most {service.inlandWeightKg.toLocaleString("en-US")} kg between the port and the hub.
              </p>
            )}
            {service.transitDays !== null && <p className={`${PAGE_SUBTITLE} m-0`}>Transit: {transitWords(service)}.</p>}
            {service.handlingAgentId !== null && (
              <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>
                Handling agent at the {agentEnd(service.direction)}: <AgentCompanyName customerId={service.handlingAgentId} /> · <AgentAccountsLine customerId={service.handlingAgentId} />
              </p>
            )}
            {service.handlingAgentId !== null && (
              <p className={`${PAGE_SUBTITLE} m-0 [overflow-wrap:anywhere]`}>
                Told of the agent: {!service.coordinatorIds?.length ? "the managers, as no coordinator is named" : usersRead ? coordinatorNames(service.coordinatorIds, users) : "…"}.
              </p>
            )}
            {service.handlingAgentId !== null && service.direction === "export" && service.agentManifest !== undefined && (
              <p className={`${PAGE_SUBTITLE} m-0 flex flex-wrap items-center gap-2`}>
                {service.agentManifest ? "Once a box is closed for cargo, the agent sees every shipment in it: HBL, shipper, consignee and cargo." : "The agent sees other cargo in a box as figures only."}
                {isManager && !service.closedAt && (
                  <button type="button" onClick={() => void setManifest(!service.agentManifest)} disabled={manifest.isPending} className={`${LINK} text-[13px]`}>
                    {service.agentManifest ? "Show figures only" : "Show the whole box"}
                  </button>
                )}
              </p>
            )}
            <CoordinatorsModal open={coordinatorsOpen} onClose={() => setCoordinatorsOpen(false)} service={service} />
            <HandlingAgentModal open={agentOpen} onClose={() => setAgentOpen(false)} service={service} />
            <InlandWeightModal open={inlandOpen} onClose={() => setInlandOpen(false)} service={service} />
            <TransitDaysModal open={transitOpen} onClose={() => setTransitOpen(false)} service={service} />
            <ScheduleModal open={scheduleOpen && !service.closedAt} onClose={() => setScheduleOpen(false)} service={service} />
            {isManager && (
              <NewServiceModal
                open={editOpen}
                onClose={() => setEditOpen(false)}
                service={service}
                saving={edit.isPending}
                onCreate={async (input, shown) => {
                  const { service: saved } = await edit.mutateAsync({ id: service.id, ...input, expected: shown });
                  message.success(`Service "${saved.name}" saved`);
                  return saved;
                }}
              />
            )}
            {isManager && <ServiceMoneyModal open={moneyOpen} onClose={() => setMoneyOpen(false)} service={service} />}
            {service.closedAt && (
              <div role="status" className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-[13px] text-slate-700">
                <span className="font-semibold">{closedLine(service, formatDate)}.</span> {closedServiceWords(isManager)}
              </div>
            )}
            <div className="mt-4 flex flex-col gap-5">
              <CoLoadingSailings serviceId={service.id} closed={!!service.closedAt} frequency={service.frequency} />
              {service.handlingAgentId && <AgentChangesCard serviceId={service.id} />}
              {service.handlingAgentId && <AgentChargesCard serviceId={service.id} />}
              {service.handlingAgentId && <AgentPapersCard serviceId={service.id} />}
              <AgentQueueCard service={service} />
              {/* How the service's last sailings did: managers only, as all of its money. */}
              {isManager && <ServiceTrendCard serviceId={service.id} />}
              {/* The service month by month (Owl Council 2, M4): managers only, as its money. */}
              {isManager && <ServiceMonthsCard serviceId={service.id} />}
              <ServiceFillersCard serviceId={service.id} serviceName={service.name} />
              {service.serviceName && <WaitingShipments serviceId={service.id} serviceName={service.serviceName} serviceMode={service.mode} serviceDirection={service.direction} closed={!!service.closedAt} />}
              {service.serviceName ? (
                <CoLoadingServiceShipments serviceName={service.serviceName} serviceMode={service.mode} serviceDirection={service.direction} closed={!!service.closedAt} />
              ) : (
                <p className={`${HINT} m-0`}>This service has no Service Name, so it has no shipments to show.</p>
              )}
              <div className={`${CARD} px-4 py-3`}>
                <ChangeHistory serviceId={service.id} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
