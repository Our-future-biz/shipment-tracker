"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "antd";
import { DownloadOutlined, PlusOutlined } from "@ant-design/icons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { CountChip, PillTabs, SectionCard } from "@/components/SectionCard";
import { useAgentChanges, useAgentQueue, useAgentQueueActions, useAgentSailings, type AgentAskedCargo, type AgentBoxProposal, type AgentQueueShipment, type ChangeOf } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { businessToday, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LINK, REF } from "@/styles/ui";
import { answersShown, bookingMatches, byReceived, fileName, queueCsv, receivedNoBox, shipmentMatches, toReceive, type HomeService, type HomeView, type ReceivedSort } from "../../_lib/agentHome";
import { agentSailingHref, notAllWords } from "../../_lib/agentPortal";
import { askedAsBooking, countsOf, QUEUE_STATUS_LABEL, shipmentsWords, statusCounts, tickedAll, ticksFull, TICKS_FULL_WORDS } from "../../_lib/agentQueue";
import { containersWords } from "../../_lib/boxUtilization";
import { sailingTitle } from "../../_lib/sailings";
import { PhoneBar } from "../../_components/PhoneCards";
import { QueueTable } from "../../_components/QueueTable";
import { RefreshFailed } from "../../_components/ReadFailed";
import { cancelledOf } from "../../_lib/agentChange";
import { AgentBookingModal } from "./AgentBookingModal";
import { BookingRows } from "./BookingRows";
import { HoldModal } from "./HoldModal";
import { PickBoxModal } from "./PickBoxModal";
import { ProposeBoxModal } from "./ProposeBoxModal";
import { ReceivedModal } from "./ReceivedModal";

const ASKED = { asked: { tone: "amber", text: "Waiting for our answer" }, confirmed: { tone: "green", text: "Accepted" }, refused: { tone: "red", text: "Refused" } } as const;

function Asked({ asked, cancelled, actions }: { asked: AgentAskedCargo[]; /** The confirmed ones whose cancellation we accepted. */ cancelled: ReadonlySet<string>; actions?: { change: (a: AgentAskedCargo) => void; withdraw: (a: AgentAskedCargo) => void; ask?: (of: ChangeOf) => void } }) {
  const size = useNarrowWindow() ? "large" : "small";
  return (
    <BookingRows
      title={actions ? "Your bookings" : "The agent's bookings"}
      rows={asked}
      statusTitle="Our answer"
      status={(a) => (cancelled.has(a.id) ? <Pill tone="slate">Cancelled</Pill> : <Pill tone={ASKED[a.status].tone}>{ASKED[a.status].text}</Pill>)}
      note={(a) => a.reason}
      actions={(a) =>
        actions && a.status === "asked" ? (
          <>
            <Button size={size} onClick={() => actions.change(a)}>
              Change
            </Button>
            <Button size={size} danger onClick={() => actions.withdraw(a)}>
              Withdraw
            </Button>
          </>
        ) : actions?.ask && a.status === "confirmed" && !cancelled.has(a.id) ? (
          <Button size={size} aria-label={`Ask for a change of ${a.jobNumber || a.shipper}`} onClick={() => actions.ask?.({ source: "cargo", sourceId: a.id })}>
            Ask for a change
          </Button>
        ) : null
      }
      footer={<p className={`${HINT} m-0 px-4 py-3`}>What we answered stays here for 30 days. An accepted one is among the shipments, with our job number.</p>}
    />
  );
}

