"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDecideAgentChange, useServiceAgentChanges, type AgentChangeToDecide } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { LINK, REF, TD, TH } from "@/styles/ui";
import { acceptChangeWords, CHANGE_KIND_LABEL, changeLines, noAcceptWhy } from "../_lib/agentChange";
import { waitsWords } from "../_lib/agentQueue";
import { canManageServices } from "../_lib/services";
import { AnswerSeveralModal, type ToAnswer } from "./AnswerSeveralModal";
import { RefreshFailed } from "./ReadFailed";
import { RefuseModal, type ToRefuse } from "./RefuseModal";
import { REQUEST_LIST, RequestTick, RequestTools, useRequestList } from "./RequestTools";

const REQUESTS = ["request", "requests"] as const;

// What the handling agent asks to change or cancel of bookings we accepted: until it is answered, the shipment stays as it is.
export function AgentChangesCard({ serviceId, sailingId }: { serviceId: string; /** Only what concerns the cargo in this box. */ sailingId?: string }) {
  const { changes, isError, error, refreshFailed, refetch } = useServiceAgentChanges(serviceId);
  const { accept, acceptOne, refuseOne, refresh } = useDecideAgentChange();
  const isManager = canManageServices(useAuth().user?.role);
  const message = useMessages();
  const [asked, setAsked] = useState<AgentChangeToDecide | null>(null);
  const [refusing, setRefusing] = useState<ToRefuse[] | null>(null);
  const [several, setSeveral] = useState<(ToAnswer & { expected: string })[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [asked]);
  const here = sailingId ? changes.filter((c) => c.sailing?.id === sailingId) : changes;
  const list = useRequestList(here, (c) => [c.jobNumber, c.shipper, c.consignee, CHANGE_KIND_LABEL[c.kind], c.sailing?.name, c.note, c.askedByName]);
  const today = businessToday();
  const busy = accept.isPending;

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The changes the agent asks for could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  if (here.length === 0 && notes.length === 0 && !asked && !refusing && !several) return refreshFailed ? <RefreshFailed boxed what="changes the agent asks for" onRetry={refetch} /> : null;

  const send = async () => {
    if (!asked) return;
    try {
      const made = await accept.mutateAsync({ id: asked.id, expected: asked.updatedAt });
      setNotes(made.notes);
      if (made.over) message.warning(`${made.jobNumber} is changed. Its box is over its limit now`);
      else message.success(asked.kind === "cancel" ? `${made.jobNumber} is cancelled` : `${made.jobNumber} is changed`);
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  const words = (c: AgentChangeToDecide): ToAnswer => ({
    id: c.id,
    words: [c.jobNumber || c.shipper, CHANGE_KIND_LABEL[c.kind], ...(c.asked ? changeLines(c.was, c.asked).map((l) => `${l.what}: ${l.was} → ${l.asked}`) : [])].filter(Boolean).join(" · "),
    waits: waitsWords(businessDayOf(c.askedAt), today).text,
  });
  const toRefuse = (c: AgentChangeToDecide): ToRefuse => ({ ...words(c), refuse: (reason) => refuseOne({ id: c.id, expected: c.updatedAt, reason }) });
  // A cancellation takes the shipment out of its box: each is looked at on its own.
  const acceptable = list.ticked.filter((c) => c.kind !== "cancel" && noAcceptWhy(c, isManager) === null);

  return (
    <SectionCard title="Changes the agent asks for" bodyClassName="p-0" extra={<CountChip count={here.length} />}>
      {refreshFailed && <RefreshFailed what="changes the agent asks for" onRetry={refetch} />}
      {notes.map((note) => (
        <p key={note} className="m-0 border-b border-slate-100 px-4 py-3 text-[13px] text-amber-700" role="status">
          {note}
        </p>
      ))}
      <RequestTools list={list} what="requests">
        <Button type="primary" disabled={acceptable.length === 0} title="Cancellations are accepted one by one." onClick={() => setSeveral(acceptable.map((c) => ({ ...words(c), expected: c.updatedAt })))}>
          Accept {acceptable.length > 0 && acceptable.length}
        </Button>
        <Button disabled={list.ticked.length === 0} onClick={() => setRefusing(list.ticked.map(toRefuse))}>
          Refuse {list.ticked.length > 0 && list.ticked.length}
        </Button>
      </RequestTools>
      <ul className={REQUEST_LIST}>
        {list.shown.map((c) => {
          const why = noAcceptWhy(c, isManager);
          const waits = waitsWords(businessDayOf(c.askedAt), today);
          return (
            <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
              <RequestTick list={list} row={c} label={`Tick the request for ${c.jobNumber}`} />
              <Pill tone={c.kind === "cancel" ? "red" : "amber"}>{CHANGE_KIND_LABEL[c.kind]}</Pill>
              <span className="min-w-0 flex-1 basis-[260px] [overflow-wrap:anywhere]">
                <Link href={`/shipments/${c.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
                  {c.jobNumber || "(no number yet)"}
                </Link>{" "}
                {[c.shipper, c.consignee].filter(Boolean).join(" → ")}
                {c.asked &&
                  changeLines(c.was, c.asked).map((l) => (
                    <span key={l.what} className="block">
                      {l.what}: {l.was} → <span className="font-semibold">{l.asked}</span>
                    </span>
                  ))}
                {c.note && <span className="block">“{c.note}”</span>}
                <span className="block text-[12px] text-slate-500">
                  {c.askedByName || "The agent"} · waits <span className={waits.late ? "font-semibold text-red-600" : ""}>{waits.text}</span>
                  {c.sailing && !sailingId && ` · in ${c.sailing.name}`}
                </span>
                {why && <span className="block text-[12px] text-amber-700">{why}</span>}
              </span>
              <span className="ml-auto flex gap-2">
                <Button size="small" type="primary" disabled={c.money && !isManager} aria-label={`Accept the change of ${c.jobNumber}`} onClick={() => setAsked(c)}>
                  Accept
                </Button>
                <Button size="small" aria-label={`Refuse the change of ${c.jobNumber}`} onClick={() => setRefusing([toRefuse(c)])}>
                  Refuse
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <AppModal
        open={asked !== null}
        onClose={busy ? () => undefined : () => setAsked(null)}
        title={asked?.kind === "cancel" ? "Cancel this shipment?" : "Accept this change?"}
        subtitle={asked ? [asked.jobNumber, [asked.shipper, asked.consignee].filter(Boolean).join(" → ")].filter(Boolean).join(" · ") : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" danger={asked?.kind === "cancel"} loading={busy} onClick={() => void send()}>
              {asked?.kind === "cancel" ? "Cancel the shipment" : "Accept"}
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
            {asked.asked && (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH} aria-label="What" />
                    <th className={TH}>Agreed</th>
                    <th className={TH}>Asked</th>
                  </tr>
                </thead>
                <tbody>
                  {changeLines(asked.was, asked.asked).map((l) => (
                    <tr key={l.what}>
                      <td className={TD}>{l.what}</td>
                      <td className={TD}>{l.was}</td>
                      <td className={`${TD} font-semibold`}>{l.asked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {asked.note && <p className="m-0">“{asked.note}”</p>}
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
              {acceptChangeWords(asked).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {problem && (
              <p className="m-0 text-red-600" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </AppModal>
      <AnswerSeveralModal
        items={several}
        title={several?.length === 1 ? "Accept this change?" : `Accept ${several?.length ?? 0} changes?`}
        subtitle="Each is written into its shipment."
        verb="Accept"
        did="accepted"
        answer={async (c) => {
          const made = await acceptOne({ id: c.id, expected: c.expected });
          return [...(made.over ? ["the box is over its limit now"] : []), ...made.notes].join(" ");
        }}
        refresh={refresh}
        onClose={() => setSeveral(null)}
        leftHint="Look at them again."
      />
      <RefuseModal items={refusing} of="change" what={REQUESTS} hint={`${refusing?.length === 1 ? "The shipment stays" : "The shipments stay"} as agreed.`} refresh={refresh} onClose={() => setRefusing(null)} />
    </SectionCard>
  );
}
