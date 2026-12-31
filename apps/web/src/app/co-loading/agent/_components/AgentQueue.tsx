"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Select } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { CountChip, PillTabs, SectionCard } from "@/components/SectionCard";
import { useAgentQueue, useAgentQueueActions, useAgentSailings, type AgentAskedCargo, type AgentBoxProposal } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { BOOKING_KIND_LABEL, chargeWords } from "../../_lib/agentBooking";
import { agentSailingHref, notAllWords } from "../../_lib/agentPortal";
import { askedAsBooking, countsOf, QUEUE_STATUS_LABEL, routeWords, ticksFull, TICKS_FULL_WORDS } from "../../_lib/agentQueue";
import { containersWords, tableCbm, tableKg } from "../../_lib/boxUtilization";
import { sailingTitle } from "../../_lib/sailings";
import { QueueTable } from "../../_components/QueueTable";
import { RefreshFailed } from "../../_components/ReadFailed";
import { AgentBookingModal } from "./AgentBookingModal";
import { PickBoxModal } from "./PickBoxModal";
import { ProposeBoxModal } from "./ProposeBoxModal";
import { ReceivedModal } from "./ReceivedModal";

function Asked({ asked, actions }: { asked: AgentAskedCargo[]; actions?: { change: (a: AgentAskedCargo) => void; withdraw: (a: AgentAskedCargo) => void } }) {
  if (asked.length === 0) return null;
  return (
    <SectionCard title="Bookings we have not confirmed" bodyClassName="p-0" extra={<CountChip count={asked.length} />}>
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${TH} !pl-4`}>Booking</th>
              <th className={TH}>Shipper</th>
              <th className={TH}>Consignee</th>
              <th className={`${TH} !text-right`}>Colli</th>
              <th className={`${TH} !text-right`}>Weight (kg)</th>
              <th className={`${TH} !text-right`}>Volume (cbm)</th>
              <th className={TH}>Revenue and collectables</th>
              <th className={`${TH} !pr-4`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {asked.map((a) => (
              <tr key={a.id}>
                <td className={`${TD} !pl-4`}>
                  <span className="font-semibold">{BOOKING_KIND_LABEL[a.kind]}</span>
                  {a.reference && <span className={`block text-[11px] text-slate-500 ${REF}`}>{a.reference}</span>}
                  {a.cargoDescription && <span className="block max-w-[260px] truncate text-[11px] text-slate-500">{a.cargoDescription}</span>}
                </td>
                <td className={TD}>{a.shipper || EMPTY_CELL}</td>
                <td className={TD}>{a.consignee || EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{a.colli.toLocaleString("en-US")}</td>
                <td className={`${TD} text-right tabular-nums`}>{tableKg(a.weightKg)}</td>
                <td className={`${TD} text-right tabular-nums`}>{tableCbm(a.volumeCbm)}</td>
                <td className={`${TD} tabular-nums`}>{a.charges.length === 0 ? EMPTY_CELL : a.charges.map((c, i) => <span key={i} className="block">{chargeWords(c)}</span>)}</td>
                <td className={`${TD} !pr-4`}>
                  <span className="flex flex-wrap items-center gap-1">
                    <Pill tone={a.status === "refused" ? "red" : "amber"}>{a.status === "refused" ? "Refused" : "Waiting for us"}</Pill>
                    {actions && a.status === "asked" && (
                      <span className="ml-auto flex gap-1">
                        <Button size="small" onClick={() => actions.change(a)}>
                          Change
                        </Button>
                        <Button size="small" danger onClick={() => actions.withdraw(a)}>
                          Withdraw
                        </Button>
                      </span>
                    )}
                  </span>
                  {a.reason && <span className="mt-0.5 block max-w-[320px] text-[12px] [overflow-wrap:anywhere]">{a.reason}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function Proposals({ proposals, withdraw }: { proposals: AgentBoxProposal[]; withdraw?: (p: AgentBoxProposal) => void }) {
  if (proposals.length === 0) return null;
  return (
    <SectionCard title="Proposed boxes" bodyClassName="p-0" extra={<CountChip count={proposals.length} />}>
      <ul className="m-0 list-none p-0">
        {proposals.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            <span className={`${REF} font-semibold`}>{sailingTitle(p)}</span>
            <span>
              {p.pol} → {p.pod} · {containersWords(p)}
              {p.cutoffDate && ` · cut-off ${formatDate(p.cutoffDate)}`}
              {p.departureDate && ` · departure ${formatDate(p.departureDate)}`}
            </span>
            <Pill tone={p.status === "refused" ? "red" : "amber"}>{p.status === "refused" ? "Refused" : "Waiting for us"}</Pill>
            {p.reason && <span className="[overflow-wrap:anywhere]">{p.reason}</span>}
            {withdraw && p.status === "waiting" && (
              <Button size="small" danger className="ml-auto" onClick={() => withdraw(p)}>
                Withdraw
              </Button>
            )}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

// The queue of a handling agent who runs the consolidation of import services: the shipments we confirmed, with where
// each stands, to tick and put in a box - and what the agent asked us for. Nothing is shown to an agent of export
// services only. `agent`: whose queue our own people look at; they change nothing in it.
export function AgentQueue({ agent }: { agent?: string }) {
  const { queue, isLoading, isError, error, refreshFailed, refetch } = useAgentQueue(agent);
  const { sailings } = useAgentSailings(agent);
  const actions = useAgentQueueActions();
  const message = useMessages();
  const [picked, setPicked] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("all");
  const [ticked, setTicked] = useState<string[]>([]);
  const [open, setOpen] = useState<"box" | "received" | "book" | "propose" | null>(null);
  const [changed, setChanged] = useState<AgentAskedCargo | null>(null);
  const [leaving, setLeaving] = useState<{ asked: AgentAskedCargo } | { box: AgentBoxProposal } | null>(null);
  const isAgent = !agent;
  const services = queue?.services ?? [];
  const service = services.find((s) => s.id === picked) ?? services[0] ?? null;
  const own = (queue?.shipments ?? []).filter((s) => s.serviceId === service?.id);
  const shown = status === "all" ? own : own.filter((s) => s.status === status);
  const chosen = shown.filter((s) => ticked.includes(s.id));
  // What a tick can do nothing with has none; a shipment that left the list loses its own.
  useEffect(() => setTicked([]), [service?.id, status]);

  if (isLoading) return <p className={`${HINT} m-0`}>Loading your shipments…</p>;
  if (!queue) return <LoadFailed what="the shipments" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />;
  if (!service) return null;

  const counts = countsOf(queue, service.id);
  const total = counts.reduce((n, c) => n + c.count, 0);
  const inTab = status === "all" ? total : (counts.find((c) => c.status === status)?.count ?? 0);
  const coming = sailings?.coming ?? [];
  const boxable = chosen.length > 0 && chosen.every((s) => s.status === "waiting_box");
  const mine = <T extends { serviceId: string }>(list: readonly T[]) => list.filter((x) => x.serviceId === service.id);
  const withdraw = async () => {
    if (!leaving) return;
    try {
      if ("box" in leaving) await actions.withdrawBox.mutateAsync(leaving.box.id);
      else await actions.withdraw.mutateAsync({ id: leaving.asked.id, expected: leaving.asked.updatedAt });
      message.success("Withdrawn");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setLeaving(null);
  };

  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="list of shipments" onRetry={refetch} />}
      <div className="flex flex-wrap items-center gap-2">
        {services.length > 1 ? (
          <Select aria-label="Service" className="min-w-[260px]" value={service.id} onChange={setPicked} options={services.map((s) => ({ value: s.id, label: s.name }))} />
        ) : (
          <span className="text-[14px] font-semibold text-slate-900">{service.name}</span>
        )}
        <span className={HINT}>{routeWords(service)}</span>
        {isAgent && (
          <span className="ml-auto flex flex-wrap gap-2">
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                setChanged(null);
                setOpen("book");
              }}
            >
              Book new cargo
            </Button>
            <Button icon={<PlusOutlined />} onClick={() => setOpen("propose")}>
              Propose a box
            </Button>
          </span>
        )}
      </div>
      <SectionCard title={isAgent ? "Your shipments" : "The agent's shipments"} bodyClassName="p-0" extra={total > 0 ? <CountChip count={total} /> : undefined}>
        {total === 0 ? (
          <p className={`${EMPTY_STATE} m-0`}>No shipment is confirmed yet.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">
              <PillTabs tabs={[{ key: "all", label: `All ${total}` }, ...counts.map((c) => ({ key: c.status as string, label: `${QUEUE_STATUS_LABEL[c.status]} ${c.count}` }))]} active={status} onChange={setStatus} />
              {isAgent && (
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {ticksFull(chosen.length) && <span className={HINT}>{TICKS_FULL_WORDS}</span>}
                  {chosen.length > 0 && !boxable && <span className={HINT}>Move or take out what is in a box on the box&apos;s own page.</span>}
                  <Button disabled={chosen.length === 0} onClick={() => setOpen("received")}>
                    Mark received
                  </Button>
                  <Button type="primary" disabled={!boxable} onClick={() => setOpen("box")}>
                    Put in a box
                  </Button>
                </span>
              )}
            </div>
            {shown.length === 0 ? (
              <p className={`${EMPTY_STATE} m-0`}>{inTab > 0 ? "None of these is listed: your list is full." : "No shipment stands there now."}</p>
            ) : (
              <QueueTable
                shipments={shown}
                ticks={isAgent ? { ticked: chosen.map((s) => s.id), set: setTicked, can: (s) => s.status !== "sailed" && s.status !== "cancelled" } : undefined}
                job={(s) => s.jobNumber || "(no number yet)"}
                box={(sailing) => (
                  <Link href={agentSailingHref(sailing.id, agent)} className={`${LINK} ${REF}`}>
                    {sailing.name}
                  </Link>
                )}
              />
            )}
            {inTab > shown.length && <p className={`${HINT} m-0 px-4 py-3`}>{notAllWords(shown.length, inTab, "shipments")} What has sailed is left out first.</p>}
          </>
        )}
      </SectionCard>
      <Asked
        asked={mine(queue.asked)}
        actions={
          isAgent
            ? {
                change: (a) => {
                  setChanged(a);
                  setOpen("book");
                },
                withdraw: (a) => setLeaving({ asked: a }),
              }
            : undefined
        }
      />
      <Proposals proposals={mine(queue.proposals)} withdraw={isAgent ? (p) => setLeaving({ box: p }) : undefined} />
      {isAgent && (
        <>
          <PickBoxModal open={open === "box"} onClose={() => setOpen(null)} onDone={() => setTicked([])} shipments={chosen} serviceId={service.id} sailings={coming} from={null} />
          <ReceivedModal open={open === "received"} onClose={() => setOpen(null)} onDone={() => setTicked([])} shipments={chosen} />
          <AgentBookingModal open={open === "book"} onClose={() => setOpen(null)} on={null} service={service} booking={changed && askedAsBooking(changed)} />
          <ProposeBoxModal open={open === "propose"} onClose={() => setOpen(null)} service={service} sailings={coming} />
          <ConfirmModal
            open={leaving !== null}
            onClose={() => setLeaving(null)}
            onConfirm={() => void withdraw()}
            loading={actions.withdraw.isPending || actions.withdrawBox.isPending}
            danger
            title={leaving && "box" in leaving ? "Withdraw this box?" : "Withdraw this booking?"}
            description="It is no longer offered to us to confirm. You can send it again."
            confirmLabel="Withdraw"
          />
        </>
      )}
    </div>
  );
}
