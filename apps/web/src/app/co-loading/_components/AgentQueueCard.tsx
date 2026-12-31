"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "antd";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useServiceAgentActions, useServiceAgentQueue, type AgentAskedCargo, type AgentBoxProposal, type AgentQueueShipment, type CoLoadingService } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, businessToday, formatDate } from "@/lib/date";
import { statusLabel } from "@/lib/shipmentStatus";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { BOOKING_KIND_LABEL, chargeWords, goodsWords, statedWords } from "../_lib/agentBooking";
import { agentAge, agentRunsBoxes, countsOf, shipmentsWords, ticksFull, TICKS_FULL_WORDS, waitsWords } from "../_lib/agentQueue";
import { remindedOf, waitsFor } from "../_lib/agentReminder";
import { containersWords, tableCbm, tableKg } from "../_lib/boxUtilization";
import { LINK_AT_ONCE_MAX, sailingTitle } from "../_lib/sailings";
import { notAllWords } from "../_lib/agentPortal";
import { canManageServices } from "../_lib/services";
import { MANAGER_ACCEPTS_ROUTED } from "../_lib/agentBooking";
import { useAuth } from "@/lib/auth/AuthContext";
import { AcceptAskedModal } from "./AcceptAskedModal";
import { AcceptSeveralModal, type ToAccept } from "./AcceptSeveralModal";
import { AgentNoteModal } from "./AgentNoteModal";
import { ApproveBoxModal } from "./ApproveBoxModal";
import { QueueTable } from "./QueueTable";
import { RemindAgentModal } from "./RemindAgentModal";
import { RefreshFailed } from "./ReadFailed";
import { RefuseModal, type ToRefuse } from "./RefuseModal";
import { REQUEST_LIST, RequestTick, RequestTools, useRequestList } from "./RequestTools";

const REQUEST_ROW = "flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700";

const jobLink = (s: { id: string; jobNumber: string }) => (
  <Link href={`/shipments/${s.id}`} className={`${LINK} ${REF} font-semibold`}>
    {s.jobNumber || "(no number yet)"}
  </Link>
);

