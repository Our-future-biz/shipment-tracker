"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Checkbox, Input } from "antd";
import { ConfirmModal } from "@/components/ConfirmModal";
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
import { agentAge, agentRunsBoxes, countsOf, shipmentsWords, tickedAll, ticksFull, TICKS_FULL_WORDS } from "../_lib/agentQueue";
import { remindedOf, waitsFor } from "../_lib/agentReminder";
import { containersWords, tableCbm, tableKg } from "../_lib/boxUtilization";
import { LINK_AT_ONCE_MAX, sailingTitle } from "../_lib/sailings";
import { notAllWords } from "../_lib/agentPortal";
import { canManageServices } from "../_lib/services";
import { MANAGER_ACCEPTS_ROUTED } from "../_lib/agentBooking";
import { useAuth } from "@/lib/auth/AuthContext";
import { AgentNoteModal } from "./AgentNoteModal";
import { QueueTable } from "./QueueTable";
import { RemindAgentModal } from "./RemindAgentModal";
import { RefreshFailed } from "./ReadFailed";

type Answer = { asked: AgentAskedCargo; yes: boolean } | { box: AgentBoxProposal; yes: boolean };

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
  const [ticked, setTicked] = useState<string[]>([]);
  const [back, setBack] = useState<string[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [noting, setNoting] = useState<"confirm" | "note" | null>(null);
  const [reminding, setReminding] = useState<AgentQueueShipment[] | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setReason("");
    setProblem(null);
  }, [answer]);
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
  const { toConfirm, shipments, proposals } = queue;
  // What was refused is the agent's to read; here only what waits for an answer.
  const asked = queue.asked.filter((a) => a.status === "asked");
  const boxes = proposals.filter((p) => p.status === "waiting");
  const total = countsOf(queue, service.id).reduce((n, c) => n + c.count, 0);
  const picked = toConfirm.filter((s) => ticked.includes(s.id));
  const withAgent = shipments.filter((s) => s.status !== "sailed" && s.status !== "cancelled" && back.includes(s.id));
  // Our note is on what we confirmed; what is in a box is not taken back but off its sailing.
  const noted = withAgent.length > 0 && withAgent.every((s) => s.confirmedAt !== null);
  const returnable = withAgent.length > 0 && withAgent.every((s) => s.status === "waiting_box");
  // Of the ticked ones, or of all when none is ticked, what waits for the agent to do something. An older API takes no reminder.
  const today = businessToday();
  const chased = queue.emailOn === undefined ? [] : (withAgent.length > 0 ? withAgent : shipments).filter((s) => waitsFor(s, today) !== null).slice(0, LINK_AT_ONCE_MAX);
  const full = ticksFull(picked.length);
  const all = toConfirm.length > 0 && (full || picked.length === toConfirm.length);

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
  const send = async () => {
    if (!answer) return;
    const why = reason.trim();
    if (!answer.yes && !why) return setProblem("Say why it is refused: the agent sees it.");
    try {
      if ("box" in answer) {
        if (answer.yes) await actions.approveBox.mutateAsync(answer.box.id);
        else await actions.refuseBox.mutateAsync({ id: answer.box.id, reason: why });
        message.success(answer.yes ? `Sailing ${sailingTitle(answer.box)} created` : "Box refused");
      } else if (answer.yes) {
        const { jobNumber } = await actions.accept.mutateAsync({ id: answer.asked.id, expected: answer.asked.updatedAt });
        message.success(`Confirmed as ${jobNumber}`);
      } else {
        await actions.refuse.mutateAsync({ id: answer.asked.id, expected: answer.asked.updatedAt, reason: why });
        message.success("Booking refused");
      }
      setAnswer(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  const answers = (yes: () => void, no: () => void, of: string, yesLabel: string, mayYes = true) => (
    <span className="ml-auto flex gap-2">
      <Button size="small" type="primary" disabled={closed || !mayYes} aria-label={`${yesLabel} ${of}`} onClick={yes}>
        {yesLabel}
      </Button>
      <Button size="small" aria-label={`Refuse ${of}`} onClick={no}>
        Refuse
      </Button>
    </span>
  );

  return (
    <>
      {refreshFailed && <RefreshFailed boxed what="handling agent's shipments" onRetry={refetch} />}
      {(asked.length > 0 || boxes.length > 0) && (
        <SectionCard title="The agent asks" bodyClassName="p-0" extra={<CountChip count={asked.length + boxes.length} />}>
          <ul className="m-0 list-none p-0">
            {asked.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
                <Pill tone="amber">{BOOKING_KIND_LABEL[a.kind]} booking</Pill>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">
                    {a.shipper} → {a.consignee}
                  </span>
                  <span className="block text-[12px] text-slate-500">
                    {[`${a.colli.toLocaleString("en-US")} colli`, `${tableKg(a.weightKg)} kg`, `${tableCbm(a.volumeCbm)} cbm`, a.cargoDescription, a.reference && `ref. ${a.reference}`, goodsWords(a), statedWords(a), ...a.charges.map(chargeWords), a.askedByName && `by ${a.askedByName}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {answers(() => setAnswer({ asked: a, yes: true }), () => setAnswer({ asked: a, yes: false }), `the booking of ${a.shipper}`, "Confirm", isManager || a.kind !== "routed")}
              </li>
            ))}
            {!isManager && asked.some((a) => a.kind === "routed") && <li className={`${HINT} border-b border-slate-100 px-4 py-2.5`}>{MANAGER_ACCEPTS_ROUTED}</li>}
            {boxes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
                <Pill tone="indigo">New box</Pill>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className={`${REF} font-semibold`}>{sailingTitle(p)}</span>
                  <span className="block text-[12px] text-slate-500">
                    {[`${p.pol} → ${p.pod}`, `hub ${p.hub}`, containersWords(p), p.cutoffDate && `cut-off ${formatDate(p.cutoffDate)}`, p.departureDate && `departure ${formatDate(p.departureDate)}`, p.note, p.proposedByName && `by ${p.proposedByName}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {answers(() => setAnswer({ box: p, yes: true }), () => setAnswer({ box: p, yes: false }), `the box ${sailingTitle(p)}`, "Approve")}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      {toConfirm.length > 0 && (
        <SectionCard title="To confirm to the agent" bodyClassName="p-0" extra={<CountChip count={toConfirm.length} />}>
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">
            <span className={HINT}>Shipments of this service that name the agent and are in no box. Confirmed, they are in the agent&apos;s list to put in a box.{full && ` ${TICKS_FULL_WORDS}`}</span>
            <Button
              type="primary"
              className="ml-auto"
              disabled={closed || picked.length === 0}
              loading={actions.confirm.isPending}
              onClick={() => setNoting("confirm")}
            >
              Confirm {picked.length > 0 ? `${picked.length} ` : ""}to agent
            </Button>
          </div>
          <div className="relative max-h-[560px] overflow-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} w-10 !pl-4`}>
                    <Checkbox aria-label="Tick all to confirm" checked={all} indeterminate={!all && picked.length > 0} disabled={closed} onChange={(e) => setTicked(e.target.checked ? tickedAll(toConfirm.map((s) => s.id)) : [])} />
                  </th>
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
                {toConfirm.map((s) => (
                  <tr key={s.id} className={ticked.includes(s.id) ? "bg-indigo-50/60" : ""}>
                    <td className={`${TD} !pl-4`}>
                      <Checkbox aria-label={`Tick ${s.jobNumber} to confirm`} checked={ticked.includes(s.id)} disabled={closed || (full && !ticked.includes(s.id))} onChange={(e) => setTicked((now) => (e.target.checked ? [...now, s.id] : now.filter((id) => id !== s.id)))} />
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
            setTicked([]);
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
      <ConfirmModal
        open={answer !== null}
        onClose={() => setAnswer(null)}
        onConfirm={() => void send()}
        loading={actions.accept.isPending || actions.refuse.isPending || actions.approveBox.isPending || actions.refuseBox.isPending}
        danger={answer?.yes === false}
        width={460}
        title={!answer ? "" : "box" in answer ? (answer.yes ? "Approve this box?" : "Refuse this box?") : answer.yes ? "Confirm this booking?" : "Refuse this booking?"}
        description={
          !answer
            ? ""
            : !answer.yes
              ? "The agent sees the reason."
              : "box" in answer
                ? "It becomes a sailing of this service, and the agent can put cargo in it at once."
                : "A new shipment is made with this cargo and the agent named on it. It waits in the agent's list for a box."
        }
        confirmLabel={!answer?.yes ? "Refuse" : "box" in answer ? "Approve" : "Confirm"}
      >
        {answer && !answer.yes && (
          <Input
            aria-label="Why it is refused"
            maxLength={300}
            placeholder="Why it is refused"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setProblem(null);
            }}
          />
        )}
        {problem && (
          <p className="m-0 mt-2 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </ConfirmModal>
    </>
  );
}