function Proposals({ proposals, withdraw }: { proposals: AgentBoxProposal[]; withdraw?: (p: AgentBoxProposal) => void }) {
  const size = useNarrowWindow() ? "large" : "small";
  if (proposals.length === 0) return null;
  return (
    <SectionCard title="Proposed boxes" bodyClassName="p-0" extra={<CountChip count={proposals.length} />}>
      <ul className="m-0 list-none p-0">
        {proposals.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            <span className={`${REF} font-semibold`}>{sailingTitle(p)}</span>
            <span>
              {p.pol} → {p.pod} · {containersWords(p)}
              {p.cutoffDate && ` · cut-off ${formatDayWords(p.cutoffDate)}`}
              {p.departureDate && ` · departure ${formatDayWords(p.departureDate)}`}
            </span>
            <Pill tone={p.status === "refused" ? "red" : "amber"}>{p.status === "refused" ? "Refused" : "Waiting for our answer"}</Pill>
            {p.reason && <span className="[overflow-wrap:anywhere]">{p.reason}</span>}
            {withdraw && p.status === "waiting" && (
              <Button size={size} danger className="ml-auto" onClick={() => withdraw(p)}>
                Withdraw
              </Button>
            )}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

interface AgentQueueProps {
  /** Whose queue our own people look at; they change nothing in it. */
  agent?: string;
  service: HomeService;
  /** The count pressed on top; null for the whole queue. */
  view: HomeView | null;
  search: string;
  /** Asks to change a booking we confirmed; left out for our own people. */
  onAsk?: (of: ChangeOf) => void;
}

/** Received, and in no box: a tab beside those of the statuses. */
const RECEIVED_NO_BOX = "received_no_box";

// The queue of a handling agent who runs the consolidation of an import service: the shipments we confirmed, with where
// each stands, to tick and put in a box - and what the agent asked us for.
export function AgentQueue({ agent, service, view, search, onAsk }: AgentQueueProps) {
  const { queue, isLoading, isError, error, refreshFailed, refetch } = useAgentQueue(agent);
  const cancelled = cancelledOf(useAgentChanges(agent).changes);
  const { sailings } = useAgentSailings(agent);
  const actions = useAgentQueueActions();
  const message = useMessages();
  const narrow = useNarrowWindow();
  const [status, setStatus] = useState<string>("all");
  const [sort, setSort] = useState<ReceivedSort>("");
  const [ticked, setTicked] = useState<string[]>([]);
  // The one shipment whose own button was pressed; null while the dialogs are for the ticked ones.
  const [one, setOne] = useState<AgentQueueShipment | null>(null);
  const [open, setOpen] = useState<"box" | "received" | "hold" | "book" | "propose" | null>(null);
  const [changed, setChanged] = useState<AgentAskedCargo | null>(null);
  const [leaving, setLeaving] = useState<{ asked: AgentAskedCargo } | { box: AgentBoxProposal } | null>(null);
  const isAgent = !agent;
  const mine = <T extends { serviceId: string }>(list: readonly T[]) => list.filter((x) => x.serviceId === service.id);
  const own = mine(queue?.shipments ?? []);
  const found = own.filter((s) => shipmentMatches(s, search));
  const inView = (s: AgentQueueShipment) => (view === "receive" ? toReceive(s) : view === "box" ? s.status === "waiting_box" : status === "all" || (status === RECEIVED_NO_BOX ? receivedNoBox(s) : s.status === status));
  const shown = byReceived(found.filter(inView), sort);
  // Ticks stay through a search, so that shipments looked up one after another are done together; a shipment that left the list loses its own.
  const chosen = own.filter((s) => inView(s) && ticked.includes(s.id));
  useEffect(() => setTicked([]), [status, view]);

  if (isLoading) return <p className={`${HINT} m-0`}>Loading your shipments…</p>;
  if (!queue) return <LoadFailed what="the shipments" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />;

  // While searching, what was found is counted: the server's counts are of all of them.
  const counts = search ? statusCounts(found) : countsOf(queue, service.id);
  const total = counts.reduce((n, c) => n + c.count, 0);
  const noBox = found.filter(receivedNoBox).length;
  // What a cut list leaves out is known for the statuses only.
  const inTab = view === "receive" || status === RECEIVED_NO_BOX ? shown.length : view === "box" ? (counts.find((c) => c.status === "waiting_box")?.count ?? 0) : status === "all" ? total : (counts.find((c) => c.status === status)?.count ?? 0);
  const coming = sailings?.coming ?? [];
  const boxable = chosen.length > 0 && chosen.every((s) => s.status === "waiting_box");
  const forModal = one ? [one] : chosen;
  const start = (what: "box" | "received" | "hold", s: AgentQueueShipment | null) => {
    setOne(s);
    setOpen(what);
  };
  // "Tick all" is for what is listed: what was ticked before a search stays.
  const tick = (ids: string[]) => setTicked(ids.length === 0 ? [] : tickedAll([...new Set([...chosen.filter((s) => !shown.includes(s)).map((s) => s.id), ...ids])]));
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
  // A change is asked of one booking at a time, and only of one the agent made: what we confirmed ourselves is ours.
  const single = chosen.length === 1 && chosen[0]!.bookingId ? chosen[0]!.bookingId : null;
  // Why a button below is grey, in words: a phone shows no hint over it.
  const tickWords = [
    chosen.length === 0 ? "Tick shipments to mark them received or put them in a box." : `${shipmentsWords(chosen.length)} ticked.`,
    ticksFull(chosen.length) && TICKS_FULL_WORDS,
    chosen.length > 0 && !boxable && "Only what waits for a box can be put in one or on hold. Move or take out what is in a box on the box's own page.",
    onAsk && !single && chosen.some((s) => s.bookingId) && "To ask for a change, tick one of your own bookings only.",
  ]
    .filter(Boolean)
    .join(" ");
  const buttons = (
    <>
      {onAsk && chosen.some((s) => s.bookingId) && (
        <Button size={narrow ? "large" : "middle"} disabled={!single} onClick={() => single && onAsk({ source: "cargo", sourceId: single })}>
          Ask for a change
        </Button>
      )}
      <Button size={narrow ? "large" : "middle"} disabled={chosen.length === 0} onClick={() => start("received", null)}>
        Mark received
      </Button>
      <Button size={narrow ? "large" : "middle"} disabled={!boxable} onClick={() => start("hold", null)}>
        On hold
      </Button>
      <Button size={narrow ? "large" : "middle"} type="primary" disabled={!boxable} onClick={() => start("box", null)}>
        Put in a box
      </Button>
    </>
  );
  const title = view === "receive" ? "To receive" : view === "box" ? "To put in a box" : isAgent ? "Your shipments" : "The agent's shipments";

  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="list of shipments" onRetry={refetch} />}
      {isAgent && view === null && (
        <div className="flex flex-wrap gap-2 max-md:[&>*]:flex-1">
          <Button
            size={narrow ? "large" : "middle"}
            icon={<PlusOutlined />}
            onClick={() => {
              setChanged(null);
              setOpen("book");
            }}
          >
            Book cargo
          </Button>
          <Button size={narrow ? "large" : "middle"} icon={<PlusOutlined />} onClick={() => setOpen("propose")}>
            Propose a box
          </Button>
        </div>
      )}
      {view !== "waiting" && view !== "refused" && (
        <SectionCard title={title} bodyClassName="p-0" extra={inTab > 0 ? <CountChip count={view ? inTab : total} /> : undefined}>
          {total === 0 ? (
            <p className={`${EMPTY_STATE} m-0 px-4`}>{search ? "No shipment matches." : "No shipment is confirmed yet. We confirm them to you, or you ask for cargo with Book cargo."}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">
                {view === null && (
                  <PillTabs
                    tabs={[
                      { key: "all", label: `All ${total}` },
                      ...counts.map((c) => ({ key: c.status as string, label: `${QUEUE_STATUS_LABEL[c.status]} ${c.count}` })),
                      ...(noBox > 0 || status === RECEIVED_NO_BOX ? [{ key: RECEIVED_NO_BOX, label: `Received, not in a box ${noBox}` }] : []),
                    ]}
                    active={status}
                    onChange={setStatus}
                  />
                )}
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {!narrow && isAgent && <span className={HINT}>{tickWords}</span>}
                  <Button icon={<DownloadOutlined />} disabled={shown.length === 0} onClick={() => downloadCsv(fileName("shipments", service.name, businessToday()), queueCsv(shown))}>
                    CSV
                  </Button>
                  {!narrow && isAgent && buttons}
                </span>
              </div>
              {shown.length === 0 ? (
                <p className={`${EMPTY_STATE} m-0`}>{search ? "No shipment matches here." : inTab > 0 ? "None of these is listed: your list is full." : "No shipment stands there now."}</p>
              ) : (
                <QueueTable
                  shipments={shown}
                  ticks={isAgent ? { ticked: chosen.map((s) => s.id), set: tick, can: (s) => s.status !== "sailed" && s.status !== "cancelled" } : undefined}
                  sort={{ by: sort, set: setSort }}
                  day={formatDayWords}
                  job={(s) => s.jobNumber || "(no number yet)"}
                  box={(sailing) => (
                    <Link href={agentSailingHref(sailing.id, agent)} className={`${LINK} ${REF}`}>
                      {sailing.name}
                    </Link>
                  )}
                  phoneActions={
                    isAgent
                      ? (s) =>
                          toReceive(s) ? (
                            <Button size="large" aria-label={`Received ${s.jobNumber}`} onClick={() => start("received", s)}>
                              Received
                            </Button>
                          ) : receivedNoBox(s) ? (
                            <Button size="large" aria-label={`Put ${s.jobNumber} in a box`} onClick={() => start("box", s)}>
                              Put in a box
                            </Button>
                          ) : null
                      : undefined
                  }
                />
              )}
              {!search && inTab > shown.length && <p className={`${HINT} m-0 px-4 py-3`}>{notAllWords(shown.length, inTab, "shipments")} What has sailed is left out first.</p>}
              {search && queue.more && <p className={`${HINT} m-0 px-4 py-3`}>Your list is full: older shipments that have sailed are not searched.</p>}
            </>
          )}
        </SectionCard>
      )}
      {(view === null || view === "waiting" || view === "refused") && (
        <>
          <Asked
            cancelled={cancelled}
            asked={answersShown(mine(queue.asked), view).filter((a) => bookingMatches(a, search))}
            actions={
              isAgent
                ? {
                    change: (a) => {
                      setChanged(a);
                      setOpen("book");
                    },
                    withdraw: (a) => setLeaving({ asked: a }),
                    ask: onAsk,
                  }
                : undefined
            }
          />
          <Proposals proposals={answersShown(mine(queue.proposals), view)} withdraw={isAgent ? (p) => setLeaving({ box: p }) : undefined} />
        </>
      )}
      {narrow && isAgent && chosen.length > 0 && <PhoneBar words={tickWords}>{buttons}</PhoneBar>}
      {isAgent && (
        <>
          <PickBoxModal open={open === "box"} onClose={() => setOpen(null)} onDone={() => setTicked([])} shipments={forModal} serviceId={service.id} sailings={coming} from={null} />
          <ReceivedModal open={open === "received"} onClose={() => setOpen(null)} onDone={() => setTicked([])} shipments={forModal} />
          <HoldModal open={open === "hold"} onClose={() => setOpen(null)} onDone={() => setTicked([])} shipments={forModal} />
          <AgentBookingModal open={open === "book"} onClose={() => setOpen(null)} on={null} service={service} booking={changed && askedAsBooking(changed)} />
          <ProposeBoxModal open={open === "propose"} onClose={() => setOpen(null)} service={service} sailings={coming} />
          <ConfirmModal
            open={leaving !== null}
            onClose={() => setLeaving(null)}
            onConfirm={() => void withdraw()}
            loading={actions.withdraw.isPending || actions.withdrawBox.isPending}
            danger
            title={leaving && "box" in leaving ? "Withdraw this box?" : "Withdraw this booking?"}
            description="It is no longer offered to us. You can send it again."
            confirmLabel="Withdraw"
          />
        </>
      )}
    </div>
  );
}