// Our side of the queue of an import service's handling agent, who fills the boxes: the shipments to confirm to it, its
// bookings and proposed boxes to answer, and where the confirmed cargo stands. Not shown on export services.
export function AgentQueueCard({ service }: { service: CoLoadingService }) {
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const on = agentRunsBoxes(service) && service.handlingAgentId !== null;
  const { queue, isError, error, refreshFailed, refetch } = useServiceAgentQueue(service.id, on);
  const actions = useServiceAgentActions(service.id);
  const message = useMessages();
  // What was refused is the agent's to read; here only what waits for an answer.
  const asked = useRequestList(
    (queue?.asked ?? []).filter((a) => a.status === "asked"),
    (a) => [a.shipper, a.consignee, a.reference, a.cargoDescription, a.askedByName, BOOKING_KIND_LABEL[a.kind]],
  );
  const toConfirm = useRequestList(queue?.toConfirm ?? [], (s) => [s.jobNumber, s.customer, s.shipper, s.consignee, s.status && statusLabel(s.status)]);
  const [back, setBack] = useState<string[]>([]);
  const [refusing, setRefusing] = useState<{ of: "booking" | "box"; items: ToRefuse[] } | null>(null);
  const [accepting, setAccepting] = useState<AgentAskedCargo | null>(null);
  const [approving, setApproving] = useState<AgentBoxProposal | null>(null);
  const [several, setSeveral] = useState<ToAccept[] | null>(null);
  const [noting, setNoting] = useState<"confirm" | "note" | null>(null);
  const [reminding, setReminding] = useState<AgentQueueShipment[] | null>(null);
  if (!on) return null;
  if (!queue)
    return isError ? (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The handling agent&apos;s shipments could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    ) : null;

  const closed = !!service.closedAt;
  const { shipments, proposals } = queue;
  const boxes = proposals.filter((p) => p.status === "waiting");
  const total = countsOf(queue, service.id).reduce((n, c) => n + c.count, 0);
  const picked = toConfirm.ticked;
  const withAgent = shipments.filter((s) => s.status !== "sailed" && s.status !== "cancelled" && back.includes(s.id));
  // Our note is on what we confirmed; what is in a box is not taken back but off its sailing.
  const noted = withAgent.length > 0 && withAgent.every((s) => s.confirmedAt !== null);
  const returnable = withAgent.length > 0 && withAgent.every((s) => s.status === "waiting_box");
  // Of the ticked ones, or of all when none is ticked, what waits for the agent to do something. An older API takes no reminder.
  const today = businessToday();
  const chased = queue.emailOn === undefined ? [] : (withAgent.length > 0 ? withAgent : shipments).filter((s) => waitsFor(s, today) !== null).slice(0, LINK_AT_ONCE_MAX);
  const mayConfirm = (a: AgentAskedCargo) => isManager || a.kind !== "routed";
  const askedPicked = asked.ticked.filter(mayConfirm);
  const waits = (since: string) => waitsWords(businessDayOf(since), today);
  const age = (since: string) => <span className={`block text-[12px] ${waits(since).late ? "font-semibold text-red-600" : "text-slate-500"}`}>waits {waits(since).text}</span>;
  const bookingWords = (a: AgentAskedCargo) => ({ id: a.id, words: [`${a.shipper} → ${a.consignee}`, `${a.colli.toLocaleString("en-US")} colli`, `${tableKg(a.weightKg)} kg`].join(" · "), waits: waits(a.createdAt).text });
  const refuseBookings = (of: readonly AgentAskedCargo[]) => setRefusing({ of: "booking", items: of.map((a) => ({ ...bookingWords(a), refuse: (reason) => actions.refuseOne({ id: a.id, expected: a.updatedAt, reason }) })) });
  const refuseBox = (p: AgentBoxProposal) => setRefusing({ of: "box", items: [{ id: p.id, words: [sailingTitle(p), `${p.pol} → ${p.pod}`, containersWords(p)].join(" · "), waits: waits(p.createdAt).text, refuse: (reason) => actions.refuseBox(p.id, reason) }] });

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      message.success(done);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const acceptMeasured = async (shipmentId: string, expected: string) => {
    try {
      const { over } = await actions.acceptMeasured.mutateAsync({ shipmentId, expected });
      if (over) message.warning("Accepted. The box is over its limit now");
      else message.success("Accepted: the box counts what was measured");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const answers = (yes: () => void, no: () => void, of: string, mayYes = true) => (
    <span className="ml-auto flex gap-2">
      <Button size="small" type="primary" disabled={closed || !mayYes} aria-label={`Accept ${of}`} onClick={yes}>
        Accept
      </Button>
      <Button size="small" aria-label={`Refuse ${of}`} onClick={no}>
        Refuse
      </Button>
    </span>
  );

  return (
    <>
      {refreshFailed && <RefreshFailed boxed what="handling agent's shipments" onRetry={refetch} />}
      {(asked.rows.length > 0 || boxes.length > 0) && (
        <SectionCard title="The agent asks" bodyClassName="p-0" extra={<CountChip count={asked.rows.length + boxes.length} />}>
          {boxes.length > 0 && (
            <ul className={REQUEST_LIST}>
              {boxes.map((p) => (
                <li key={p.id} className={REQUEST_ROW}>
                  <Pill tone="indigo">New box</Pill>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className={`${REF} font-semibold`}>{sailingTitle(p)}</span>
                    <span className="block text-[12px] text-slate-500">
                      {[`${p.pol} → ${p.pod}`, `hub ${p.hub}`, containersWords(p), p.cutoffDate && `cut-off ${formatDate(p.cutoffDate)}`, p.departureDate && `departure ${formatDate(p.departureDate)}`, p.note, p.proposedByName && `by ${p.proposedByName}`].filter(Boolean).join(" · ")}
                    </span>
                    {age(p.createdAt)}
                  </span>
                  {answers(() => setApproving(p), () => refuseBox(p), `the box ${sailingTitle(p)}`)}
                </li>
              ))}
            </ul>
          )}
          <RequestTools list={asked} what="bookings">
            <Button type="primary" disabled={closed || askedPicked.length === 0} onClick={() => setSeveral(askedPicked.map((a) => ({ ...bookingWords(a), expected: a.updatedAt })))}>
              Accept {askedPicked.length > 0 && askedPicked.length}
            </Button>
            <Button disabled={asked.ticked.length === 0} onClick={() => refuseBookings(asked.ticked)}>
              Refuse {asked.ticked.length > 0 && asked.ticked.length}
            </Button>
          </RequestTools>
          {!isManager && asked.rows.some((a) => a.kind === "routed") && <p className={`${HINT} m-0 border-b border-slate-100 px-4 py-2.5`}>{MANAGER_ACCEPTS_ROUTED}</p>}
          <ul className={REQUEST_LIST}>
            {asked.shown.map((a) => (
              <li key={a.id} className={REQUEST_ROW}>
                <RequestTick list={asked} row={a} label={`Tick the booking of ${a.shipper}`} />
                <Pill tone="amber">{BOOKING_KIND_LABEL[a.kind]} booking</Pill>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">
                    {a.shipper} → {a.consignee}
                  </span>
                  <span className="block text-[12px] text-slate-500">
                    {[`${a.colli.toLocaleString("en-US")} colli`, `${tableKg(a.weightKg)} kg`, `${tableCbm(a.volumeCbm)} cbm`, a.cargoDescription, a.reference && `ref. ${a.reference}`, goodsWords(a), statedWords(a), ...a.charges.map(chargeWords), a.askedByName && `by ${a.askedByName}`].filter(Boolean).join(" · ")}
                  </span>
                  {age(a.createdAt)}
                </span>
                {answers(() => setAccepting(a), () => refuseBookings([a]), `the booking of ${a.shipper}`, mayConfirm(a))}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      {toConfirm.rows.length > 0 && (
        <SectionCard title="To confirm to the agent" bodyClassName="p-0" extra={<CountChip count={toConfirm.rows.length} />}>
          <p className={`${HINT} m-0 border-b border-slate-100 px-4 py-2.5`}>Shipments of this service that name the agent and are in no box. Confirmed, they are in the agent&apos;s list to put in a box.</p>
          <RequestTools list={toConfirm} what="shipments" one>
            <Button
              type="primary"
              disabled={closed || picked.length === 0}
              loading={actions.confirm.isPending}
              onClick={() => setNoting("confirm")}
            >
              Confirm {picked.length > 0 ? `${picked.length} ` : ""}to agent
            </Button>
          </RequestTools>
          <div className={REQUEST_LIST}>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} w-10 !pl-4`} aria-label="Tick" />
                  <th className={TH}>Shipment</th>
                  <th className={TH}>Customer</th>
                  <th className={TH}>Shipper</th>
                  <th className={TH}>Consignee</th>
                  <th className={TH}>Status</th>
                  <th className={`${TH} !text-right`}>Colli</th>
                  <th className={`${TH} !text-right`}>Weight (kg)</th>
                  <th className={`${TH} !pr-4 !text-right`}>Volume (cbm)</th>
                </tr>
              </thead>
              <tbody>
                {toConfirm.shown.map((s) => (
                  <tr key={s.id} className={picked.includes(s) ? "bg-indigo-50/60" : ""}>
                    <td className={`${TD} !pl-4`}>
                      <RequestTick list={toConfirm} row={s} one label={`Tick ${s.jobNumber} to confirm`} />
                    </td>
                    <td className={TD}>{jobLink(s)}</td>
                    <td className={TD}>{s.customer || EMPTY_CELL}</td>
                    <td className={TD}>{s.shipper || EMPTY_CELL}</td>
                    <td className={TD}>{s.consignee || EMPTY_CELL}</td>
                    <td className={TD}>{s.status ? statusLabel(s.status) : EMPTY_CELL}</td>
                    <td className={`${TD} text-right tabular-nums`}>{s.colli > 0 ? s.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
                    <td className={`${TD} text-right tabular-nums`}>{s.weightKg > 0 ? tableKg(s.weightKg) : EMPTY_CELL}</td>
                    <td className={`${TD} !pr-4 text-right tabular-nums`}>{s.volumeCbm > 0 ? tableCbm(s.volumeCbm) : EMPTY_CELL}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {queue.moreToConfirm && <p className={`${HINT} m-0 px-4 py-3`}>Only the newest are listed: the rest shows once these are confirmed.</p>}
        </SectionCard>
      )}
      <SectionCard title="With the agent" bodyClassName="p-0" extra={total > 0 ? <CountChip count={total} /> : undefined}>
        {shipments.length === 0 ? (
          <p className={`${HINT} m-0 px-4 py-3`}>No shipment is confirmed to the agent.</p>
        ) : (
          <>
            {shipments.some((s) => s.status !== "sailed" && s.status !== "cancelled") && (
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">
                <span className={HINT}>The agent puts these in the boxes. One that waits for a box can be taken back.{ticksFull(withAgent.length) && ` ${TICKS_FULL_WORDS}`}</span>
                {queue.emailOn !== undefined && (
                  <Button className="ml-auto" disabled={closed || chased.length === 0} title={chased.length === 0 ? "None of these waits for the agent to do something." : undefined} onClick={() => setReminding(chased)}>
                    Remind the agent{chased.length > 0 ? ` (${chased.length})` : ""}
                  </Button>
                )}
                <Button className={queue.emailOn === undefined ? "ml-auto" : ""} disabled={closed || !noted} title={withAgent.length > 0 && !noted ? "One of these was never confirmed to the agent: it holds no note." : undefined} onClick={() => setNoting("note")}>
                  Note to the agent
                </Button>
                <Button
                  disabled={!returnable}
                  loading={actions.takeBack.isPending}
                  onClick={() =>
                    void run(async () => {
                      await actions.takeBack.mutateAsync(withAgent.map((s) => s.id));
                      setBack([]);
                    }, "Taken back from the agent")
                  }
                >
                  Take back
                </Button>
              </div>
            )}
            <QueueTable
              shipments={shipments}
              ticks={{ ticked: withAgent.map((s) => s.id), set: setBack, can: (s) => s.status !== "sailed" && s.status !== "cancelled", of: " with the agent" }}
              job={jobLink}
              age={(s) => agentAge(s, businessDayOf(s.confirmedAt), today)}
              reminded={(s) => remindedOf(s.id, queue.reminders ?? [], (at) => formatDate(businessDayOf(at)))}
              measuredAction={(s) =>
                s.measured?.toAccept ? (
                  <Button size="small" className="my-1" aria-label={`Accept what was measured of ${s.jobNumber}`} title="The shipment counts in its box by what was measured. Its Cargo Details and prices stay as they are." loading={actions.acceptMeasured.isPending && actions.acceptMeasured.variables?.shipmentId === s.id} disabled={actions.acceptMeasured.isPending} onClick={() => void acceptMeasured(s.id, s.measured!.at)}>
                    Accept for the box
                  </Button>
                ) : null
              }
              box={(sailing) => (
                <Link href={`/co-loading/${service.id}/sailings/${sailing.id}?tab=box`} className={`${LINK} ${REF}`}>
                  {sailing.name}
                </Link>
              )}
            />
            {total > shipments.length && <p className={`${HINT} m-0 px-4 py-3`}>{notAllWords(shipments.length, total, "shipments")} What has sailed is left out first.</p>}
          </>
        )}
      </SectionCard>
      <AgentNoteModal
        doing={noting}
        onClose={() => setNoting(null)}
        shipments={noting === "note" ? withAgent : picked}
        saving={actions.confirm.isPending || actions.note.isPending}
        onSave={async (note) => {
          if (noting === "note") {
            await actions.note.mutateAsync({ shipmentIds: withAgent.map((s) => s.id), note });
            setBack([]);
            message.success(note ? "Note saved" : "Note taken off");
          } else {
            await actions.confirm.mutateAsync({ shipmentIds: picked.map((s) => s.id), note });
            toConfirm.clear();
            message.success(`${shipmentsWords(picked.length)} confirmed to the agent`);
          }
        }}
      />
      <RemindAgentModal
        service={service}
        shipments={reminding}
        emailOn={!!queue.emailOn}
        saving={actions.remind.isPending}
        onClose={() => setReminding(null)}
        onRemind={async (input) => {
          const { emailed } = await actions.remind.mutateAsync(input);
          setBack([]);
          message.success(emailed ? "Reminder sent" : "Reminder recorded");
        }}
      />
      <AcceptAskedModal asked={accepting} coordinatorIds={service.coordinatorIds ?? []} accept={actions.accept} onClose={() => setAccepting(null)} />
      <AcceptSeveralModal
        items={several}
        coordinatorIds={service.coordinatorIds ?? []}
        accept={(a, personInCharge) => actions.acceptOne({ id: a.id, expected: a.expected, ...(personInCharge ? { personInCharge } : {}) })}
        refresh={actions.refresh}
        onClose={() => setSeveral(null)}
      />
      <ApproveBoxModal box={approving} approve={actions.approveBox} onClose={() => setApproving(null)} />
      <RefuseModal items={refusing?.items ?? null} of={refusing?.of ?? "booking"} what={refusing?.of === "box" ? ["box", "boxes"] : ["booking", "bookings"]} refresh={actions.refresh} onClose={() => setRefusing(null)} />
    </>
  );
}
